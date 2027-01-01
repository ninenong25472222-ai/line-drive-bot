import { adminToken, json, options, renderRead } from "../../_shared.js";

export async function onRequest({ request, env }) {
  if (request.method === "OPTIONS") return options();
  if (request.method !== "GET") return json({ error: "Method not allowed" }, 405);
  const token = adminToken(request);
  if (!token) return json({ error: "กรุณาปลดล็อกข้อมูลก่อน" }, 403);
  const month = new URL(request.url).searchParams.get("month") || "";
  if (new URL(request.url).searchParams.get("stream") === "1") {
    const { readable, writable } = new TransformStream();
    const writer = writable.getWriter();
    const enc = new TextEncoder();
    const send = s => writer.write(enc.encode(s + "\n"));
    (async () => {
      await send(" ");
      const timer = setInterval(() => send(" ").catch(()=>{}), 4000);
      try {
        const url = new URL(request.url);
        url.searchParams.delete("stream");
        const response = await onRequest({request:new Request(url, request), env});
        clearInterval(timer);
        if (!response.ok) return await send(JSON.stringify(await response.json()));
        const reader = response.body.getReader();
        let size = 0;
        for (;;) {
          const {done,value} = await reader.read();
          if (done) break;
          size += value.length;
          for (let i=0;i<value.length;i+=16384)
            await send(btoa(String.fromCharCode(...value.subarray(i,i+16384))));
        }
        await send(JSON.stringify({size,count:response.headers.get("x-bill-count")}));
      } catch {
        await send(JSON.stringify({error:"รับไฟล์จากเซิร์ฟเวอร์ไม่ครบ"}));
      } finally { clearInterval(timer); await writer.close(); }
    })().catch(()=>writer.abort().catch(()=>{}));
    return new Response(readable,{headers:{"content-type":"text/plain;charset=utf-8","cache-control":"private, no-store, no-transform"}});
  }
  const base = String(env.RENDER_BOT_URL || "https://line-drive-bot-1.onrender.com").replace(/\/$/, "");
  try {
    const r = await renderRead(base + "/admin/billing/accounting?month=" + encodeURIComponent(month), token, 110000);
    const type = r.headers.get("content-type") || "";
    if (!r.ok && type.includes("application/json")) return json(await r.json(), r.status);
    if (!r.ok || !type.includes("application/pdf")) throw new Error();
    return new Response(r.body, { headers: {
      "content-type": "application/pdf", "cache-control": "private, no-store, no-transform",
      "x-bill-count": r.headers.get("x-bill-count") || "",
      "content-disposition": "inline"
    } });
  } catch { return json({ error: "เชื่อมต่อระบบรวม PDF ไม่สำเร็จ กรุณาลองใหม่" }, 502); }
}
