import { adminToken, json, options } from "../../_shared.js";

export async function onRequest({ request, env }) {
  if (request.method === "OPTIONS") return options();
  if (request.method !== "GET") return json({ error: "Method not allowed" }, 405);
  const token = adminToken(request);
  if (!token) return json({ error: "กรุณาปลดล็อกข้อมูลก่อน" }, 403);
  const month = new URL(request.url).searchParams.get("month") || "";
  const base = String(env.RENDER_BOT_URL || "https://line-drive-bot-1.onrender.com").replace(/\/$/, "");
  try {
    const r = await fetch(base + "/admin/billing/accounting?month=" + encodeURIComponent(month), {
      headers: { "x-booking-edit-token": token }, signal: AbortSignal.timeout(110000)
    });
    const type = r.headers.get("content-type") || "";
    if (!r.ok && type.includes("application/json")) return json(await r.json(), r.status);
    if (!r.ok || !type.includes("application/pdf")) throw new Error();
    return new Response(r.body, { headers: {
      "content-type": "application/pdf", "cache-control": "private, no-store",
      "x-bill-count": r.headers.get("x-bill-count") || "",
      "content-disposition": "attachment; filename=accounting.pdf"
    } });
  } catch { return json({ error: "เชื่อมต่อระบบรวม PDF ไม่สำเร็จ กรุณาลองใหม่" }, 502); }
}
