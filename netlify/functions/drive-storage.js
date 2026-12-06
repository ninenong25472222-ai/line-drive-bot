exports.handler = async function handler(event) {
  const headers = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };
  if (event.httpMethod !== "GET") return { statusCode: 405, headers, body: JSON.stringify({ error: "Method not allowed" }) };
  const token = String(event.headers?.["x-booking-edit-token"] || event.headers?.["X-Booking-Edit-Token"] || "");
  if (!token) return { statusCode: 403, headers, body: JSON.stringify({ error: "กรุณายืนยันรหัสผู้ดูแล" }) };
  const botUrl = String(process.env.RENDER_BOT_URL || "https://line-drive-bot-1.onrender.com").replace(/\/$/, "");
  try {
    const response = await fetch(`${botUrl}/admin/drive-storage`, {
      headers: { "x-booking-edit-token": token },
      signal: AbortSignal.timeout(25000),
    });
    const body = await response.text();
    return { statusCode: response.status, headers, body: response.headers.get("content-type")?.includes("application/json") ? body : JSON.stringify({ error: "อ่านพื้นที่ Google Drive ไม่สำเร็จ" }) };
  } catch (error) {
    console.error("DRIVE_STORAGE_PROXY_FAILED", error?.message || error);
    return { statusCode: 502, headers, body: JSON.stringify({ error: "เชื่อมต่อระบบจัดเก็บไฟล์ไม่สำเร็จ" }) };
  }
};
