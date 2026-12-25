const render = "https://line-drive-bot-1.onrender.com";
const groups = new Set(["C6a954d191660bcbeb24433dc8f24483d", "C04cfcf9eeeae0b36bd8d22122d252928"]);
const bytes = (s) => new TextEncoder().encode(s);
const hex = (b) => Array.from(new Uint8Array(b), (n) => n.toString(16).padStart(2, "0")).join("");
const key = (secret, hash, use) =>
    crypto.subtle.importKey("raw", bytes(secret), { name: "HMAC", hash }, false, [use]);
const b64 = (s) => btoa(String.fromCharCode(...bytes(s)));
const ok = () => new Response("OK");

async function dailySummary(env, now, request = fetch) {
    const day = new Date(now + 7*3600000).toISOString().slice(0,10);
    const marker = "daily:" + day;
    if (await env.INBOX.get(marker)) return;
    const signature = hex(await crypto.subtle.sign("HMAC",
        await key(env.CHANNEL_SECRET,"SHA-256","sign"), bytes("line-daily-v1:" + now)));
    const response = await request(render + "/line-daily", {
        method:"POST", redirect:"manual", signal:AbortSignal.timeout(90000),
        headers:{"x-report-time":String(now),"x-report-signature":signature}
    });
    if (!response.ok) throw Error("daily_unavailable");
    const result = await response.json();
    if (result.day !== day || !["sent","quota"].includes(result.result)) throw Error("daily_unconfirmed");
    await env.INBOX.put(marker,result.result,{expirationTtl:172800});
}
export { dailySummary };

async function intake(req, env, ctx) {
    if (!env.CHANNEL_SECRET || !env.CHANNEL_ACCESS_TOKEN) return new Response(null, { status: 503 });
    const body = await req.arrayBuffer();
    const sig = req.headers.get("x-line-signature") || "";
    if (
        !/^[A-Za-z0-9+/]{43}=$/.test(sig) ||
        !(await crypto.subtle.verify(
            "HMAC",
            await key(env.CHANNEL_SECRET, "SHA-256", "verify"),
            Uint8Array.from(atob(sig), (c) => c.charCodeAt(0)),
            body,
        ))
    )
        return new Response(null, { status: 403 });
    const { events } = JSON.parse(new TextDecoder().decode(body));
    // Forward a signed batch only for explicit commands outside both intake groups.
    // Render verifies the LINE signature again and requires its exact destination.
    if (events.some(e => e.type === "message" && e.message?.type === "text" &&
        e.source?.type === "group" && !groups.has(e.source.groupId) &&
        ["เช็กงาน","เช็คงาน","งานวันนี้"].includes(String(e.message.text || "").trim()))) {
        ctx.waitUntil(fetch(render + "/line-commands", {
            method:"POST", redirect:"manual", body,
            headers:{"content-type":"application/json","x-line-signature":sig},
            signal:AbortSignal.timeout(28000)
        }).then(r => { if (!r.ok) console.warn("COMMAND_FAILED",r.status); })
          .catch(() => console.warn("COMMAND_UNAVAILABLE")));
    }
    for (const e of events) {
        if (
            e.type !== "message" ||
            e.message?.type !== "file" ||
            e.source?.type !== "group" ||
            !groups.has(e.source.groupId)
        )
            continue;
        const { id: message, fileName: name, fileSize: size } = e.message;
        const id = e.webhookEventId || "msg-" + message;
        if (!/^[A-Za-z0-9_-]{1,100}$/.test(id) || !/^\d{1,40}$/.test(message)) throw Error("invalid event");
        const job = {
            id,
            message,
            group: e.source.groupId,
            name: name || "file-" + message,
            size,
            created: Date.now(),
        };
        // No reply token or user ID is kept. A missed queue send is covered by the sweep.
        await env.INBOX.put("job:" + id, JSON.stringify(job));
        await env.JOBS.send(id);
    }
    return ok();
}

