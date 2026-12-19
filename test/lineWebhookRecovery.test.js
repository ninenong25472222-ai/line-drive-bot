const fs = require("node:fs"),
    vm = require("node:vm"),
    assert = require("node:assert/strict");
const source = fs.readFileSync(require.resolve("../index.js"), "utf8").split("// HOME / HEALTH CHECK")[0];
const g1 = "C" + "1".repeat(32),
    g2 = "C" + "2".repeat(32);
const file = Buffer.from("%PDF-1.4\nSimulated rental booking\n%%EOF");
const event = {
    type: "message",
    source: { type: "group", groupId: g1 },
    webhookEventId: "event-A",
    message: { id: "101", type: "file", fileName: "sim.pdf", fileSize: file.length },
};
const retry = { ...event, deliveryContext: { isRedelivery: true } },
    second = { ...event, webhookEventId: "event-B", message: { ...event.message, id: "102" } };
const noop = async () => {};
function simulation({ fails = 0, blocked = false, lookupFailure = false } = {}) {
    const db = new Map(),
        files = [],
        rows = [],
        notices = [],
        errors = [],
        ledger = new Map(),
        delays = [];
    let downloads = 0;
    const ids = new Map(),
        locks = new Set();
    const control = { outage: lookupFailure, lostAck: false };
    const drive = {
        permissions: {
            list: async () => ({ data: { permissions: [{ type: "anyone", role: "reader", id: "mock" }] } }),
        },
        files: {
            list: async ({ q }) => {
                if (control.outage) throw Error("mock offline");
                return { data: { files: files.filter((f) => q.includes(f.hash)) } };
            },
            create: async ({ requestBody, media }) => {
                const chunks = [];
                for await (const chunk of media.body) chunks.push(chunk);
                const data = Buffer.concat(chunks);
                assert.deepEqual(data, file);
                if (files.some((f) => f.id === requestBody.id)) throw Error("conflict");
                const item = {
                    id: requestBody.id,
                    hash: requestBody.appProperties.contentHash,
                    parents: requestBody.parents,
                    data,
                };
                files.push(item);
                if (control.lostAck) throw Error("lost ack");
                return { data: item };
            },
        },
    };
    const sheets = {
        spreadsheets: {
            get: async () => ({ data: { sheets: [{ properties: { title: "Booking", sheetId: 1 } }] } }),
            batchUpdate: noop,
            values: {
                get: async () => ({ data: { values: rows } }),
                append: async ({ requestBody }) => rows.push(...requestBody.values),
            },
        },
    };
    const env = {
        SOURCE_GROUP_IDS: g1,
        DESTINATION_GROUP_ID: blocked ? g1 : g2,
        GOOGLE_DRIVE_FOLDER_ID: "booking",
        GOOGLE_OTHER_FOLDER_ID: "other",
        GOOGLE_SHEET_ID: "mock",
        CHANNEL_ACCESS_TOKEN: "dummy",
    };
    function boot() {
        let handler;
        const mocks = {
            dotenv: { config() {} },
            express: () => ({
                post: (url, _, h) => {
                    assert.equal(url, "/webhook");
                    handler = h;
                },
            }),
            "@line/bot-sdk": {
                middleware: () => null,
                messagingApi: {
                    MessagingApiClient: class {
                        async pushMessage({ to }) {
                            notices.push(to);
                        }
                        async replyMessage() {
                            notices.push("forbidden-reply");
                        }
                    },
                },
            },
            googleapis: {
                google: {
                    auth: {
                        OAuth2: class {
                            setCredentials() {}
                        },
                    },
                    drive: () => drive,
                    sheets: () => sheets,
                },
            },
            "./services/lineRouting": require("../services/lineRouting"),
            "./services/lineFileReceiver": require("../services/lineFileReceiver"),
            "./services/lineEventReceiptService": {
                pendingFiles: async () =>
                    [...db]
                        .filter(([, v]) => v === "failed" || v === "stale")
                        .map(([id]) => ({
                            event_id: id,
                            message_id: "v1:" + g1 + ":" + (id === "event-A" ? 101 : 102),
                            file_name: "sim.pdf",
                            attempts: 1,
                        })),
                lockContent: async (key) => {
                    if (locks.has(key)) return null;
                    locks.add(key);
                    return async () => locks.delete(key);
                },
                reserveDriveId: async (key) => {
                    if (!ids.has(key)) ids.set(key, "local-" + ids.size);
                    return ids.get(key);
                },
                claimLineEvent: async ({ eventId }) => {
                    const claimed = !db.has(eventId) || ["failed", "stale"].includes(db.get(eventId));
                    if (claimed) db.set(eventId, "processing");
                    return { claimed, tracked: true };
                },
                finishLineEvent: async ({ eventId, state }) => db.set(eventId, state),
            },
            "./services/lineFileService": {
                lineFileErrorMessage: () => "mock",
                downloadLineFile: (args) =>
                    require("../services/lineFileService").downloadLineFile({
                        ...args,
                        wait: async (ms) => delays.push(ms),
                        request: async () => {
                            downloads++;
                            if (downloads <= fails) throw { response: { status: 503 } };
                            return { data: file, headers: { "content-type": "application/pdf" } };
                        },
                    }),
            },
            "./services/bookingDocumentService": {
                readBookingDocument: async () => ({
                    text: "DEMO",
                    booking: {
                        company: "Trip",
                        bookingNo: "TEST",
                        pickupDate: "2026-12-20",
                        pickupTime: "10:00",
                        returnDate: "2026-12-22",
                        returnTime: "12:00",
                    },
                }),
            },
            "./services/rentalProService": {
                savePartnerUpload: async (row) => {
                    ledger.set(row.fileHash, row);
                    return { ok: true };
                },
            },
            "./services/syncJobService": { updateSyncState: noop, updateDriveSharingAudit: noop },
            stream: require("node:stream"),
            crypto: require("node:crypto"),
        };
        control.recover = vm.runInNewContext(source + "\nrecoverFiles", {
            require: (id) => mocks[id] || {},
            process: { env },
            Buffer,
            console: {
                log() {},
                warn() {},
                error(...a) {
                    errors.push(a.join(" "));
                },
            },
        });
        return async (...events) => {
            let status;
            await handler({ body: { events } }, { sendStatus: (code) => (status = code) });
            return status;
        };
    }
    return {
        control,
        boot,
        files,
        rows,
        notices,
        errors,
        db,
        delays,
        ledger,
        report: () => ({
            downloads,
            drive: files.length,
            sheet: rows.length,
            group2: notices.filter((n) => n === g2).length,
            forbidden: notices.filter((n) => n !== g2).length,
            states: [...db.values()],
        }),
    };
}

