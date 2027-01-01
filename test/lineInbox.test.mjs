import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import worker, { deliver } from "../line-inbox/worker.mjs";
import backup from "../services/lineBackup.js";
import routing from "../services/lineRouting.js";
const group = routing.TEST_SOURCE_GROUP_ID;
test("12 concurrent uploads: retry busy requests and hold disconnected writes", async () => {
    const { EventEmitter } = await import("node:events");
    const gate = backup.uploadGate();
    const enter = () => {
        const req = {}, res = new EventEmitter();
        res.set = (key,value) => {
            assert.deepEqual([key,value],["Retry-After","15"]);
            return res;
        };
        res.sendStatus = code => code;
        return gate(req,res,()=>({req,res}));
    };
    const [first,...rest] = Array.from({length:12},enter);
    assert.deepEqual(rest,Array(11).fill(429));
    first.req.uploadStarted = true;
    first.res.emit("close");
    assert.equal(enter(),429);
    first.req.releaseUpload();
    for (const attempt of rest) {
        const {res} = enter();
        first.req.releaseUpload();
        assert.equal(enter(),429);
        res.emit("finish");
    }
    enter().res.emit("close");
    assert.ok(enter().req);
});
const file = Buffer.from("%PDF-1.7 demo");
function setup() {
    const rows = new Map(),
        queue = [];
    const env = {
        CHANNEL_SECRET: "test",
        CHANNEL_ACCESS_TOKEN: "mock",
        SOURCE_GROUP_IDS: group,
        JOBS: { send: async (id) => queue.push(id) },
        INBOX: {
            put: async (k, v, opt) => rows.set(k, { value: v, ...opt }),
            delete: async (k) => rows.delete(k),
            get: async (k, t) =>
                t === "json" ? JSON.parse(rows.get(k)?.value || "null") : rows.get(k)?.value,
            getWithMetadata: async (k) => rows.get(k) || {},
            list: async ({ prefix }) => ({
                list_complete: true,
                keys: [...rows.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })),
            }),
        },
    };
    function accept(g = group, secret = "test") {
        const body = JSON.stringify({
            events: [
                {
                    type: "message",
                    webhookEventId: "ABC",
                    replyToken: "not-retained",
                    source: { type: "group", groupId: g },
                    message: { type: "file", fileName: "รถ.pdf", fileSize: file.length, id: "1222" },
                },
            ],
        });
        return worker.fetch(
            new Request("https://example.invalid/webhook", {
                method: "POST",
                body,
                headers: { "x-line-signature": createHmac("sha256", secret).update(body).digest("base64") },
            }),
            env,
        );
    }
    return { rows, queue, env, accept };
}
test("reject invalid LINE signature and ignore other groups", async () => {
    const { rows, queue, accept } = setup();
    assert.equal((await accept(group, "wrong")).status, 403);
    assert.equal((await accept("other")).status, 200);
    assert.equal(rows.size + queue.length, 0);
});
test("signed mixed batch: only Group 2 file gets one free reply, even on retries",async t=>{
    const dest="C"+"b".repeat(32),real="C6a954d191660bcbeb24433dc8f24483d";
    const replies=[],unexpected=[];
    let outcome,env;
    t.mock.method(globalThis,"fetch",async(url,opts)=>{
        if(url.endsWith("/content")) return new Response(file);
        if(url.endsWith("/line-inbox")){
            const auth=backup.authorize({get:k=>opts.headers[k]},"test",env);
            if(!auth?.fromDestination) unexpected.push("invalid source");
            if(outcome==="pending") throw Error("asleep");
            return Response.json({stored:auth.event.webhookEventId,outcome});
        }
        if(url.endsWith("/reply")) replies.push(JSON.parse(opts.body));
        else if(!url.endsWith("/line-report-cache")) unexpected.push(url);
        return new Response("ok");
    });
    for(const [status,label] of [["saved","บันทึกสำเร็จ"],["duplicate","ไฟล์ซ้ำ"],["pending","ยังไม่ยืนยัน"],["sync_pending","รอซิงก์"]]){
        const setupData=setup();
        env=setupData.env;
        env.DESTINATION_GROUP_ID=dest;
        outcome=status;
        await env.INBOX.put("reports:v1",JSON.stringify({audience:createHmac("sha256","test").update("line-group:"+dest).digest("hex")}));
        const events=[real,group,dest,"C"+"e".repeat(32)].map((groupId,i)=>({
            type:"message",source:{type:"group",groupId},webhookEventId:"upload"+i,replyToken:"secret-"+i,
            message:{type:"file",id:String(i+1),fileName:"test.pdf"}
        }));
        const body=JSON.stringify({events}),sig=createHmac("sha256","test").update(body).digest("base64"),jobs=[];
        const res=await worker.fetch(new Request("https://example.invalid/webhook",{method:"POST",body,headers:{"x-line-signature":sig}}),env,{waitUntil:p=>jobs.push(p)});
        assert.equal(res.status,200);
        await Promise.all(jobs);
        assert.equal(replies.length,1);
        const reply=replies.pop();
        assert.equal(reply.replyToken,"secret-2");
        assert.ok(reply.messages[0].text.includes(label));
        assert.ok(!JSON.stringify([...setupData.rows]).includes("secret-"));
        assert.deepEqual(setupData.queue,status==="pending"?["upload0","upload1","upload2"]:["upload0","upload1"]);
        assert.deepEqual(unexpected,[]);
    }
});
test("backup precedes Render; timeout, wrong confirmation and expired LINE download cannot lose original", async () => {
    const { rows, env, queue, accept } = setup();
    assert.equal((await accept()).status, 200);
    assert.deepEqual(queue, ["ABC"]);
    assert.ok(!JSON.stringify([...rows]).includes("not-retained"));
    let downloads = 0,
        attempts = 0;
    async function request(url, opts) {
        if (url === "https://api-data.line.me/v2/bot/message/1222/content") {
            assert.equal(++downloads, 1);
            return new Response(file);
        }
        assert.equal(url, "https://line-drive-bot-1.onrender.com/line-inbox");
        assert.deepEqual(Buffer.from(rows.get("file:ABC").value), file);
        const req = { get: (k) => opts.headers[k] };
        assert.equal(backup.authorize(req, "bad", env), null);
        const verified = backup.authorize(req, "test", env);
        assert.equal(verified.event.message.fileName, "รถ.pdf");
        assert.equal(routing.canSendToDestination(verified.event, group, env), false);
        if (++attempts === 1) throw Error("asleep");
        return Response.json({ stored: attempts === 2 ? "wrong" : "ABC" });
    }
    await assert.rejects(deliver("ABC", env, request), /asleep/);
    await assert.rejects(deliver("ABC", env, request), /unconfirmed/);
    assert.equal(rows.size, 2);
    await deliver("ABC", env, request);
    assert.equal(rows.size, 0);
});
test("recover an expired queue job from KV", async () => {
    const { env, queue, accept } = setup();
    await accept();
    queue.length = 0;
    const job = await env.INBOX.get("job:ABC", "json");
    await env.INBOX.put("job:ABC", JSON.stringify({ ...job, created: 0 }));
    await worker.scheduled({}, env);
    assert.deepEqual(queue, ["ABC"]);
});
test("Workers manual redirect mode fails closed and keeps the job on either 302", async () => {
    const {env,accept,rows}=setup();
    await accept();
    const redirect=()=>Response.redirect("https://untrusted.invalid",302);
    await assert.rejects(deliver("ABC",env,async (url,options)=>{
        assert.equal(options.redirect,"manual");
        return redirect();
    }), /line_http_302/);
    assert.equal(rows.size,1);
    await assert.rejects(deliver("ABC",env,async (url,options)=>{
        assert.equal(options.redirect,"manual");
        return url.startsWith("https://api-data.line.me/") ? new Response(file) : redirect();
    }), /render_http_302/);
    assert.ok(rows.has("job:ABC") && rows.has("file:ABC"));
});

