import { adminToken, forward, json, options } from "../_shared.js";

export async function onRequest(context) {
  const { request } = context;
  if (request.method === "OPTIONS") return options();
  if (request.method !== "GET") return json({ error: "Method not allowed" }, 405);
  const token = adminToken(request);
  if (!token) return json({ error: "กรุณายืนยันรหัสผู้ดูแล" }, 403);
  const botUrl = String(context.env.RENDER_BOT_URL || "https://line-drive-bot-1.onrender.com").replace(/\/$/, "");
  try {
    const response = await fetch(`${botUrl}/admin/drive-storage`, {
      headers: { "x-booking-edit-token": token },
      signal: AbortSignal.timeout(25000),
    });
    if (!response.headers.get("content-type")?.includes("application/json")) {
      return json({ error: "อ่านพื้นที่ Google Drive ไม่สำเร็จ" }, 502);
    }
    return forward(response);
  } catch (error) {
    console.error("DRIVE_STORAGE_PROXY_FAILED", error?.message || error);
    return json({ error: "เชื่อมต่อระบบจัดเก็บไฟล์ไม่สำเร็จ" }, 502);
  }
}
