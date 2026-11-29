function reply(statusCode, body) {
  return {
    statusCode,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "content-type, x-booking-edit-token",
      "access-control-allow-methods": "GET, PATCH, OPTIONS",
    },
    body: JSON.stringify(body),
  };
}

function text(value, max = 500) { return String(value == null ? "" : value).trim().slice(0, max); }

async function supabase(url, key, path, options = {}) {
  const response = await fetch(`${url}/rest/v1/${path}`, {
    ...options,
    headers: { apikey: key, Authorization: `Bearer ${key}`, ...(options.headers || {}) },
  });
  const body = await response.text();
  if (!response.ok) throw new Error(`SUPABASE_${response.status}:${body.slice(0, 200)}`);
  return body ? JSON.parse(body) : null;
}

exports.handler = async function handler(event) {
  if (event.httpMethod === "OPTIONS") return reply(204, {});
  const url = text(process.env.SUPABASE_URL).replace(/\/$/, "");
  const anonKey = text(process.env.SUPABASE_ANON_KEY);
  if (!url || !anonKey) return reply(503, { error: "ระบบเวลาผ่อนผันยังตั้งค่าไม่ครบ" });

  try {
    const response = await fetch(`${url}/functions/v1/rental-admin/settings`, {
      method: event.httpMethod,
      headers: {
        apikey: anonKey,
        Authorization: `Bearer ${anonKey}`,
        "content-type": "application/json",
        "x-booking-edit-token": text(event.headers?.["x-booking-edit-token"] || event.headers?.["X-Booking-Edit-Token"], 200),
      },
      body: event.httpMethod === "PATCH" ? (event.body || "{}") : undefined,
    });
    const body = await response.text();
    return { statusCode: response.status, headers: reply(200, {}).headers, body: body || "{}" };
  } catch (error) {
    console.error("RENTAL_SETTINGS_FAILED", error?.message || error);
    return reply(502, { error: "โหลดเวลาผ่อนผันไม่สำเร็จ" });
  }
};
