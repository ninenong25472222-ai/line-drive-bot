"use strict";

// Only retain IDs, never file data. Supabase coordinates different instances;
// the local guard also covers simultaneous retries during a database outage.
function createFileReceiver({ claimLineEvent, finishLineEvent, handleEvent }) {
    const pending = new Map();
    const completed = new Map();

    async function run(event, eventId) {
        let tracked = false;
        try {
            const receipt = await claimLineEvent({
                eventId, messageId: event.message.id, fileName: event.message.fileName
            });
            if (!receipt.claimed) return true;
            tracked = receipt.tracked;
        } catch (error) {
            console.error("LINE_EVENT_RECEIPT_CLAIM_FAILED", error?.response?.status || "unavailable");
            // Never replay an unverified prior upload on a different instance.
            if (event.deliveryContext?.isRedelivery) return false;
        }

        let result = "retry";
        try {
            result = await handleEvent(event);
        } finally {
            if (tracked) {
                try {
                    await finishLineEvent({
                        eventId, state: result === true ? "processed" : "failed",
                        error: result === "retry" ? "retry_requested" : "processing_failed"
                    });
                } catch (error) {
                    console.error("LINE_EVENT_RECEIPT_FINALIZE_FAILED", error?.response?.status || "unavailable");
                }
            }
        }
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

module.exports = { createFileReceiver };
