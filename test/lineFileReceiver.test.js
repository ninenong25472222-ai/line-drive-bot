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

test("production notification code never replies, including failed pushes and error notices", async () => {
    const source = require("node:fs").readFileSync(require.resolve("../index.js"), "utf8");
    const pushes = [], replies = [];
    const env = { SOURCE_GROUP_IDS: [real, TEST_SOURCE_GROUP_ID].join(",") };
    const target = "C" + "a".repeat(32);
    const send = require("node:vm").runInNewContext(
        source.slice(source.indexOf("async function sendResultMessage"), source.indexOf("async function queueSyncRetry")) +
        "\nsendResultMessage", {
            ...require("../services/lineRouting"), process: {env}, cleanText: s => s.trim(), crypto: require("node:crypto"),
            client: {
                replyMessage: async value => replies.push(value),
                pushMessage: async ({to}) => { pushes.push(to); throw Error("offline"); }
            }, console: {log(){},error(){}}
        });
    for (const groupId of [real, TEST_SOURCE_GROUP_ID]) {
        for (const dest of [real, TEST_SOURCE_GROUP_ID, "", target]) {
            env.DESTINATION_GROUP_ID = dest;
            await send({...retry, source: { type:"group", groupId }, replyToken:"dummy"}, "test");
        }
    }
    assert.deepEqual(pushes, [target,target]);
    assert.deepEqual(replies, []);
});

test("Group 2 only: monthly quota stops, transient failures reuse a key and accepted retries stop", async () => {
    const source = require("node:fs").readFileSync(require.resolve("../index.js"), "utf8");
    const target = "C" + "b".repeat(32);
    const errors = [], calls = [];
    const failures = [
        {status:429, body:'{"message":"You have reached your monthly limit. confidential"}'},
        {status:503}, {cause:{code:"ECONNRESET"}},
        {status:409, headers:{get: name => name === "x-line-accepted-request-id" && "accepted"}}
    ];
    const send = require("node:vm").runInNewContext(
        source.slice(source.indexOf("async function sendResultMessage"), source.indexOf("async function queueSyncRetry")) +
        "\nsendResultMessage", {
            ...require("../services/lineRouting"), crypto: require("node:crypto"), cleanText: s => s.trim(),
            process:{env:{SOURCE_GROUP_ID:real,DESTINATION_GROUP_ID:target}}, setTimeout: fn=>fn(),
            client:{pushMessage:async ({to},key)=>{calls.push({to,key});throw failures.shift();}},
            console:{log(){},error(...args){errors.push(args);}}
        });
    const event = {source:{type:"group",groupId:real}};
    await send(event,"first");
    assert.equal(calls.length,1);
    assert.deepEqual(errors[0],["LINE_RESULT_DESTINATION_PUSH_FAILED",429,"monthly_quota"]);
    assert.ok(!JSON.stringify(errors).includes("confidential"));
    errors.length = 0;
    await send(event,"second");
    assert.equal(calls.length,4);
    assert.ok(calls.every(c=>c.to===target));
    assert.notEqual(calls[0].key,calls[1].key);
    assert.ok(calls.slice(1).every(c=>c.key===calls[1].key));
    assert.deepEqual(errors,[]);
});
