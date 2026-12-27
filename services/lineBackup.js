"use strict";
const crypto = require("node:crypto");
const { isAllowedSourceGroup } = require("./lineRouting");

// Verify the signed metadata before buffering anything from the internet.
// The body digest binds those headers to exactly one backup.
function authorize(req, secret, env = process.env) {
    const meta = req.get("x-inbox-meta") || "";
    const signature = req.get("x-inbox-signature") || "";
    if (!secret || !/^[a-f0-9]{64}$/.test(signature) || meta.length > 4096) return null;
    const expected = crypto
        .createHmac("sha256", secret)
        .update("line-inbox-v1:" + meta)
        .digest();
    if (!crypto.timingSafeEqual(expected, Buffer.from(signature, "hex"))) return null;
    try {
        const data = JSON.parse(Buffer.from(meta, "base64").toString("utf8"));
        const { group, id, message, name, size, time, hash } = data;
        if (
            !Number.isSafeInteger(time) ||
            Math.abs(Date.now() - time) > 300000 ||
            !/^[a-f0-9]{64}$/.test(hash) ||
            !/^[A-Za-z0-9_-]{1,100}$/.test(id) ||
            !/^\d{1,40}$/.test(message) ||
            !Number.isSafeInteger(size) ||
            size <= 0 ||
            size > 25 * 1024 * 1024 ||
            typeof name !== "string" ||
            !name
        )
            return null;
        const event = {
            type: "message",
            source: { type: "group", groupId: group },
            webhookEventId: id,
            message: { id: message, type: "file", fileName: name, fileSize: size },
        };
        const fromDestination = group === require("./lineReports").destination(env) && !!group;
        if (!fromDestination &&
            !isAllowedSourceGroup(event, env.SOURCE_GROUP_IDS || env.SOURCE_GROUP_ID, {
                includeLegacyTestGroup: !String(env.SOURCE_GROUP_IDS || "").trim(),
            })
        )
            return null;
        return { event, hash, contentType: data.mime, fromDestination };
    } catch {
        return null;
    }
}

// Admit a single upload before buffering large PDFs. Cloudflare owns the backlog.
// A disconnected client does not release the slot while Drive writes are running.
function uploadGate() {
    let busy = false;
    return (req,res,next) => {
        if (busy) return res.set("Retry-After","15").sendStatus(429);
        busy = true;
        let released = false;
        req.releaseUpload = () => {
            if (!released) busy = false;
            released = true;
        };
        const onClose = () => { if (!req.uploadStarted) req.releaseUpload(); };
        res.once("close",onClose);
        res.once("finish",onClose);
        return next();
    };
}
function registerBackup(app, express, secret, receive, processed) {
    app.post(
        "/line-inbox",
        (req, res, next) => {
            req.inbox = authorize(req, secret);
            if (!req.inbox) return res.sendStatus(403);
            next();
        },
        uploadGate(),
        express.raw({ type: "application/octet-stream", limit: "25mb", inflate: false }),
        async (req, res) => {
            const { event, hash, contentType } = req.inbox;
            if (
                !Buffer.isBuffer(req.body) ||
                req.body.length !== event.message.fileSize ||
                crypto.createHash("sha256").update(req.body).digest("hex") !== hash
            )
                return res.sendStatus(400);
            if (res.destroyed) return req.releaseUpload();
            req.uploadStarted = true;
            try {
                // Never accept a client-supplied backup via the public LINE webhook.
                event.backup = { data: req.body, headers: { "content-type": contentType } };
                const result = await receive(event);
                if (result === "review") return res.status(422).json({ review: event.webhookEventId });
                if (!result || !(await processed(event.webhookEventId)))
                    return res.sendStatus(503);
                return res.status(200).json({ stored: event.webhookEventId,
                    ...(req.inbox.fromDestination ? { outcome:event.storageOutcome || "processed" } : {}) });
            } catch {
                return res.sendStatus(503);
            } finally {
                req.releaseUpload();
            }
        },
    );
}
module.exports = { authorize, registerBackup, uploadGate };
