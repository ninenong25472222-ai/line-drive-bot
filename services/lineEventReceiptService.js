const axios = require("axios");

function config(env = process.env) {
    return {
        url: String(env.RENTALPRO_SUPABASE_URL || "").replace(/\/$/, ""),
        key: String(env.RENTALPRO_SUPABASE_SERVICE_ROLE_KEY || "")
    };
}

function headers(key) {
    const result = { apikey: key, "Content-Type": "application/json" };
    if (!key.startsWith("sb_secret_")) result.Authorization = `Bearer ${key}`;
    return result;
}

async function claimLineEvent({ eventId, messageId = "", fileName = "", env = process.env, request = axios }) {
    if (!eventId) return { tracked: false, claimed: true, reason: "event_id_missing" };
    const { url, key } = config(env);
    if (!url || !key) return { tracked: false, claimed: true, reason: "database_not_configured" };
    const response = await request.post(`${url}/rest/v1/rpc/claim_line_event`, {
        p_event_id: String(eventId).slice(0, 200),
        p_message_id: String(messageId).slice(0, 200),
        p_file_name: String(fileName).slice(0, 255)
    }, { headers: headers(key), timeout: 15000 });
    return { tracked: true, claimed: response.data === true };
}

async function finishLineEvent({ eventId, state, error = "", outcome, driveId, env = process.env, request = axios }) {
    if (!eventId) return { tracked: false };
    const { url, key } = config(env);
    if (!url || !key) return { tracked: false };
    const response = await request.patch(`${url}/rest/v1/line_event_receipts`, {
        state: state === "processed" ? "processed" : "failed",
        storage_outcome: ["saved","duplicate","sync_pending"].includes(outcome) ? outcome : null,
        storage_drive_id: /^[\w-]{10,150}$/.test(driveId || "") ? driveId : null,
        last_error: state === "processed" ? null : String(error || "processing_failed").slice(0, 300),
        updated_at: new Date().toISOString(),
        processed_at: state === "processed" ? new Date().toISOString() : null
    }, {
        params: { event_id: `eq.${String(eventId).slice(0, 200)}` },
        headers: { ...headers(key), Prefer: "return=minimal" },
        timeout: 15000
    });
    return { tracked: response.status >= 200 && response.status < 300 };
}

function receipts(env) {
    const { url, key } = config(env);
    if (!url || !key) throw Error("LINE_STORE_MISSING");
    return { endpoint: url + "/rest/v1/line_event_receipts", options: { headers: headers(key), timeout: 15000 } };
}

// Keep the original event_id for compatibility with previously delivered events.
// Only v1 receipts carry a verified source; never guess a group for older events.
async function pendingFiles({ env = process.env, request = axios, now = Date.now() } = {}) {
    const { endpoint, options } = receipts(env);
    const before = minutes => new Date(now - minutes * 60000).toISOString();
    const { data } = await request.get(endpoint, { ...options, params: {
        select: "event_id,message_id,file_name,attempts",
        message_id: "like.v1:*",
        or: `(and(state.eq.processing,updated_at.lt.${before(10)}),and(state.eq.failed,last_error.eq.retry_requested,updated_at.lt.${before(1)}))`,
        order: "updated_at.asc", limit: 20
    } });
    return data;
}

// The existing atomic claim expires in ten minutes if a worker dies.
async function lockContent(hash, { env = process.env, request = axios } = {}) {
    const { endpoint, options } = receipts(env);
    const owner = require("node:crypto").randomUUID();
    const eventId = "lock:" + hash;
    const { claimed } = await claimLineEvent({ eventId, messageId: owner, env, request });
    if (!claimed) return null;
    const params = { event_id: "eq." + eventId, message_id: "eq." + owner };
    return () => request.delete(endpoint, { ...options, params });
}

// Persist a Drive-generated ID before streaming. A lost create response or
// temporarily stale Drive search must not result in a second file ID.
async function reserveDriveId(hash, drive, { env = process.env, request = axios } = {}) {
    const { endpoint, options } = receipts(env);
    const event_id = "drive:" + hash;
    const read = async () => (await request.get(endpoint, { ...options,
        params: { event_id: "eq." + event_id, select: "message_id" }
    })).data[0]?.message_id;
    const existing = await read();
    if (existing) return existing;
    const id = (await drive.files.generateIds({ count: 1, space: "drive" })).data.ids?.[0];
    if (!id) throw Error("NO_DRIVE_ID");
    await request.post(endpoint, { event_id, message_id: id, state: "processed" },
        { ...options, headers: { ...options.headers, Prefer: "resolution=ignore-duplicates" } });
    const reserved = await read();
    if (!reserved) throw Error("NO_RESERVED_DRIVE_ID");
    return reserved;
}

async function processed(eventId, { env = process.env, request = axios } = {}) {
    const { endpoint, options } = receipts(env);
    const { data } = await request.get(endpoint, { ...options,
        params: { event_id: "eq." + eventId, select: "state" }
    });
    return data[0]?.state === "processed";
}

module.exports = { claimLineEvent, finishLineEvent, pendingFiles, lockContent, reserveDriveId, processed };
