"use strict";

// Only retain IDs, never file data. Supabase coordinates different instances.
function createFileReceiver({ claimLineEvent, finishLineEvent, handleEvent }) {
    const pending = new Map();
    const completed = new Map();

    async function run(event, eventId) {
        let tracked = false;
        try {
            const receipt = await claimLineEvent({
                // The Cloudflare sweep retries backed-up jobs with their actual bytes.
                eventId, messageId: (event.backup ? "kv:" : "v1:") + event.source.groupId + ":" + event.message.id, fileName: event.message.fileName
            });
            if (!receipt.tracked) return false;
            if (!receipt.claimed) return true;
            tracked = receipt.tracked;
        } catch (error) {
            console.error("LINE_EVENT_RECEIPT_CLAIM_FAILED", error?.response?.status || "unavailable");
            // Never replay an unverified prior upload on a different instance.
            return false;
        }

        let result = "retry";
        try {
            result = await handleEvent(event);
        } finally {
            if (tracked) {
                try {
                    await finishLineEvent({
                        eventId, state: result === true ? "processed" : "failed",
                        outcome: event.storageOutcome, driveId: event.storageDriveId,
                        error: result === "retry" ? "retry_requested" : "processing_failed"
                    });
                } catch (error) {
                    console.error("LINE_EVENT_RECEIPT_FINALIZE_FAILED", error?.response?.status || "unavailable");
                }
            }
        }
        if (event.backup && result === false) return "review";
        if (result === "retry") return false;
        if (completed.size >= 4096) completed.delete(completed.keys().next().value);
        completed.set(eventId, Date.now() + 86400000);
        return true;
    }

    return function receive(event) {
        const id = event.webhookEventId || (event.message.id && "message:" + event.message.id);
        if (!id) return Promise.resolve(true);
        if (completed.get(id) > Date.now()) return Promise.resolve(true);
        if (!pending.has(id)) {
            pending.set(id, run(event, id).finally(() => pending.delete(id)));
        }
        return pending.get(id);
    };
}

function recoverySweep(pendingFiles, receive, allowed) {
    let running = false;
    let ready = false;
    return async () => {
        if (running) return;
        running = true;
        try {
            const rows = await pendingFiles();
            if (!ready) console.log("LINE_RECOVERY_READY");
            ready = true;
            for (const row of rows) {
                const match = /^v1:(C[0-9a-f]{32}):(\d+)$/.exec(row.message_id);
                if (!match) continue;
                const event = {
                    type: "message", source: { type: "group", groupId: match[1] },
                    message: { type: "file", id: match[2], fileName: row.file_name },
                    webhookEventId: row.event_id, deliveryContext: { isRedelivery: true },
                    recoveryAttempts: row.attempts
                };
                if (allowed(event)) await receive(event);
            }
            if (rows.length) console.log("LINE_RECOVERY_CHECKED", rows.length);
        } catch (e) {
            console.error("LINE_RECOVERY_UNAVAILABLE", e.response?.status || e.code || "offline");
        } finally {
            running = false;
        }
    };
}

module.exports = { createFileReceiver, recoverySweep };
