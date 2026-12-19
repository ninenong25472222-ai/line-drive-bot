import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const cors = {
  "access-control-allow-origin": "https://line-drive-bot.pages.dev",
  "access-control-allow-headers": "authorization, apikey, content-type, x-booking-edit-token",
  "access-control-allow-methods": "GET, POST, PATCH, OPTIONS",
  "content-type": "application/json; charset=utf-8",
};
const carStatuses = new Set(["ว่าง", "จองแล้ว", "กำลังใช้งาน", "ซ่อม", "งดใช้งาน"]);
const bookingStatuses = new Set(["รอตรวจสอบ", "ยืนยันแล้ว", "ผิดพลาด", "ยกเลิก"]);
const bookingOptionTypes = new Set(["channel", "location"]);
const lifecycleActions = new Set(["queue_trash", "restore", "confirm_delete", "delete_now"]);
const rentalStatusActions = new Set(["mark_delivered", "mark_returned", "cancel_booking", "reopen_booking"]);
const imageExtensions: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
const text = (value: unknown, max = 500) => String(value ?? "").trim().slice(0, max);
const money = (value: unknown) => { const number = Number(value); return Number.isFinite(number) && number >= 0 ? number : null; };
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: cors });
const dateOk = (value: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
};
const timeOk = (value: string) => {
  const match = value.match(/^(\d{2}):(\d{2})$/);
  return Boolean(match && Number(match[1]) <= 23 && Number(match[2]) <= 59);
};
const slot = (date: string, time: string) => new Date(`${date}T${time}:00+07:00`).getTime();