export async function deliver(id, env, request = fetch) {
    const store = env.INBOX;
    const job = await store.get("job:" + id, "json");
    if (!job) return false; // KV replication lag or an already completed job
    const fileKey = "file:" + id;
    let { value: body, metadata } = await store.getWithMetadata(fileKey, "arrayBuffer").catch(() => { throw Error("kv_read"); });
    if (!body) {
        const token = env.CHANNEL_ACCESS_TOKEN;
        if (!token || /[^\x21-\x7e]/.test(token)) throw Error("token_format");
        let download;
        try { download = await request(
            "https://api-data.line.me/v2/bot/message/" + job.message + "/content",
            {
                headers: { Authorization: "Bearer " + env.CHANNEL_ACCESS_TOKEN },
                redirect: "manual",
            },
        ); } catch (e) {
            const reason = String(e?.message || "");
            if (/redirect/i.test(reason)) throw Error("line_redirect");
            if (/illegal invocation/i.test(reason)) throw Error("line_invocation");
            if (/header/i.test(reason)) throw Error("line_header");
            throw Error("line_network");
        }
        if (!download.ok) throw Error("line_http_" + download.status);
        if (Number(download.headers.get("content-length")) > 26214400) throw Error("oversize");
        body = await download.arrayBuffer().catch(() => { throw Error("line_body"); });
        if (
            !body.byteLength ||
            body.byteLength > 26214400 ||
            (job.size && Number(job.size) !== body.byteLength)
        )
            throw Error("size");
        metadata = { mime: download.headers.get("content-type") || "application/octet-stream" };
        try { await store.put(fileKey, body, { metadata }); }
        catch { throw Error("kv_write"); }
    }
    const meta = b64(
        JSON.stringify({
            ...job,
            size: body.byteLength,
            mime: metadata.mime,
            time: Date.now(),
            hash: hex(await crypto.subtle.digest("SHA-256", body)),
        }),
    );
    const signature = hex(
        await crypto.subtle.sign(
            "HMAC",
            await key(env.CHANNEL_SECRET, "SHA-256", "sign"),
            bytes("line-inbox-v1:" + meta),
        ),
    );
    const result = await request(render + "/line-inbox", {
        method: "POST",
        redirect: "manual",
        body,
        headers: {
            "content-type": "application/octet-stream",
            "x-inbox-meta": meta,
            "x-inbox-signature": signature,
        },
        signal: AbortSignal.timeout(90000),
    });
    if (result.status === 422 && (await result.json()).review === id) {
        // A permanent processing error has already been reported by Render. Preserve the file.
        await store.put("review:" + id, JSON.stringify(job));
        await store.delete("job:" + id);
        return true;
    }
    if (result.status !== 200) throw Error("render_http_" + result.status);
    if ((await result.json()).stored !== id) throw Error("unconfirmed");
    await store.delete(fileKey);
    await store.delete("job:" + id);
    return true;
}

export default {
    async fetch(req, env, ctx) {
        const path = new URL(req.url).pathname;
        if (path === "/health" && req.method === "GET")
            return Response.json({
                ready: !!(env.INBOX && env.JOBS && env.CHANNEL_SECRET && env.CHANNEL_ACCESS_TOKEN),
            });
        if (path !== "/webhook" || req.method !== "POST") return new Response(null, { status: 404 });
        try {
            return await intake(req, env, ctx);
        } catch {
            return new Response(null, { status: 503 });
        }
    },
    async queue(batch, env) {
        for (const msg of batch.messages) {
            try {
                if ((await deliver(msg.body, env)) || msg.attempts >= 3) msg.ack();
                else msg.retry({ delaySeconds: 30 });
            } catch (error) {
                const reason = error?.message || "";
                console.warn("INBOX_RETRY", msg.attempts, /^(?:line_http_\d{3}|render_http_\d{3}|size|oversize|kv_write|kv_read|token_format|line_redirect|line_invocation|line_network|line_header|line_body|unconfirmed)$/.test(reason) ? reason : "transport");
                msg.retry({ delaySeconds: Math.min(60 * msg.attempts, 600) });
            }
        }
    },
    async scheduled(controller, env, ctx) {
        // 11:00 UTC = 18:00 Bangkok. Later ticks only retry an unconfirmed delivery.
        if (new Date(controller.scheduledTime).getUTCHours() === 11) {
            ctx.waitUntil(dailySummary(env, Date.now()));
        }
        // Recover even if a queue item expired. Rotate pages so bad entries cannot block later jobs.
        const cursor = await env.INBOX.get("cursor");
        const page = await env.INBOX.list({ prefix: "job:", limit: 20, ...(cursor ? { cursor } : {}) });
        for (const item of page.keys) {
            const job = await env.INBOX.get(item.name, "json");
            if (job && Date.now() - job.created > 900000) await env.JOBS.send(job.id);
        }
        if (!page.list_complete) await env.INBOX.put("cursor", page.cursor);
        else if (cursor) await env.INBOX.delete("cursor");
    },
};
