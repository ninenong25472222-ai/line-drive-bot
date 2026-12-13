"use strict";

const { google } = require("googleapis");
const { Readable } = require("node:stream");
const { archivePath, ensureArchiveFolder } = require("./billingArchive");

function billingConfig() {
  const url = String(process.env.RENTALPRO_SUPABASE_URL || process.env.SUPABASE_URL || "").replace(/\/$/, "");
  const key = String(process.env.RENTALPRO_SUPABASE_SERVICE_ROLE_KEY || "");
  const anonKey = String(process.env.SUPABASE_ANON_KEY || "");
  return { url, key, anonKey };
}

async function verifyAdmin(token, config = billingConfig()) {
  if (!token || !config.url || !config.anonKey) return false;
  const response = await fetch(`${config.url}/functions/v1/rental-admin/settings`, {
    headers: { apikey: config.anonKey, Authorization: `Bearer ${config.anonKey}`, "x-booking-edit-token": token },
    signal: AbortSignal.timeout(15000),
  });
  return response.ok;
}

async function tableRequest(config, path, method = "GET", body) {
  if (!config.url || !config.key) throw Object.assign(new Error("Billing database is not configured"), { status: 503 });
  const response = await fetch(`${config.url}/rest/v1/billing_documents${path}`, {
    method,
    headers: { apikey: config.key, Authorization: `Bearer ${config.key}`, "content-type": "application/json", Prefer: "return=representation" },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) {
    const error = await response.text();
    if (response.status === 409 || error.includes("billing_documents_document_number_key"))
      throw Object.assign(new Error("เลขเอกสารนี้มีอยู่แล้วในทะเบียนกลาง"), { status: 409 });
    throw Object.assign(new Error(`Billing database request failed (${response.status})`), { status: 502 });
  }
  return response.json();
}

function decodePdf(value) {
  if (typeof value !== "string" || value.length > 3_000_000) throw Object.assign(new Error("ไฟล์ PDF ใหญ่เกินกำหนด"), { status: 400 });
  const buffer = Buffer.from(value, "base64");
  if (buffer.length < 100 || buffer.length > 2_000_000 || buffer.subarray(0, 5).toString("ascii") !== "%PDF-")
    throw Object.assign(new Error("ไฟล์ PDF ไม่ถูกต้อง"), { status: 400 });
  return buffer;
}

function validateDocument(input) {
  const number = String(input.number || "").trim();
  const issueDate = String(input.date || "").trim();
  try { archivePath(number, issueDate, "ลูกค้า"); }
  catch { throw Object.assign(new Error("เลขที่หรือวันที่เอกสารไม่ถูกต้อง"), { status: 400 }); }
  const type = { "ใบแจ้งหนี้": "invoice", "ใบเสนอราคา": "quote", "ใบเสร็จรับเงิน / ใบกำกับภาษี": "tax_invoice" }[input.type];
  if (!type) throw Object.assign(new Error("ประเภทเอกสารไม่ถูกต้อง"), { status: 400 });
  if (type === "tax_invoice" && (!input.vatRegisteredConfirmed || !/^\d{13}$/.test(String(input.snapshot?.profile?.tax || "").replace(/\D/g, ""))))
    throw Object.assign(new Error("ต้องยืนยันสถานะ VAT และเลขผู้เสียภาษีก่อนออกใบกำกับภาษี"), { status: 400 });
  if (type === "tax_invoice" && (!input.snapshot?.vat || !String(input.snapshot?.profile?.address || "").trim() ||
      !String(input.snapshot?.clientAddress || "").trim() || !/^\d{13}$/.test(String(input.snapshot?.clientTax || "").replace(/\D/g, ""))))
    throw Object.assign(new Error("ใบกำกับภาษีต้องมี VAT ที่อยู่ผู้ขาย ที่อยู่และเลขผู้เสียภาษีของลูกค้า"), { status: 400 });
  const customerName = String(input.snapshot?.clientName || "").trim();
  if (!customerName || customerName.length > 500) throw Object.assign(new Error("กรุณากรอกชื่อลูกค้า"), { status: 400 });
  const subtotal = Number(input.subtotal), vat = Number(input.vatAmount), total = Number(input.total);
  if (![subtotal, vat, total].every(n => Number.isFinite(n) && n >= 0 && n <= 100_000_000))
    throw Object.assign(new Error("ยอดเงินไม่ถูกต้อง"), { status: 400 });
  const customerPdf = decodePdf(input.customerPdf);
  const accountingPdf = decodePdf(input.accountingPdf);
  if (JSON.stringify(input.snapshot).length > 300_000) throw Object.assign(new Error("ข้อมูลบิลใหญ่เกินกำหนด"), { status: 400 });
  return { number, issueDate, type, customerName, subtotal, vat, total, customerPdf, accountingPdf };
}

async function monthlyAccountingPdf(token, month, auth) {
  const config = billingConfig();
  if (!(await verifyAdmin(token, config))) throw Object.assign(new Error("ไม่มีสิทธิ์ส่งออกบิล"), { status: 403 });
  const { mergeMonth } = require("./monthlyAccounting");
  const drive = google.drive({ version: "v3", auth });
  return mergeMonth(month, path => tableRequest(config, path), async fileId => {
    const result = await drive.files.get({ fileId, alt: "media", supportsAllDrives: true },
      { responseType: "arraybuffer", timeout: 20000 });
    return result.data;
  });
}

async function listBillingDocuments(token) {
  const config = billingConfig();
  if (!(await verifyAdmin(token, config))) throw Object.assign(new Error("ไม่มีสิทธิ์ดูทะเบียนบิล"), { status: 403 });
  return tableRequest(config, "?select=id,document_number,document_type,issue_date,booking_id,customer_name,subtotal,vat_amount,total_amount,status,void_reason,voided_at,customer_file_id,accounting_file_id,snapshot&order=issue_date.desc,created_at.desc&limit=500");
}

function matchesBillingRetry(record, doc, input) {
  // JSONB reorders keys; the browser regenerates the local draft timestamp on each attempt.
  const { id: oldId, ...saved } = record.snapshot || {};
  const { id: newId, ...current } = input.snapshot || {};
  return record.document_type === doc.type && record.issue_date === doc.issueDate &&
    record.booking_id === (input.bookingId ? String(input.bookingId).slice(0, 100) : null) &&
    Number(record.subtotal) === doc.subtotal && Number(record.vat_amount) === doc.vat &&
    Number(record.total_amount) === doc.total && require('node:util').isDeepStrictEqual(saved, current);
}

async function issueBillingDocument(token, input, auth) {
  const config = billingConfig();
  if (!(await verifyAdmin(token, config))) throw Object.assign(new Error("ไม่มีสิทธิ์ออกบิล"), { status: 403 });
  const doc = validateDocument(input);
  const root = String(process.env.GOOGLE_BILLING_PARENT_FOLDER_ID || "root").trim();
  const drive = google.drive({ version: "v3", auth });
  let record;
  try {
    [record] = await tableRequest(config, "", "POST", {
      document_number: doc.number, document_type: doc.type, issue_date: doc.issueDate,
      booking_id: input.bookingId ? String(input.bookingId).slice(0, 100) : null,
      customer_name: doc.customerName, customer_tax_id: String(input.snapshot?.clientTax || "").slice(0, 50),
      subtotal: doc.subtotal, vat_amount: doc.vat, total_amount: doc.total,
      snapshot: input.snapshot, status: "draft",
    });
  } catch (error) {
    if (error.status !== 409) throw error;
    [record] = await tableRequest(config, `?document_number=eq.${encodeURIComponent(doc.number)}&select=*`);
    if (!record || !matchesBillingRetry(record, doc, input)) throw error;
    if (record.status === "issued") return record;
    if (record.status !== "draft") throw error;
  }
  const customerFolderId = await ensureArchiveFolder(drive, root, doc.number, doc.issueDate, "ลูกค้า");
  const accountingFolderId = await ensureArchiveFolder(drive, root, doc.number, doc.issueDate, "บัญชี");
  async function upload(suffix, folderId, buffer) {
    const name = `${doc.number}-${suffix}.pdf`;
    const existing = await drive.files.list({
      q: `name = '${name}' and '${folderId}' in parents and trashed = false`,
      fields: "files(id,name)", pageSize: 10,
    });
    const found = existing.data.files?.find(file => file.name === name);
    if (found) return found.id;
    const response = await drive.files.create({
      requestBody: { name, parents: [folderId], description: `Billing document ${doc.number}` },
      media: { mimeType: "application/pdf", body: Readable.from(buffer) }, fields: "id",
    });
    return response.data.id;
  }
  const customerFileId = await upload("ลูกค้า", customerFolderId, doc.customerPdf);
  const accountingFileId = await upload("บัญชี", accountingFolderId, doc.accountingPdf);
  const [issued] = await tableRequest(config, `?id=eq.${encodeURIComponent(record.id)}`, "PATCH", {
    drive_folder_id: customerFolderId, customer_file_id: customerFileId, accounting_file_id: accountingFileId,
    status: "issued", issued_at: new Date().toISOString(), updated_at: new Date().toISOString(),
  });
  return issued;
}

async function voidBillingDocument(token, input, auth) {
  const config = billingConfig();
  if (!(await verifyAdmin(token, config))) throw Object.assign(new Error("ไม่มีสิทธิ์ยกเลิกบิล"), { status: 403 });
  const id = String(input.id || "").trim();
  const reason = String(input.reason || "").trim();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))
    throw Object.assign(new Error("ไม่พบเอกสารที่ต้องการยกเลิก"), { status: 400 });
  if (reason.length < 3 || reason.length > 500)
    throw Object.assign(new Error("กรุณาระบุเหตุผลการยกเลิก 3–500 ตัวอักษร"), { status: 400 });
  let [record] = await tableRequest(config, `?id=eq.${id}&select=id,document_number,document_type,status,void_reason,customer_file_id,accounting_file_id`);
  if (!record) throw Object.assign(new Error("ไม่พบเอกสารในทะเบียนกลาง"), { status: 404 });
  if (!['issued', 'void'].includes(record.status))
    throw Object.assign(new Error("เอกสารนี้ยังออกไม่สำเร็จ จึงยกเลิกด้วยวิธีนี้ไม่ได้"), { status: 409 });
  if (record.status === 'issued') {
    const now = new Date().toISOString();
    [record] = await tableRequest(config, `?id=eq.${id}&status=eq.issued`, "PATCH", {
      status: "void", void_reason: reason, voided_at: now, updated_at: now,
    });
    if (!record) throw Object.assign(new Error("สถานะเอกสารเปลี่ยนระหว่างยกเลิก กรุณารีเฟรช"), { status: 409 });
  }
  if (record.document_type === 'tax_invoice') return { document: record, filesRetained: true };
  const drive = google.drive({ version: "v3", auth });
  try {
    for (const fileId of new Set([record.customer_file_id, record.accounting_file_id].filter(Boolean))) {
      await drive.files.update({ fileId, requestBody: { trashed: true }, fields: "id,trashed" });
    }
  } catch {
    throw Object.assign(new Error("ยกเลิกในทะเบียนแล้ว แต่ย้ายไฟล์ไปถังขยะ Drive ไม่ครบ กรุณากดจัดการไฟล์อีกครั้ง"), { status: 502 });
  }
  return { document: record, filesTrashed: true };
}

module.exports = { billingConfig, verifyAdmin, validateDocument, listBillingDocuments, issueBillingDocument, voidBillingDocument, matchesBillingRetry, monthlyAccountingPdf };
