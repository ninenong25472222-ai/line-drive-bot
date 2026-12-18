import { adminToken, forward, json, options, renderRead } from "../_shared.js";

export async function onRequest(context) {
  const { request } = context;
  if (request.method === "OPTIONS") return options();
  if (!["GET", "POST"].includes(request.method)) return json({ error: "Method not allowed" }, 405);
  const token = adminToken(request);
  if (!token) return json({ error: "กรุณายืนยันรหัสผู้ดูแล" }, 403);
  const botUrl = String(context.env.RENDER_BOT_URL || "https://line-drive-bot-1.onrender.com").replace(/\/$/, "");
  try {
    const response = request.method === "GET" ? await renderRead(`${botUrl}/admin/billing`, token) : await fetch(`${botUrl}/admin/billing`, {
      method: request.method,
      headers: { "x-booking-edit-token": token, ...(request.method === "POST" ? { "content-type": "application/json" } : {}) },
      body: request.method === "POST" ? await request.text() : undefined,
      signal: AbortSignal.timeout(60000),
    });
    if (!response.headers.get("content-type")?.includes("application/json")) return json({ error: "ระบบทะเบียนบิลตอบกลับผิดรูปแบบ" }, 502);
    return forward(response);
  } catch (error) {
    console.error("BILLING_PROXY_FAILED", error?.message || error);
    return json({ error: "เชื่อมต่อระบบทะเบียนบิลไม่สำเร็จ" }, 502);
  }
}