const test = require("node:test");
for (const name of ["race", "lookup outage", "crash", "lost ack", "blocked", "wake"]) {
    test("LINE isolated webhook: " + name, async () => {
        const s = simulation({ blocked: name === "blocked", fails: name === "wake" ? 6 : 0 });
        const send = s.boot();
        if (name === "race") {
            const codes = await Promise.all([send(event), s.boot()(second)]);
            assert.ok(codes.includes(200));
            assert.equal(s.files.length, 1);
            await s.control.recover();
            assert.equal(s.db.get("event-B"), "processed");
        } else if (name === "lookup outage") {
            await send(event);
            s.control.outage = true;
            assert.equal(await send(second), 503);
            assert.equal(s.files.length, 1);
            s.control.outage = false;
            await s.control.recover();
            assert.equal(s.db.get("event-B"), "processed");
        } else if (name === "crash") {
            s.db.set("event-A", "processing");
            assert.equal(await send(retry), 200);
            assert.equal(s.files.length, 0);
            s.db.set("event-A", "stale");
            s.boot();
            await s.control.recover();
        } else if (name === "lost ack") {
            s.control.lostAck = true;
            assert.equal(await send(event), 503);
            assert.equal(s.rows.length, 0);
            s.boot();
            await s.control.recover();
        } else if (name === "wake") {
            assert.equal(await send(event), 503);
            await Promise.all(Array.from({ length: 20 }, () => send(retry)));
        } else await send(event);
        assert.equal(s.db.get("event-A"), "processed", s.errors.join(" "));
        assert.equal(s.files.length, 1);
        assert.deepEqual(s.files[0].data, file);
        assert.equal(s.rows.length, 1);
        assert.match(s.rows[0][13], /local-0/);
        assert.equal(s.ledger.size, 1);
        assert.equal(s.report().forbidden, 0);
        assert.equal(
            s.notices.length,
            name === "blocked" ? 0 : ["race", "lookup outage"].includes(name) ? 2 : 1,
        );
    });
}
