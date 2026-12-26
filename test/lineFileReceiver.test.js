const test = require("node:test");
const assert = require("node:assert/strict");
const { createFileReceiver } = require("../services/lineFileReceiver");
const { canSendToDestination, TEST_SOURCE_GROUP_ID } = require("../services/lineRouting");
const { downloadLineFile } = require("../services/lineFileService");
const real = "C6a954d191660bcbeb24433dc8f24483d";
const event = { webhookEventId: "demo", message: { id: "1" }, source: { type: "group", groupId: real } };
const retry = { ...event, deliveryContext: { isRedelivery: true } };
const claimLineEvent = async () => ({ tracked: true, claimed: true });

test("no untracked upload during a receipt database outage", async () => {
    const receive = createFileReceiver({
        claimLineEvent: async () => ({ tracked: false, claimed: true }),
        handleEvent: async () => assert.fail("must not upload")
    });
    assert.equal(await receive(event), false);
    assert.equal(await receive(retry), false);
});

test("Drive ID reservation survives an ambiguous insert and a worker restart", async () => {
    const { reserveDriveId } = require("../services/lineEventReceiptService");
    const env = { RENTALPRO_SUPABASE_URL: "https://mock.invalid", RENTALPRO_SUPABASE_SERVICE_ROLE_KEY: "mock" };
    let generated = 0;
    const drive = { files: { generateIds: async () => ({ data: { ids: [String(++generated)] } }) } };
    const rows = [];
    const request = {
        get: async () => ({ data: rows }),
        post: async (_, row) => { rows.push(row); throw Error("lost response"); }
    };
    await assert.rejects(reserveDriveId("hash", drive, {env, request}), /lost response/);
    assert.equal(await reserveDriveId("hash", drive, {env, request}), "1");
    assert.equal(generated, 1);
});

test("all sources are blocked even when a retry comes from the other intake group", () => {
    for (const groupId of [real, TEST_SOURCE_GROUP_ID]) {
        const input = { ...retry, source: { type: "group", groupId } };
        const env = { SOURCE_GROUP_IDS: "extra,another" };
        for (const dest of [real, TEST_SOURCE_GROUP_ID, "extra", "another", "", real.toUpperCase()])
            assert.equal(canSendToDestination(input, dest, env), false);
        assert.equal(canSendToDestination(input, "Group2", env), true);
    }
});

test("concurrent, delayed and already claimed deliveries cannot process twice", async () => {
    let uploads = 0;
    const receive = createFileReceiver({
        claimLineEvent: async ({eventId}) => ({claimed: eventId === "demo", tracked: true}),
        finishLineEvent: async () => {}, handleEvent: async () => { uploads++; return true; }
    });
    assert.deepEqual(await Promise.all([receive(event), receive(retry)]), [true,true]);
    await receive(retry);
    await receive({...retry, webhookEventId:"processed"});
    assert.equal(uploads, 1);
});

test("transient download failures allow redelivery and successful uploads stop retries", async () => {
    const states = [];
    const receive = createFileReceiver({ claimLineEvent,
        finishLineEvent: async row => states.push(row.state),
        handleEvent: async e => e.deliveryContext?.isRedelivery ? true : "retry" });
    assert.equal(await receive(event), false);
    assert.equal(await receive(retry), true);
    assert.equal(await receive(retry), true);
    assert.deepEqual(states, ["failed","processed"]);
});

test("download succeeds on the sixth attempt with bounded backoff", async () => {
    const waits = [];
    const file = await downloadLineFile({messageId:"demo", accessToken:"mock", attempts:6,
        request: async () => {
            if (waits.length < 5) throw {response:{status:503}};
            return {data: Buffer.from("ok")};
        }, wait: async ms => waits.push(ms) });
    assert.equal(file.attempts, 6);
    assert.deepEqual(waits,[1000,2000,4000,8000,16000]);
});

