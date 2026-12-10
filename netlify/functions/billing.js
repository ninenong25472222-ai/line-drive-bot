exports.handler = async function handler(event) {
  const headers = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };
  if (!["GET", "POST"].includes(event.httpMethod)) return { statusCode: 405, headers, body: JSON.stringify({ error: "Method not allowed" }) };
  const token = String(event.headers?.["x-booking-edit-token"] || event.headers?.["X-Booking-Edit-Token"] || "").trim();
  if (!token) return { statusCode: 403, headers, body: JSON.stringify({ error: "กรุณายืนยันรหัสผู้ดูแล" }) };
  const botUrl = String(process.env.RENDER_BOT_URL || "https://line-drive-bot-1.onrender.com").replace(/\/$/, "");
  try {
    const response = await fetch(`${botUrl}/admin/billing`, {
      method: event.httpMethod,
      headers: { "x-booking-edit-token": token, ...(event.httpMethod === "POST" ? { "content-type": "application/json" } : {}) },
      body: event.httpMethod === "POST" ? event.body : undefined,
      signal: AbortSignal.timeout(60000),
    });
    const body = await response.text();
    return { statusCode: response.status, headers, body: response.headers.get("content-type")?.includes("application/json") ? body : JSON.stringify({ error: "ระบบทะเบียนบิลตอบกลับผิดรูปแบบ" }) };
  } catch (error) {
    console.error("BILLING_PROXY_FAILED", error?.message || error);
    return { statusCode: 502, headers, body: JSON.stringify({ error: "เชื่อมต่อระบบทะเบียนบิลไม่สำเร็จ" }) };
  }
};