async function sha256(value: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes)).map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
function sameHash(left: string, right: string) {
  if (left.length !== right.length) return false;
  let result = 0; for (let index = 0; index < left.length; index++) result |= left.charCodeAt(index) ^ right.charCodeAt(index);
  return result === 0;
}
async function authorized(req: Request) {
  const supplied = req.headers.get("x-booking-edit-token") || "";
  const expectedHash = Deno.env.get("BOOKING_EDIT_TOKEN_HASH") || "";
  return Boolean(expectedHash) && sameHash(await sha256(supplied), expectedHash.toLowerCase());
}
async function rest(url: string, key: string, path: string, init: RequestInit = {}) {
  const result = await fetch(`${url}/rest/v1/${path}`, { ...init, headers: { apikey: key, Authorization: `Bearer ${key}`, ...(init.headers || {}) } });
  const body = await result.text();
  if (!result.ok) throw new Error(`DATABASE_${result.status}:${body.slice(0, 200)}`);
  return body ? JSON.parse(body) : null;
}
function carPayload(input: Record<string, unknown>) {
  const row: Record<string, unknown> = {};
  for (const field of ["car_ref", "model", "license_plate", "color", "image_url", "note"]) if (field in input) row[field] = text(input[field], field === "note" ? 2000 : 500);
  if ("model_year" in input) { const year = Number(input.model_year); if (Number.isInteger(year) && year >= 1900 && year <= 2200) row.model_year = year; }
  for (const field of ["default_daily_rate", "default_security_deposit"]) if (field in input) { const value = money(input[field]); if (value !== null) row[field] = value; }
  if ("status" in input && carStatuses.has(text(input.status))) row.status = text(input.status);
  if ("active" in input) row.active = Boolean(input.active);
  return row;
}
function bookingPayload(input: Record<string, unknown>) {
  const row: Record<string, unknown> = {};
  for (const field of ["car_id", "customer_name", "customer_phone", "customer_email", "booking_channel", "pickup_date", "pickup_time", "pickup_location", "return_date", "return_time", "return_location", "tax_company_name"]) row[field] = text(input[field], field.endsWith("date") ? 10 : field.endsWith("time") ? 5 : 500);
  row.booking_note = text(input.booking_note, 2000); row.wants_tax_invoice = Boolean(input.wants_tax_invoice); row.withhold_tax_5 = Boolean(input.withhold_tax_5);
  for (const field of ["daily_rate", "booking_deposit", "security_deposit", "delivery_fee", "service_total"]) row[field] = money(input[field]);
  return row;
}
function bookingUpdatePayload(input: Record<string, unknown>) {
  const row: Record<string, unknown> = {};
  for (const field of ["customer_name", "customer_phone", "booking_no", "car", "pickup_date", "pickup_time", "pickup_location", "return_date", "return_time", "return_location"]) {
    if (field in input) row[field] = text(input[field], field.endsWith("_date") ? 10 : field.endsWith("_time") ? 5 : 500);
  }
  if ("car_id" in input) row.car_id = text(input.car_id, 80) || null;
  for (const field of ["daily_rate", "booking_deposit", "security_deposit", "delivery_fee"]) {
    if (field in input) row[field] = money(input[field]);
  }
  for (const field of ["wants_tax_invoice", "withhold_tax_5"]) {
    if (field in input) row[field] = input[field] === true || input[field] === "true" || input[field] === "on";
  }
  if ("tax_company_name" in input) row.tax_company_name = text(input.tax_company_name, 500);
  if ("status" in input && bookingStatuses.has(text(input.status))) row.status = text(input.status);
  return row;
}
async function bookingById(url: string, key: string, id: string) {
  const rows = await rest(url, key, `rental_bookings?id=eq.${encodeURIComponent(id)}&select=*`);
  return Array.isArray(rows) ? rows[0] : null;
}
async function listBookings(url: string, key: string) {
  const query = new URLSearchParams({
    select: "id,source,source_label,status,rental_status,rental_status_history,delivered_at,returned_at,cancelled_at,cancellation_reason,status_before_cancel,deletion_status,pending_deletion_at,trashed_at,restored_at,deleted_at,trash_reason,duplicate_of,duplicate_reason,allow_vehicle_overlap,late_free_minutes,company,booking_no,customer_name,customer_phone,customer_email,booking_channel,car_id,pickup_date,pickup_on,pickup_time,pickup_location,return_date,return_on,return_time,return_location,car,daily_rate,booking_deposit,security_deposit,delivery_fee,service_total,pricing_snapshot,booking_note,wants_tax_invoice,tax_company_name,withhold_tax_5,file_name,drive_url,created_at,sync_status,ocr_review_status,ocr_reviewed_at,ocr_reviewed_fields,change_history",
    order: "pickup_date.asc.nullslast,pickup_time.asc.nullslast,created_at.desc",
    limit: "500",
  });
  const rows: Record<string, unknown>[] = [];
  for (let offset = 0; ; offset += 500) {
    const page = new URLSearchParams(query); page.set("offset", String(offset));
    const batch = await rest(url, key, `rental_bookings?${page}`);
    if (!Array.isArray(batch)) return response({ error: "ข้อมูลรายการจองจากระบบไม่ถูกต้อง" }, 502);
    rows.push(...batch);
    if (batch.length < 500) break;
  }
  return response(rows);
}
async function bookingFile(url: string, key: string, id: string, download: boolean) {
  const rows = await rest(url, key, `rental_bookings?id=eq.${encodeURIComponent(id)}&select=drive_url,file_name,booking_no&limit=1`);
  const booking = Array.isArray(rows) ? rows[0] : null;
  if (!booking) return response({ error: "ไม่พบรายการจอง" }, 404);
  const driveUrl = text(booking.drive_url, 2000);
  let parsed: URL;
  try { parsed = new URL(driveUrl); } catch { return response({ error: "รายการนี้ไม่มีไฟล์ใบจองที่เปิดได้" }, 422); }
  if (parsed.protocol !== "https:" || !["drive.google.com", "docs.google.com"].includes(parsed.hostname.toLowerCase())) return response({ error: "ลิงก์ไฟล์ไม่ใช่ Google Drive" }, 422);
  const driveId = parsed.pathname.match(/\/file\/d\/([A-Za-z0-9_-]+)/)?.[1] || parsed.searchParams.get("id") || "";
  if (download && !driveId) return response({ error: "แปลงลิงก์ดาวน์โหลดไม่สำเร็จ" }, 422);
  return response({ url: download ? `https://drive.google.com/uc?export=download&id=${encodeURIComponent(driveId)}` : driveUrl, file_name: text(booking.file_name), booking_no: text(booking.booking_no) });
}
async function bookingPdfContent(url: string, key: string, id: string, download: boolean) {
  const rows = await rest(url, key, `rental_bookings?id=eq.${encodeURIComponent(id)}&select=drive_url,file_name,booking_no&limit=1`);
  const booking = Array.isArray(rows) ? rows[0] : null;
  if (!booking) return response({ error: "ไม่พบรายการจอง" }, 404);
  let driveUrl: URL;
  try { driveUrl = new URL(text(booking.drive_url, 2000)); } catch { return response({ error: "รายการนี้ไม่มีไฟล์ใบจองที่เปิดได้" }, 422); }
  if (driveUrl.protocol !== "https:" || !["drive.google.com", "drive.usercontent.google.com", "docs.google.com"].includes(driveUrl.hostname.toLowerCase())) return response({ error: "ลิงก์ไฟล์ไม่ใช่ Google Drive" }, 422);
  const driveId = driveUrl.pathname.match(/\/file\/d\/([A-Za-z0-9_-]+)/)?.[1] || driveUrl.searchParams.get("id") || "";
  if (!/^[A-Za-z0-9_-]{10,200}$/.test(driveId)) return response({ error: "ไม่พบรหัสไฟล์ Google Drive" }, 422);

  const downloadUrls = [
    `https://drive.usercontent.google.com/download?id=${encodeURIComponent(driveId)}&export=download&confirm=t`,
    `https://drive.google.com/uc?export=download&id=${encodeURIComponent(driveId)}&confirm=t`,
  ];
  let bytes: Uint8Array | null = null;
  let sawTooLarge = false;
  for (const downloadUrl of downloadUrls) {
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 45000);
        try {
          const fileResponse = await fetch(downloadUrl, { signal: controller.signal });
          if ([408, 425, 429, 500, 502, 503, 504].includes(fileResponse.status) && attempt < 3) {
            await new Promise((resolve) => setTimeout(resolve, 500 * attempt));
            continue;
          }
          if (!fileResponse.ok) break;
          const announcedSize = Number(fileResponse.headers.get("content-length") || 0);
          if (announcedSize > 40 * 1024 * 1024) { sawTooLarge = true; break; }
          const received = new Uint8Array(await fileResponse.arrayBuffer());
          if (received.byteLength > 40 * 1024 * 1024) { sawTooLarge = true; break; }
          if (received.length >= 5 && new TextDecoder().decode(received.slice(0, 5)) === "%PDF-") { bytes = received; break; }
          // Drive sometimes serves a confirmation/error HTML page from its first
          // download URL; try its alternate public-download endpoint next.
          break;
        } finally { clearTimeout(timer); }
      } catch (error) {
        if (attempt >= 3) break;
        await new Promise((resolve) => setTimeout(resolve, 500 * attempt));
      }
    }
    if (bytes || sawTooLarge) break;
  }
  if (sawTooLarge) return response({ error: "ไฟล์ใหญ่เกิน 40 MB" }, 413);
  if (!bytes) return response({ error: "Google Drive ดาวน์โหลด PDF ไม่สำเร็จ หรือไฟล์ยังไม่ได้เปิดสิทธิ์ด้วยลิงก์" }, 502);
  const name = text(booking.file_name, 200) || text(booking.booking_no, 80) || "booking";
  const safeName = name.replace(/[\r\n"\\/]/g, "_").replace(/\.pdf$/i, "").slice(0, 120) || "booking";
  const encodedName = encodeURIComponent(`${safeName}.pdf`).replace(/[!'()*]/g, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`);
  return new Response(bytes, { status: 200, headers: { ...cors, "content-type": "application/pdf", "content-disposition": `${download ? "attachment" : "inline"}; filename="booking.pdf"; filename*=UTF-8''${encodedName}`, "content-length": String(bytes.byteLength), "x-content-type-options": "nosniff", "cache-control": "no-store" } });
}
async function reparseBooking(input: Record<string, unknown>, url: string, key: string, id: string) {
  const current = await bookingById(url, key, id);
  if (!current) return response({ error: "ไม่พบรายการจอง" }, 404);
  const fields = ["pickup_date", "pickup_time", "return_date", "return_time"];
  const isValidField = (field: string, value: string) => field.endsWith("_date") ? dateOk(value) : timeOk(value);
  const needsScheduleRepair = fields.some((field) => !isValidField(field, text(current[field])));
  const needsCustomerName = !text(current.customer_name);
  if (!needsScheduleRepair && !needsCustomerName) return response({ error: "ชื่อ วัน และเวลาครบแล้ว ไม่ต้องอ่านซ้ำ" }, 409);
  const patch: Record<string, unknown> = {};
  for (const field of fields) {
    const value = text(input[field], 20);
    if (isValidField(field, text(current[field])) || !value) continue;
    if (isValidField(field, value)) patch[field] = value;
  }
  const candidateName = text(input.customer_name, 200);
  if (needsCustomerName && candidateName && candidateName.toLocaleLowerCase() !== text(current.company).toLocaleLowerCase()) {
    patch.customer_name = candidateName;
  }
  if (!Object.keys(patch).length) return response({ error: "ไม่พบชื่อลูกค้า วันที่ หรือเวลาที่เติมได้" }, 422);
  const merged = { ...current, ...patch };
  if (fields.every((field) => text(merged[field])) && slot(text(merged.return_date), text(merged.return_time)) <= slot(text(merged.pickup_date), text(merged.pickup_time))) return response({ error: "เวลาในไฟล์ไม่ถูกต้อง วันคืนรถต้องหลังวันส่งรถ" }, 422);
  patch.updated_at = new Date().toISOString();
  const updatedRows = await rest(url, key, `rental_bookings?id=eq.${encodeURIComponent(id)}`, { method: "PATCH", headers: { "content-type": "application/json", Prefer: "return=representation" }, body: JSON.stringify(patch) });
  const booking = Array.isArray(updatedRows) ? updatedRows[0] : null;
  return booking ? response({ booking, updatedFields: Object.keys(patch).filter((field) => field !== "updated_at") }) : response({ error: "บันทึกข้อมูลที่อ่านได้ไม่สำเร็จ" }, 502);
}
async function confirmOcrReview(url: string, key: string, id: string) {
  const current = await bookingById(url, key, id);
  if (!current) return response({ error: "ไม่พบรายการจอง" }, 404);
  const missing = ["customer_name", "car", "pickup_date", "pickup_time", "return_date", "return_time"].filter((field) => !text(current[field]));
  if (missing.length) return response({ error: "ยังยืนยันไม่ได้ กรุณาตรวจ/เติมชื่อลูกค้า รถ วันและเวลาให้ครบก่อน" }, 422);
  if (!dateOk(text(current.pickup_date)) || !dateOk(text(current.return_date)) || !timeOk(text(current.pickup_time)) || !timeOk(text(current.return_time)) || slot(text(current.return_date), text(current.return_time)) <= slot(text(current.pickup_date), text(current.pickup_time))) {
    return response({ error: "วันหรือเวลาไม่ถูกต้อง กรุณาแก้ข้อมูลก่อนยืนยัน" }, 422);
  }
  const fields = ["customer_name", "car", "pickup_date", "pickup_time", "return_date", "return_time"];
  const saved = await rest(url, key, `rental_bookings?id=eq.${encodeURIComponent(id)}`, { method: "PATCH", headers: { "content-type": "application/json", Prefer: "return=representation" }, body: JSON.stringify({ ocr_review_status: "confirmed", ocr_reviewed_at: new Date().toISOString(), ocr_reviewed_fields: fields, updated_at: new Date().toISOString() }) });
  return Array.isArray(saved) && saved[0] ? response(saved[0]) : response({ error: "บันทึกผลตรวจไม่สำเร็จ" }, 502);
}
async function lifecycleBooking(input: Record<string, unknown>, url: string, key: string, id: string) {
  const action = text(input.lifecycle_action, 40);
  if (!lifecycleActions.has(action)) return response({ error: "คำสั่งถังขยะไม่ถูกต้อง" }, 400);
  const current = await bookingById(url, key, id);
  if (!current) return response({ error: "ไม่พบรายการจอง" }, 404);
  const now = new Date().toISOString();
  const hasFile = Boolean(text(current.drive_file_id));
  const isDuplicate = Boolean(text(current.duplicate_of));
  let patch: Record<string, unknown>;
  if (action === "delete_now") {
    if (!["active", "restored", "pending_move", "move_failed"].includes(text(current.deletion_status || "active"))) return response({ error: "รายการนี้กำลังลบอยู่หรือถูกลบแล้ว" }, 409);
    patch = {
      previous_status: text(current.status),
      deletion_status: hasFile && !isDuplicate ? "pending_permanent_delete" : "deleted",
      pending_deletion_at: now,
      trashed_at: null,
      deleted_at: hasFile && !isDuplicate ? null : now,
      trash_reason: text(input.trash_reason, 500) || "ผู้ดูแลยืนยันลบถาวรจากหน้าเว็บ",
    };
  } else if (action === "queue_trash") {
    if (["pending_move", "pending_confirmation", "pending_permanent_delete", "deleted"].includes(text(current.deletion_status))) return response({ error: "รายการนี้อยู่ในขั้นตอนถังขยะแล้ว" }, 409);
    patch = {
      previous_status: text(current.status) || "รอตรวจสอบ",
      ...(isDuplicate ? {} : { status: "ยกเลิก" }),
      deletion_status: hasFile && !isDuplicate ? "pending_move" : "pending_confirmation",
      trash_reason: text(input.trash_reason, 500) || (isDuplicate ? "สำเนารายการ — ใช้ไฟล์ Google Drive เดียวกับรายการหลัก" : "ย้ายจากหน้ารายการจอง"),
      pending_deletion_at: hasFile && !isDuplicate ? null : now,
      trashed_at: hasFile && !isDuplicate ? null : now,
      restored_at: null,
      deleted_at: null,
    };
  } else if (action === "restore") {
    if (text(current.deletion_status) === "deleted") return response({ error: "รายการนี้ลบไฟล์ถาวรแล้ว จึงกู้คืนจากระบบไม่ได้" }, 409);
    patch = !isDuplicate && hasFile && text(current.deletion_status) === "pending_confirmation"
      ? { deletion_status: "restore_requested", restored_at: null }
      : { deletion_status: "restored", status: text(current.previous_status) || "รอตรวจสอบ", restored_at: now, pending_deletion_at: null, trash_reason: null };
  } else {
    if (text(current.deletion_status) !== "pending_confirmation") return response({ error: "ยืนยันลบได้เฉพาะรายการที่ย้ายเข้าถังขยะแล้ว" }, 409);
    patch = hasFile && !isDuplicate
      ? { deletion_status: "pending_permanent_delete" }
      : { deletion_status: "deleted", deleted_at: now };
  }
  patch.updated_at = now;
  const expectedStatus = text(current.deletion_status) || "active";
  const saved = await rest(url, key, `rental_bookings?id=eq.${encodeURIComponent(id)}&deletion_status=eq.${encodeURIComponent(expectedStatus)}`, { method: "PATCH", headers: { "content-type": "application/json", Prefer: "return=representation" }, body: JSON.stringify(patch) });
  const updated = Array.isArray(saved) ? saved[0] : saved;
  if (!updated) return response({ error: "สถานะรายการเปลี่ยนระหว่างทำงาน โปรดรีเฟรชแล้วลองอีกครั้ง" }, 409);
  return response(updated);
}
async function changeRentalStatus(input: Record<string, unknown>, url: string, key: string, id: string) {
  const action = text(input.rental_status_action, 40);
  if (!rentalStatusActions.has(action)) return response({ error: "คำสั่งเปลี่ยนสถานะไม่ถูกต้อง" }, 400);
  const current = await bookingById(url, key, id);
  if (!current) return response({ error: "ไม่พบรายการจอง" }, 404);
  const from = text(current.rental_status, 30) || "scheduled";
  const now = new Date().toISOString();
  let to = "";
  let reason = text(input.cancellation_reason, 500);
  const patch: Record<string, unknown> = { updated_at: now };
  if (action === "mark_delivered") {
    if (from !== "scheduled" || ["ยกเลิก", "ผิดพลาด"].includes(text(current.status))) return response({ error: "ส่งรถแล้วได้เฉพาะรายการที่ยังไม่ยกเลิก" }, 409);
    to = "delivered"; patch.delivered_at = now;
  } else if (action === "mark_returned") {
    if (from !== "delivered") return response({ error: "ยืนยันรับรถคืนได้หลังจากกดยืนยันส่งรถแล้ว" }, 409);
    to = "returned"; patch.returned_at = now;
  } else if (action === "cancel_booking") {
    if (from !== "scheduled" || ["ยกเลิก", "ผิดพลาด"].includes(text(current.status))) return response({ error: "ยกเลิกได้เฉพาะรายการที่ยังไม่ส่งรถ" }, 409);
    if (!reason) return response({ error: "กรอกเหตุผลการยกเลิกก่อนบันทึก" }, 400);
    to = "cancelled"; patch.cancelled_at = now; patch.cancellation_reason = reason;
    patch.status_before_cancel = text(current.status) || "รอตรวจสอบ"; patch.status = "ยกเลิก";
  } else {
    if (from !== "cancelled") return response({ error: "คืนสถานะได้เฉพาะรายการที่ยกเลิกแล้ว" }, 409);
    if (text(current.car_id) && dateOk(text(current.pickup_date)) && timeOk(text(current.pickup_time)) && dateOk(text(current.return_date)) && timeOk(text(current.return_time))) {
      const candidates = await rest(url, key, `rental_bookings?car_id=eq.${encodeURIComponent(text(current.car_id))}&id=neq.${encodeURIComponent(id)}&duplicate_of=is.null&deletion_status=in.(active,restored)&status=not.in.(ยกเลิก,ผิดพลาด)&pickup_on=lte.${encodeURIComponent(text(current.return_date))}&return_on=gte.${encodeURIComponent(text(current.pickup_date))}&select=id,pickup_date,pickup_time,return_date,return_time,customer_name,booking_no`);
      const conflict = (candidates || []).find((row: Record<string, unknown>) => dateOk(text(row.pickup_date)) && timeOk(text(row.pickup_time)) && dateOk(text(row.return_date)) && timeOk(text(row.return_time)) && overlaps(current, row));
      if (conflict) return response({ error: "กู้คืนไม่ได้ เพราะรถคันนี้มีรายการจองซ้อนในช่วงเวลาดังกล่าว", conflict }, 409);
    }
    to = "scheduled"; patch.status = text(current.status_before_cancel) || "ยืนยันแล้ว";
  }
  const history = Array.isArray(current.rental_status_history) ? current.rental_status_history : [];
  patch.rental_status = to;
  patch.rental_status_history = [...history, { from, to, at: now, reason: reason || null }];
  const saved = await rest(url, key, `rental_bookings?id=eq.${encodeURIComponent(id)}&rental_status=eq.${encodeURIComponent(from)}&status=eq.${encodeURIComponent(text(current.status))}`, { method: "PATCH", headers: { "content-type": "application/json", Prefer: "return=representation" }, body: JSON.stringify(patch) });
  const updated = Array.isArray(saved) ? saved[0] : saved;
  if (!updated) return response({ error: "รายการเปลี่ยนสถานะระหว่างทำงาน โปรดรีเฟรชแล้วลองอีกครั้ง" }, 409);
  return response(updated);
}
function overlaps(candidate: Record<string, unknown>, existing: Record<string, unknown>) {
  return slot(String(candidate.pickup_date), String(candidate.pickup_time)) < slot(String(existing.return_date), String(existing.return_time)) && slot(String(candidate.return_date), String(candidate.return_time)) > slot(String(existing.pickup_date), String(existing.pickup_time));
}
function chargedDays(durationMs: number, graceMinutes: unknown) {
  const grace = Number(graceMinutes);
  const graceMs = Number.isFinite(grace) ? Math.max(0, Math.min(1440, Math.floor(grace))) * 60000 : 0;
  return Math.max(1, Math.ceil(Math.max(0, durationMs - graceMs) / 86400000));
}
async function uploadCarPhoto(input: Record<string, unknown>, url: string, key: string) {
  const base64 = typeof input.image_data === "string" ? input.image_data : "";
  const contentType = text(input.image_type, 100).toLowerCase();
  if (!base64) return "";
  if (!imageExtensions[contentType]) throw new Error("IMAGE_TYPE_NOT_ALLOWED");
  if (base64.length > 7_000_000 || !/^[A-Za-z0-9+/=]+$/.test(base64)) throw new Error("IMAGE_TOO_LARGE_OR_INVALID");
  const binary = atob(base64);
  if (binary.length > 5 * 1024 * 1024) throw new Error("IMAGE_TOO_LARGE_OR_INVALID");
  const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  const path = `cars/${crypto.randomUUID()}.${imageExtensions[contentType]}`;
  const result = await fetch(`${url}/storage/v1/object/car-photos/${path}`, { method: "POST", headers: { apikey: key, Authorization: `Bearer ${key}`, "content-type": contentType, "x-upsert": "false" }, body: bytes });
  if (!result.ok) throw new Error(`CAR_PHOTO_UPLOAD_${result.status}`);
  return `${url}/storage/v1/object/public/car-photos/${path}`;
}
async function saveCar(req: Request, url: string, key: string, id = "") {
  const input = await req.json(); const car = carPayload(input);
  const uploadedImageUrl = await uploadCarPhoto(input, url, key);
  if (uploadedImageUrl) car.image_url = uploadedImageUrl;
  if (!id && (!car.car_ref || !car.model)) return response({ error: "กรอกรหัสเรียกรถและรุ่นรถ" }, 400);
  if (id && !Object.keys(car).length) return response({ error: "ข้อมูลรถไม่ครบ" }, 400);
  car.updated_at = new Date().toISOString();
  const saved = await rest(url, key, id ? `rental_cars?id=eq.${encodeURIComponent(id)}` : "rental_cars", { method: id ? "PATCH" : "POST", headers: { "content-type": "application/json", Prefer: "return=representation" }, body: JSON.stringify(car) });
  const row = Array.isArray(saved) ? saved[0] : saved;
  return row ? response(row, id ? 200 : 201) : response({ error: "ไม่พบรถ" }, 404);
}
async function saveBookingOption(req: Request, url: string, key: string) {
  const input = await req.json();
  const optionType = text(input.option_type, 30), label = text(input.label, 120);
  if (!bookingOptionTypes.has(optionType) || !label) return response({ error: "ระบุชนิดและชื่อรายการให้ครบ" }, 400);
  const saved = await rest(url, key, "rental_booking_options?on_conflict=option_type,label", { method: "POST", headers: { "content-type": "application/json", Prefer: "resolution=merge-duplicates,return=representation" }, body: JSON.stringify({ option_type: optionType, label }) });
  return response(Array.isArray(saved) && saved[0] ? saved[0] : { option_type: optionType, label }, 201);
}
async function rentalSettings(url: string, key: string) {
  const rows = await rest(url, key, "rental_settings?setting_key=eq.late_return_grace_minutes&select=setting_value&limit=1");
  const minutes = Number(Array.isArray(rows) ? rows[0]?.setting_value : 60);
  return Number.isInteger(minutes) && minutes >= 0 && minutes <= 1440 ? minutes : 60;
}
async function handleRentalSettings(req: Request, url: string, key: string) {
  if (req.method === "GET") return response({ late_free_minutes: await rentalSettings(url, key) });
  if (req.method !== "PATCH") return response({ error: "Method not allowed" }, 405);
  const input = await req.json();
  const hours = Number(input.late_free_hours);
  if (!Number.isFinite(hours) || hours < 0 || hours > 24 || Math.abs(Math.round(hours * 60) - hours * 60) > 0.000001) return response({ error: "เวลาผ่อนผันต้องอยู่ระหว่าง 0 ถึง 24 ชั่วโมง และเพิ่มครั้งละ 1 นาที" }, 400);
  const minutes = Math.round(hours * 60);
  await rest(url, key, "rental_settings?on_conflict=setting_key", { method: "POST", headers: { "content-type": "application/json", Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify({ setting_key: "late_return_grace_minutes", setting_value: String(minutes), updated_at: new Date().toISOString() }) });
  return response({ late_free_minutes: minutes, late_free_hours: hours });
}
async function saveBooking(req: Request, url: string, key: string) {
  const input = await req.json();
  const booking = bookingPayload(input);
  if (!text(booking.car_id) || !text(booking.customer_name) || !dateOk(text(booking.pickup_date)) || !dateOk(text(booking.return_date)) || !timeOk(text(booking.pickup_time)) || !timeOk(text(booking.return_time))) return response({ error: "กรอกข้อมูลลูกค้า รถ วัน และเวลาให้ครบ" }, 400);
  if (booking.wants_tax_invoice && !text(booking.tax_company_name)) return response({ error: "กรอกชื่อบริษัทสำหรับใบกำกับภาษีให้ครบ" }, 400);
  if (["daily_rate", "booking_deposit", "security_deposit", "delivery_fee", "service_total"].some((field) => booking[field] === null)) return response({ error: "ยอดเงินต้องเป็นตัวเลขตั้งแต่ 0 ขึ้นไป" }, 400);
  if (Number(booking.daily_rate) <= 0) return response({ error: "ราคาต่อวันต้องมากกว่า 0 บาท" }, 400);
  const rentalMinutes = (slot(text(booking.return_date), text(booking.return_time)) - slot(text(booking.pickup_date), text(booking.pickup_time))) / 60000;
  if (!Number.isFinite(rentalMinutes) || rentalMinutes <= 0) return response({ error: "วันและเวลาคืนรถต้องหลังวันและเวลาส่งรถ" }, 400);
  const lateFreeMinutes = await rentalSettings(url, key);
  const billableDays = Math.max(1, Math.ceil(Math.max(0, rentalMinutes - lateFreeMinutes) / 1440));
  booking.late_free_minutes = lateFreeMinutes;
  booking.service_total = (Math.round(Number(booking.daily_rate) * 100) * billableDays + Math.round(Number(booking.delivery_fee) * 100)) / 100;
  booking.pricing_snapshot = { pickup_date: booking.pickup_date, pickup_time: booking.pickup_time, return_date: booking.return_date, return_time: booking.return_time, duration_minutes: Math.round(rentalMinutes), billable_days: billableDays, late_free_minutes: lateFreeMinutes, daily_rate: Number(booking.daily_rate), delivery_fee: Number(booking.delivery_fee), service_total: booking.service_total, wants_tax_invoice: booking.wants_tax_invoice, vat_7: booking.wants_tax_invoice ? Math.round(booking.service_total * 0.07 * 100) / 100 : 0, withhold_tax_5: booking.withhold_tax_5, withholding_5: booking.withhold_tax_5 ? Math.round(booking.service_total * 0.05 * 100) / 100 : 0, formula: "daily_rate × billable_days + delivery_fee", captured_at: new Date().toISOString() };
  const found = await rest(url, key, `rental_cars?id=eq.${encodeURIComponent(text(booking.car_id))}&select=id,car_ref,model,status,active&limit=1`);
  const car = Array.isArray(found) ? found[0] : null;
  if (!car || !car.active || ["ซ่อม", "งดใช้งาน"].includes(car.status)) return response({ error: "รถคันนี้ไม่พร้อมรับงาน" }, 409);
  const allowOverlap = input.allow_overlap === true;
  if (!allowOverlap) {
    const candidates = await rest(url, key, `rental_bookings?car_id=eq.${encodeURIComponent(car.id)}&duplicate_of=is.null&deletion_status=in.(active,restored)&status=not.in.(ยกเลิก,ผิดพลาด)&pickup_on=lte.${encodeURIComponent(text(booking.return_date))}&return_on=gte.${encodeURIComponent(text(booking.pickup_date))}&select=id,pickup_date,pickup_time,return_date,return_time,customer_name,booking_no`);
    const conflict = (candidates || []).find((row: Record<string, unknown>) => dateOk(text(row.pickup_date)) && timeOk(text(row.pickup_time)) && dateOk(text(row.return_date)) && timeOk(text(row.return_time)) && overlaps(booking, row));
    if (conflict) return response({ error: "รถคันนี้มีคิวจองซ้อนในช่วงเวลาที่เลือก", confirmation_required: true, conflict }, 409);
  }
  booking.allow_vehicle_overlap = allowOverlap;
  const bookingNo = `WEB-${text(booking.pickup_date).replaceAll("-", "")}-${crypto.randomUUID().slice(0, 5).toUpperCase()}`;
  const created = await rest(url, key, "rental_bookings", { method: "POST", headers: { "content-type": "application/json", Prefer: "return=representation" }, body: JSON.stringify({ ...booking, car: `${car.model}${car.car_ref ? ` · ${car.car_ref}` : ""}`, booking_no: bookingNo, source: "Dashboard", source_label: "เว็บไซต์ / ออกใบจอง", company: "Rental Desk", status: "ยืนยันแล้ว", file_hash: `manual:${crypto.randomUUID()}`, created_at: new Date().toISOString(), updated_at: new Date().toISOString() }) });
  return response(Array.isArray(created) ? created[0] : created, 201);
}
async function updateBooking(req: Request, url: string, key: string, id: string) {
  const input = await req.json();
  if (typeof input === "object" && input && input.status === "ยกเลิก") return response({ error: "กรุณาใช้ปุ่มยกเลิกการจองและระบุเหตุผล" }, 400);
  if (typeof input === "object" && input && input.confirm_ocr === true) return confirmOcrReview(url, key, id);
  if (typeof input === "object" && input && input.reparse_only === true) return reparseBooking(input, url, key, id);
  if (typeof input === "object" && input && "rental_status_action" in input) return changeRentalStatus(input, url, key, id);
  if (typeof input === "object" && input && "lifecycle_action" in input) return lifecycleBooking(input, url, key, id);
  const booking = bookingUpdatePayload(input);
  if (!Object.keys(booking).length) return response({ error: "ไม่มีข้อมูลที่แก้ไขได้" }, 400);
  const current = await bookingById(url, key, id);
  if (!current) return response({ error: "ไม่พบรายการจอง" }, 404);
  const criticalOcrFields = ["customer_name", "car", "car_id", "pickup_date", "pickup_time", "return_date", "return_time"];
  if (text(current.ocr_review_status) === "confirmed" && criticalOcrFields.some((field) => field in booking && text(current[field]) !== text(booking[field]))) {
    booking.ocr_review_status = "pending";
    booking.ocr_reviewed_at = null;
    booking.ocr_reviewed_fields = [];
  }
  const scheduleFields = ["pickup_date", "pickup_time", "return_date", "return_time"];
  const scheduleChanged = scheduleFields.some((field) => field in input);
  const priceFields = ["daily_rate", "delivery_fee", "booking_deposit", "security_deposit"];
  const pricingChanged = priceFields.some((field) => field in input);
  const servicePriceChanged = ["daily_rate", "delivery_fee"].some((field) => field in input);
  const taxCalculationChanged = ["wants_tax_invoice", "withhold_tax_5"].some((field) => field in input);
  if ("car_id" in input || scheduleChanged) {
    const merged = { ...(current || {}), ...booking };
    const carId = text(merged.car_id, 80);
    if (!carId) {
      if ("car_id" in input) {
        booking.car_id = null;
        if ("car" in input) booking.car = text(input.car);
      }
    } else {
      const pickupDate = text(merged.pickup_date), pickupTime = text(merged.pickup_time);
      const returnDate = text(merged.return_date), returnTime = text(merged.return_time);
      if (!dateOk(pickupDate) || !timeOk(pickupTime) || !dateOk(returnDate) || !timeOk(returnTime)) return response({ error: "กรอกวันและเวลาให้ครบก่อนจับคู่รถ" }, 400);
      const start = slot(pickupDate, pickupTime), end = slot(returnDate, returnTime);
      if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end) return response({ error: "วันและเวลาคืนรถต้องหลังวันและเวลาส่งรถ" }, 400);
      const found = await rest(url, key, `rental_cars?id=eq.${encodeURIComponent(carId)}&select=id,car_ref,model,status,active&limit=1`);
      const car = Array.isArray(found) ? found[0] : null;
      if (!car || !car.active || ["ซ่อม", "งดใช้งาน"].includes(text(car.status))) return response({ error: "รถคันนี้ไม่พร้อมรับงาน" }, 409);
      const assignmentChanged = String(current?.car_id || "") !== String(car.id);
      const intervalChanged = scheduleChanged && scheduleFields.some((field) => text(current?.[field]) !== text(merged[field]));
      if (assignmentChanged || intervalChanged) {
        const candidates = await rest(url, key, `rental_bookings?car_id=eq.${encodeURIComponent(car.id)}&id=neq.${encodeURIComponent(id)}&duplicate_of=is.null&deletion_status=in.(active,restored)&status=not.in.(ยกเลิก,ผิดพลาด)&pickup_on=lte.${encodeURIComponent(returnDate)}&return_on=gte.${encodeURIComponent(pickupDate)}&select=id,pickup_date,pickup_time,return_date,return_time,customer_name,booking_no`);
        const conflict = (candidates || []).find((row: Record<string, unknown>) => dateOk(text(row.pickup_date)) && timeOk(text(row.pickup_time)) && dateOk(text(row.return_date)) && timeOk(text(row.return_time)) && overlaps(merged, row));
        const confirmed = Boolean(conflict?.id && input.allow_overlap === true && input.confirmed_conflict_id === conflict.id);
        if (conflict && !confirmed) return response({ error: "รถคันนี้มีคิวจองซ้อนในช่วงเวลาที่เลือก", confirmation_required: true, conflict }, 409);
        booking.allow_vehicle_overlap = confirmed;
      }
      booking.car_id = car.id;
      booking.car = `${car.model}${car.car_ref ? ` · ${car.car_ref}` : ""}`;
    }
  }
  if (pricingChanged) {
    for (const field of priceFields) if (field in booking && booking[field] === null) return response({ error: "ยอดเงินต้องเป็นตัวเลขตั้งแต่ 0 ขึ้นไป" }, 400);
    const merged = { ...(current || {}), ...booking };
    const rate = Number(merged.daily_rate), fee = Number(merged.delivery_fee || 0);
    if (servicePriceChanged && rate <= 0) return response({ error: "ราคาต่อวันต้องมากกว่า 0 บาทเมื่อปรับค่าเช่า" }, 400);
    if (rate > 0 && (servicePriceChanged || scheduleChanged || taxCalculationChanged)) {
      const pickupDate = text(merged.pickup_date), pickupTime = text(merged.pickup_time);
      const returnDate = text(merged.return_date), returnTime = text(merged.return_time);
      if (!dateOk(pickupDate) || !timeOk(pickupTime) || !dateOk(returnDate) || !timeOk(returnTime)) return response({ error: "กรอกวันและเวลาให้ครบก่อนคำนวณราคา" }, 400);
      const duration = slot(returnDate, returnTime) - slot(pickupDate, pickupTime);
      if (!Number.isFinite(duration) || duration <= 0) return response({ error: "วันและเวลาคืนรถต้องหลังวันและเวลาส่งรถ" }, 400);
      const days = chargedDays(duration, merged.late_free_minutes);
      booking.service_total = (Math.round(rate * 100) * days + Math.round(fee * 100)) / 100;
      booking.pricing_snapshot = { pickup_date: pickupDate, pickup_time: pickupTime, return_date: text(merged.return_date), return_time: text(merged.return_time), duration_minutes: Math.round(duration / 60000), billable_days: days, late_free_minutes: Number(merged.late_free_minutes || 0), daily_rate: rate, delivery_fee: fee, service_total: booking.service_total, wants_tax_invoice: Boolean(merged.wants_tax_invoice), vat_7: merged.wants_tax_invoice ? Math.round(booking.service_total * 0.07 * 100) / 100 : 0, withhold_tax_5: Boolean(merged.withhold_tax_5), withholding_5: merged.withhold_tax_5 ? Math.round(booking.service_total * 0.05 * 100) / 100 : 0, formula: "daily_rate × billable_days + delivery_fee", captured_at: new Date().toISOString() };
    }
  } else if (scheduleChanged && Number(current?.daily_rate) > 0) {
    const merged = { ...(current || {}), ...booking };
    const start = slot(text(merged.pickup_date), text(merged.pickup_time));
    const end = slot(text(merged.return_date), text(merged.return_time));
    if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end) return response({ error: "วันและเวลาคืนรถต้องหลังวันและเวลาส่งรถ" }, 400);
    booking.service_total = (Math.round(Number(merged.daily_rate) * 100) * chargedDays(end - start, merged.late_free_minutes) + Math.round(Number(merged.delivery_fee || 0) * 100)) / 100;
    const days = chargedDays(end - start, merged.late_free_minutes);
    booking.pricing_snapshot = { pickup_date: text(merged.pickup_date), pickup_time: text(merged.pickup_time), return_date: text(merged.return_date), return_time: text(merged.return_time), duration_minutes: Math.round((end - start) / 60000), billable_days: days, late_free_minutes: Number(merged.late_free_minutes || 0), daily_rate: Number(merged.daily_rate), delivery_fee: Number(merged.delivery_fee || 0), service_total: booking.service_total, wants_tax_invoice: Boolean(merged.wants_tax_invoice), vat_7: merged.wants_tax_invoice ? Math.round(booking.service_total * 0.07 * 100) / 100 : 0, withhold_tax_5: Boolean(merged.withhold_tax_5), withholding_5: merged.withhold_tax_5 ? Math.round(booking.service_total * 0.05 * 100) / 100 : 0, formula: "daily_rate × billable_days + delivery_fee", captured_at: new Date().toISOString() };
  }
  if (booking.wants_tax_invoice === true && !text(booking.tax_company_name ?? current?.tax_company_name)) return response({ error: "กรอกชื่อบริษัทสำหรับใบกำกับภาษีให้ครบ" }, 400);
  booking.updated_at = new Date().toISOString();
  const saved = await rest(url, key, `rental_bookings?id=eq.${encodeURIComponent(id)}`, { method: "PATCH", headers: { "content-type": "application/json", Prefer: "return=representation" }, body: JSON.stringify(booking) });
  const row = Array.isArray(saved) ? saved[0] : saved;
  return row ? response(row) : response({ error: "ไม่พบรายการจอง" }, 404);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  const url = Deno.env.get("SUPABASE_URL") || "", key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  if (!url || !key) return response({ error: "Server configuration is incomplete" }, 500);
  if (!await authorized(req)) return response({ error: "รหัสผู้ดูแลไม่ถูกต้อง" }, 403);
  try {
    const path = new URL(req.url).pathname.replace(/\/$/, "");
    if (req.method === "GET" && path.endsWith("/bookings")) return await listBookings(url, key);
    if (req.method === "GET" && path.endsWith("/sync-jobs")) {
      const jobs = await rest(url, key, "rental_sync_jobs?select=id,event_id,target,payload,state,attempts,last_error,next_attempt_at,created_at,updated_at&order=updated_at.desc&limit=100");
      return response(Array.isArray(jobs) ? jobs : []);
    }
    const retryJobId = path.match(/\/sync-jobs\/([0-9a-f-]{36})\/retry$/i)?.[1];
    if (req.method === "POST" && retryJobId) {
      const updated = await rest(url, key, `rental_sync_jobs?id=eq.${encodeURIComponent(retryJobId)}&state=in.(failed,queued)`, { method: "PATCH", headers: { "content-type": "application/json", Prefer: "return=representation" }, body: JSON.stringify({ state: "queued", attempts: 0, last_error: null, next_attempt_at: new Date().toISOString(), updated_at: new Date().toISOString() }) });
      return Array.isArray(updated) && updated.length ? response({ ok: true, job: updated[0] }) : response({ error: "งานนี้กำลังทำอยู่หรือไม่พบงาน" }, 409);
    }
    const carPhoto = path.match(/\/cars\/([0-9a-f-]{36})\/photo$/i)?.[1];
    if (req.method === "GET" && carPhoto) {
      const rows = await rest(url, key, `rental_cars?id=eq.${encodeURIComponent(carPhoto)}&select=id,image_url&limit=1`);
      const row = Array.isArray(rows) ? rows[0] : null;
      return row ? response({ id: row.id, image_url: row.image_url || null, sharing: row.image_url ? "public_car_photos_bucket" : "no_photo" }) : response({ error: "ไม่พบข้อมูลรถ" }, 404);
    }
    if (req.method === "GET" && path.endsWith("/cars")) {
      const cars = await rest(url, key, "rental_cars?select=id,car_ref,model,license_plate,color,model_year,default_daily_rate,default_security_deposit,status,image_url,note,active,updated_at&order=model.asc,car_ref.asc");
      return response(Array.isArray(cars) ? cars : []);
    }
    if (path.endsWith("/settings") && (req.method === "GET" || req.method === "PATCH")) return await handleRentalSettings(req, url, key);
    const contentId = path.match(/\/bookings\/([0-9a-f-]{36})\/content$/i)?.[1];
    if (req.method === "GET" && contentId) return await bookingPdfContent(url, key, contentId, new URL(req.url).searchParams.get("download") === "1");
    const fileId = path.match(/\/bookings\/([0-9a-f-]{36})\/file$/i)?.[1];
    if (req.method === "GET" && fileId) return await bookingFile(url, key, fileId, new URL(req.url).searchParams.get("download") === "1");
    if (req.method === "POST" && path.endsWith("/cars")) return await saveCar(req, url, key);
    const carId = path.match(/\/cars\/([0-9a-f-]{36})$/i)?.[1];
    if (req.method === "PATCH" && carId) return await saveCar(req, url, key, carId);
    if (req.method === "POST" && path.endsWith("/bookings")) return await saveBooking(req, url, key);
    if (req.method === "POST" && path.endsWith("/options")) return await saveBookingOption(req, url, key);
    const bookingId = path.match(/\/bookings\/([0-9a-f-]{36})$/i)?.[1];
    if (req.method === "PATCH" && bookingId) return await updateBooking(req, url, key, bookingId);
    return response({ error: "Method not allowed" }, 405);
  } catch (error) {
    const message = String(error instanceof Error ? error.message : error);
    const databaseBody = message.match(/^DATABASE_\d+:(.*)$/s)?.[1] || "";
    let databaseError: Record<string, unknown> = {};
    try { databaseError = JSON.parse(databaseBody); } catch { /* Keep a generic server error for unknown database failures. */ }
    if (databaseError.code === "23P01" || databaseError.message === "CAR_BOOKING_CONFLICT") {
      return response({ error: "พบคิวรถซ้อนในช่วงเวลานี้", confirmation_required: true }, 409);
    }
    console.error("RENTAL_ADMIN_FAILED", error);
    return response({ error: "ระบบบันทึกขัดข้องชั่วคราว กรุณาลองใหม่อีกครั้ง" }, 502);
  }
});
