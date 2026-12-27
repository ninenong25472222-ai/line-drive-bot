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

const thai = ms => new Date(ms+25200000).toISOString();
const cacheKey = "reports:v1";
async function mac(env,value) {
    return hex(await crypto.subtle.sign("HMAC",await key(env.CHANNEL_SECRET,"SHA-256","sign"),bytes(value)));
}
export async function refreshReports(env, timeout=85000) {
    const now=Date.now();
    const res=await fetch(render+"/line-report-cache",{
        method:"POST",redirect:"manual",signal:AbortSignal.timeout(timeout),
        headers:{"x-report-time":String(now),"x-report-signature":await mac(env,"line-read-v1:"+now)}
    });
    if(res.status===403) {
        await env.INBOX.delete(cacheKey);
        return null;
    }
    if(!res.ok) throw Error("report_unavailable");
    const data=await res.json();
    if(!data.latest || !data.days || !/^[a-f0-9]{64}$/.test(data.audience) ||
       !Number.isSafeInteger(data.at) || Math.abs(data.at-Date.now())>120000) throw Error("bad_report");
    await env.INBOX.put(cacheKey,JSON.stringify(data),{expirationTtl:86400}).catch(()=>console.warn("REPORT_CACHE_WRITE_FAILED"));
    return data;
}
async function answer(e,env) {
    const id=e.source?.groupId;
    if(e.type!=="message" || e.message?.type!=="text" || e.source?.type!=="group" ||
        !/^C[a-f0-9]{32}$/.test(id) || groups.has(id) || !e.replyToken || e.mode==="standby") return;
    const name=String(e.message.text || "").trim();
    if(!["เช็กงาน","เช็คงาน","งานวันนี้"].includes(name)) return;
    const audience=await mac(env,"line-group:"+id);
    const cached=await env.INBOX.get(cacheKey,"json").catch(()=>null);
    if(cached && cached.audience!==audience) return;
    let data,backup=false;
    try { data=await refreshReports(env,cached?3500:20000); }
    catch { data=cached; backup=true; }
    if(!data || data.audience!==audience || Date.now()-data.at>86400000) return;
    const day=thai(Date.now()).slice(0,10);
    const note=backup?"สำรอง "+thai(data.at).slice(5,10).split("-").reverse().join("/")+" "+thai(data.at).slice(11,16):"";
    const headers={Authorization:"Bearer "+env.CHANNEL_ACCESS_TOKEN,"content-type":"application/json"};
    let message=name==="งานวันนี้"?data.days[day]:data.latest;
    if(!message) message="ข้อมูลวันนี้ยังไม่พร้อม";
    if(typeof message==="string"){
        let quota="";
        if(name==="งานวันนี้") {
            try {
                const [max,used]=await Promise.all(["","/consumption"].map(async suffix=>{
                    const r=await fetch("https://api.line.me/v2/bot/message/quota"+suffix,{headers,redirect:"manual",signal:AbortSignal.timeout(1800)});
                    if(!r.ok) throw Error("quota");
                    return r.json();
                }));
                if(Number.isInteger(max.value)&&Number.isInteger(used.totalUsage))
                    quota="โควตา Push คงเหลือ: "+Math.max(0,max.value-used.totalUsage)+"/"+max.value;
            } catch { /* quota lookup must not prevent the reply */ }
        }
        message={type:"text",text:[note,message,quota].filter(Boolean).join("\n")};
    } else if(backup) {
        message.contents.body.contents.unshift({type:"text",size:"xs",color:"#965500",text:note});
    }
    const r=await fetch("https://api.line.me/v2/bot/message/reply",{
        method:"POST",headers,redirect:"manual",signal:AbortSignal.timeout(5000),
        body:JSON.stringify({replyToken:e.replyToken,messages:[message]})
    });
    console.log("GROUP2_REPLY",backup?"cached":"live",r.status);
}

async function groupTwo(id,env) {
    if(!/^C[a-f0-9]{32}$/.test(id) || groups.has(id)) return false;
    const data=await env.INBOX.get(cacheKey,"json") || await refreshReports(env,3000);
    return data?.audience===await mac(env,"line-group:"+id);
}