const {command,daily,report}=require("../services/lineReports");
const to = "C"+"b".repeat(32);
const settings={SOURCE_GROUP_ID:real,DESTINATION_GROUP_ID:to};
const lineMock=()=>({
    getMessageQuota:async()=>({type:"limited",value:300}),
    getMessageQuotaConsumption:async()=>({totalUsage:294}),
    getGroupMemberCount:async()=>({count:6}),
    pushMessage:async()=>{throw Error("unexpected push");},
    replyMessage:async()=>{throw Error("unexpected reply");}
});
const ask=(id,name)=>({source:{type:"group",groupId:id},type:"message",message:{type:"text",text:name},replyToken:"token-"+id});
const build=async kind=>kind;
test("no reply or push to any intake group, even on misconfiguration and errors",async()=>{
    const calls=[],client={...lineMock(),pushMessage:async v=>calls.push(v),replyMessage:async v=>calls.push(v)};
    for(const id of [real,TEST_SOURCE_GROUP_ID,"C"+"a".repeat(32)]){
        const env={...settings,SOURCE_GROUP_IDS:id};
        for(const name of ["เช็กงาน","งานวันนี้"]){
            await command(ask(id,name),client,env,build);
            await command(ask(id,name),client,{...env,DESTINATION_GROUP_ID:id},build);
        }
        await assert.rejects(daily("2026-12-25",client,{...env,DESTINATION_GROUP_ID:id},build),/no_destination/);
    }
    assert.deepEqual(calls,[]);
});
test("Group 2 commands work even with no push quota; unknown messages stay silent",async()=>{
    const replies=[],client={...lineMock(),getMessageQuotaConsumption:async()=>({totalUsage:300}),replyMessage:async v=>replies.push(v)};
    for(const text of ["เช็กงาน","งานวันนี้","hello"]) await command(ask(to,text),client,settings,build);
    assert.equal(replies.length,2);
    assert.ok(replies.every(r=>r.replyToken==="token-"+to));
    assert.equal(replies[0].messages[0].text,"latest");
    assert.match(replies[1].messages[0].text,/today/);
    assert.equal(await daily("2026-12-25",client,settings,build),"quota");
    client.getMessageQuotaConsumption=async()=>({totalUsage:295});
    assert.equal(await daily("2026-12-25",client,settings,build),"quota");
});
test("Group 2 daily push: stop on monthly quota; retry transient errors with same key across runs",async()=>{
    const keys=[],targets=[],failures=[{status:429,body:"monthly limit"},{status:503},{cause:{code:"ECONNRESET"}},
        {status:409,headers:{get:n=>n==="x-line-accepted-request-id"&&"accepted"}}];
    const client={...lineMock(),pushMessage:async (v,k)=>{targets.push(v.to);keys.push(k);if(failures.length)throw failures.shift();}};
    const run=d=>daily(d,client,settings,build,async()=>{});
    assert.equal(await run("2026-12-24"),"quota");
    assert.equal(keys.length,1);
    assert.equal(await run("2026-12-25"),"sent");
    assert.equal(await run("2026-12-25"),"sent");
    assert.equal(keys.length,5);
    assert.equal(new Set(keys.slice(1)).size,1);
    assert.notEqual(keys[0],keys[1]);
    assert.ok(targets.every(id=>id===to));
});
test("daily report uses Bangkok date for file cutoff and orders pickup and return independently",async()=>{
    const d="2026-12-25";
    const text=await report("daily",d,settings,async(_,q)=>{
        if(q.source){
            assert.equal(q.created_at,"gte."+d+"T00:00:00+07:00");
            return [{created_at:"2026-12-24T21:00:00Z",file_name:"sample.pdf"}];
        }
        return [{pickup_on:d,pickup_time:"11:30",return_on:d,return_time:"19:00",car:"B"},
            {pickup_on:d,pickup_time:"8:00",car:"A"}];
    });
    assert.match(text,/รับรถ 2 งาน[\s\S]*08:00[\s\S]*11:30[\s\S]*คืนรถ 1 งาน[\s\S]*19:00/);
    assert.match(text,/25\/12 04:00 · sample.pdf/);
});
test("compact latest: Bangkok timestamp, rental dates and safe Drive links only",async()=>{
    const row={created_at:"2026-12-25T19:10:00Z",pickup_on:"2026-12-28",return_on:"2027-01-03",file_name:"demo.pdf"};
    const msg=await report("latest","",settings,async()=>[{...row,drive_file_id:"abc123456789"},{...row,drive_url:"https://example.org"}]);
    assert.match(msg.altText,/26\/12 02:10/);
    const items=msg.contents.body.contents;
    assert.equal(items[2].contents[0].text,"28/12 → 03/01");
    assert.equal(items[2].action.uri,"https://drive.google.com/file/d/abc123456789/view");
    assert.equal(items[3].action,undefined);
});
