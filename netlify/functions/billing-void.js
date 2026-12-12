exports.handler = async function handler(event) {
  const headers = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };
  if (event.httpMethod !== "POST") return { statusCode: 405, headers, body: JSON.stringify({ error: "Method not allowed" }) };
  const token = String(event.headers?.["x-booking-edit-token"] || event.headers?.["X-Booking-Edit-Token"] || "").trim();
  if (!token) return { statusCode: 403, headers, body: JSON.stringify({ error: "กรุณายืนยันรหัสผู้ดูแล" }) };
  const botUrl = String(process.env.RENDER_BOT_URL || "https://line-drive-bot-1.onrender.com").replace(/\/$/, "");
  try {
    const response = await fetch(`${botUrl}/admin/billing/void`, {
      method: "POST", headers: { "content-type": "application/json", "x-booking-edit-token": token },
      body: event.body || "{}", signal: AbortSignal.timeout(60000),
    });
    const body = await response.text();
    return { statusCode: response.status, headers, body: response.headers.get("content-type")?.includes("application/json") ? body : JSON.stringify({ error: "ระบบทะเบียนบิลตอบกลับผิดรูปแบบ" }) };
  } catch (error) {
    console.error("BILLING_VOID_PROXY_FAILED", error?.message || error);
    return { statusCode: 502, headers, body: JSON.stringify({ error: "เชื่อมต่อระบบทะเบียนบิลไม่สำเร็จ" }) };
  }
};