// The reply token stays in this signed request only. Never use a push fallback.
async function confirmUpload(e,job,env) {
    if(groups.has(job.group) || job.group!==e.source.groupId) return;
    const info={};
    const signal=AbortSignal.timeout(20500);
    try {
        const done=await deliver(job.id,env,(url,opts)=>fetch(url,{...opts,signal}),info,job);
        if(!done) throw Error("pending");
    } catch {
        info.outcome="pending";
        await env.JOBS.send(job.id,{delaySeconds:10+Math.floor(Math.random()*35)}).catch(()=>console.warn("FILE_SWEEP_NEEDED"));
    }
    const labels={
        saved:"✅ บันทึกสำเร็จ",
        duplicate:"♻️ ไฟล์ซ้ำ · มีใน Drive แล้ว",
        processed:"✅ ประมวลผลไว้แล้ว",
        sync_pending:"✅ เก็บใน Drive แล้ว · รอซิงก์ข้อมูล",
        review:"⚠️ บันทึกไม่สำเร็จ · เก็บสำรองไว้ตรวจสอบ",
        pending:"⏳ ยังไม่ยืนยันผล · พิมพ์ เช็กงาน ภายหลัง"
    };
    if(e.replyToken && e.mode!=="standby" && !groups.has(job.group)) {
        const text=(labels[info.outcome] || labels.pending)+"\n📄 "+String(job.name).replace(/[\r\n]/g," ").slice(0,120);
        const r=await fetch("https://api.line.me/v2/bot/message/reply",{
            method:"POST",redirect:"manual",signal:AbortSignal.timeout(4500),
            headers:{Authorization:"Bearer "+env.CHANNEL_ACCESS_TOKEN,"content-type":"application/json"},
            body:JSON.stringify({replyToken:e.replyToken,messages:[{type:"text",text}]})
        });
        console.log("GROUP2_UPLOAD_REPLY",info.outcome,r.status);
    }
    if(["saved","duplicate","sync_pending"].includes(info.outcome))
        await refreshReports(env,3000).catch(()=>{});
}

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
    for (const e of events) {
        if(e.message?.type==="text") ctx.waitUntil(answer(e,env).catch(()=>console.warn("COMMAND_UNAVAILABLE")));
        if (
            e.type !== "message" ||
            e.message?.type !== "file" ||
            e.source?.type !== "group"
        )
            continue;
        const silent=groups.has(e.source.groupId);
        if(!silent && !await groupTwo(e.source.groupId,env)) continue;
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
        if(silent) await env.JOBS.send(id);
        else ctx.waitUntil(confirmUpload(e,job,env).catch(()=>console.warn("GROUP2_CONFIRM_FAILED")));
    }
    return ok();
}

export async function deliver(id, env, request = fetch, info={}, freshJob=null) {
    const store = env.INBOX;
    const job = freshJob || await store.get("job:" + id, "json");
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
        info.outcome="review";
        await store.put("review:" + id, JSON.stringify(job));
        await store.delete("job:" + id);
        return true;
    }
    if (result.status !== 200) throw Error("render_http_" + result.status);
    const receipt=await result.json();
    if (receipt.stored !== id) throw Error("unconfirmed");
    info.outcome=receipt.outcome;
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
    async queue(batch, env, ctx) {
        for (const msg of batch.messages) {
            try {
                const done = await deliver(msg.body, env);
                if (done) ctx.waitUntil(refreshReports(env).catch(()=>console.warn("REPORT_REFRESH_FAILED")));
                if (done || msg.attempts >= 3) msg.ack();
                else msg.retry({ delaySeconds: 30 });
            } catch (error) {
                const reason = error?.message || "";
                console.warn("INBOX_RETRY", msg.attempts, /^(?:line_http_\d{3}|render_http_\d{3}|size|oversize|kv_write|kv_read|token_format|line_redirect|line_invocation|line_network|line_header|line_body|unconfirmed)$/.test(reason) ? reason : "transport");
                // Spread bursts out instead of replaying the entire batch in lockstep.
                const base = reason==="render_http_429" ? 15 : 45;
                msg.retry({ delaySeconds: Math.min(base * msg.attempts, 540)+Math.floor(Math.random()*30) });
            }
        }
    },
    async scheduled(controller, env, ctx) {
        if(controller.scheduledTime) ctx.waitUntil(refreshReports(env));
        // 11:00 UTC = 18:00 Bangkok. Later ticks only retry an unconfirmed delivery.
        if (new Date(controller.scheduledTime).getUTCHours() === 11) {
            ctx.waitUntil(dailySummary(env, Date.now()));
        }
        // Recover even if a queue item expired. Rotate pages so bad entries cannot block later jobs.
        const cursor = await env.INBOX.get("cursor");
        const page = await env.INBOX.list({ prefix: "job:", limit: 20, ...(cursor ? { cursor } : {}) });
        for (const item of page.keys) {
            const job = await env.INBOX.get(item.name, "json");
            if (job && Date.now() - job.created > 600000) await env.JOBS.send(job.id,{delaySeconds:page.keys.indexOf(item)*15});
        }
        if (!page.list_complete) await env.INBOX.put("cursor", page.cursor);
        else if (cursor) await env.INBOX.delete("cursor");
    },
};
