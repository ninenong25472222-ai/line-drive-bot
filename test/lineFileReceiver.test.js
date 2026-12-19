const test = require("node:test");
const assert = require("node:assert/strict");
const { createFileReceiver } = require("../services/lineFileReceiver");
const { canSendToDestination, TEST_SOURCE_GROUP_ID } = require("../services/lineRouting");
const { downloadLineFile } = require("../services/lineFileService");
const real = "C6a954d191660bcbeb24433dc8f24483d";
const event = { webhookEventId: "demo", message: { id: "1" }, source: { type: "group", groupId: real } };
const retry = { ...event, deliveryContext: { isRedelivery: true } };
const claimLineEvent = async () => ({ tracked: true, claimed: true });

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
            ...require("../services/lineRouting"), process: {env}, cleanText: s => s.trim(),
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