test("18 Bangkok refreshes cache without daily push",async t=>{
    const {env}=setup();
    const {authorizedDay}=await import("../services/lineReports.js");
    const now=Date.parse("2026-12-25T11:00:00Z");
    t.mock.method(Date,"now",()=>now);
    let calls=0;
    t.mock.method(globalThis,"fetch",async(url,opts)=>{
        if(url.endsWith("/line-report-cache")) return Response.json({at:now,latest:"ok",days:{},audience:"a".repeat(64)});
        calls++;
        const req={get:k=>opts.headers[k]};
        assert.ok(url.endsWith("/line-daily"));
        assert.equal(authorizedDay(req,env,now),"2026-12-25");
        assert.equal(authorizedDay(req,{CHANNEL_SECRET:"bad"},now),"");
        assert.equal(authorizedDay(req,env,now+190000),"");
        return calls===1?new Response("",{status:503}):Response.json({day:"2026-12-25",result:"sent"});
    });
    async function tick(time){
        const pending=[];
        await worker.scheduled({scheduledTime:time},env,{waitUntil:p=>pending.push(p)});
        await Promise.all(pending);
    }
    await tick(now-900000);
    assert.equal(calls,0);
    await tick(now);
    await tick(now);
    assert.equal(calls,0);
});
test("first command during Render outage uses dated cache for Group 2 only",async t=>{
    const {env}=setup();
    const {snapshot,report}=await import("../services/lineReports.js");
    const {refreshReports}=await import("../line-inbox/worker.mjs");
    const dest="C"+"b".repeat(32),source="C6a954d191660bcbeb24433dc8f24483d";
    const settings={...env,SOURCE_GROUP_ID:source,DESTINATION_GROUP_ID:dest};
    let now=Date.parse("2026-12-25T16:58:00Z"), asleep=false;
    t.mock.method(Date,"now",()=>now);
    const replies=[];
    assert.equal(await snapshot({get:()=>""},settings),null);
    t.mock.method(globalThis,"fetch",async(url,opts)=>{
        if(url.endsWith("/line-report-cache")){
            if(asleep) throw Error("timeout");
            const result=await snapshot({get:k=>opts.headers[k]},settings,now,
                (kind,day)=>report(kind,day,settings,async()=>kind==="latest"?[{created_at:new Date(now).toISOString(),file_name:"demo.pdf"}]:[]));
            return Response.json(result);
        }
        if(url.endsWith("/reply")) replies.push(JSON.parse(opts.body));
        else assert.ok(url.includes("/quota"));
        return Response.json({value:300,totalUsage:300});
    });
    await refreshReports(env);
    asleep=true;
    now+=240000;
    const events=[source,group,dest,"C"+"a".repeat(32)].flatMap(groupId=>["งานวันนี้","เช็กงาน","เช็กงานพรุ่งนี้"].map(text=>({
        type:"message",source:{type:"group",groupId},replyToken:groupId+text,message:{type:"text",text}
    })));
    const body=JSON.stringify({events}),sig=createHmac("sha256","test").update(body).digest("base64");
    async function run(){
        const jobs=[];
        await worker.fetch(new Request("https://example.invalid/webhook",{method:"POST",body,headers:{"x-line-signature":sig}}),env,{waitUntil:p=>jobs.push(p)});
        await Promise.all(jobs);
    }
    await run();
    assert.equal(replies.length,3);
    assert.ok(replies.every(r=>r.replyToken.startsWith(dest)));
    assert.match(replies.find(r=>r.messages[0].type==="text").messages[0].text,/สำรอง.*23:58[\s\S]*26\/12\/2026[\s\S]*0\/300/);
    assert.match(replies.find(r=>r.messages[0].type==="flex").messages[0].contents.body.contents[0].text,/สำรอง/);
    asleep=false;
    await run();
    assert.equal(replies.length,6);
    assert.match(replies.findLast(r=>r.replyToken.endsWith("พรุ่งนี้")).messages[0].text,/27\/12\/2026/);
    assert.ok(replies.slice(3).every(r=>r.replyToken.startsWith(dest)&&!JSON.stringify(r).includes("สำรอง")));
});
