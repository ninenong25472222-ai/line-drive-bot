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

function validateDocument(input, reservation = false) {
  const number = String(input.number || "").trim();
  const issueDate = String(input.date || "").trim();
  try { archivePath(number, issueDate, "ลูกค้า"); }
  catch { throw Object.assign(new Error("เลขที่หรือวันที่เอกสารไม่ถูกต้อง"), { status: 400 }); }
  const type = { "ใบแจ้งหนี้": "invoice", "ใบเสนอราคา": "quote", "ใบเสร็จรับเงิน": "receipt", "ใบเสร็จรับเงิน / ใบกำกับภาษี": "tax_invoice" }[input.type];
  if (!type) throw Object.assign(new Error("ประเภทเอกสารไม่ถูกต้อง"), { status: 400 });
  if (type === "tax_invoice" && (!input.vatRegisteredConfirmed || !/^\d{13}$/.test(String(input.snapshot?.profile?.tax || "").replace(/\D/g, ""))))
    throw Object.assign(new Error("ต้องยืนยันสถานะ VAT และเลขผู้เสียภาษีก่อนออกใบกำกับภาษี"), { status: 400 });
  if (type === "tax_invoice" && (!input.snapshot?.vat || !String(input.snapshot?.profile?.address || "").trim() ||
      !String(input.snapshot?.clientAddress || "").trim() || !/^\d{13}$/.test(String(input.snapshot?.clientTax || "").replace(/\D/g, ""))))
    throw Object.assign(new Error("ใบกำกับภาษีต้องมี VAT ที่อยู่ผู้ขาย ที่อยู่และเลขผู้เสียภาษีของลูกค้า"), { status: 400 });
  const customerName = String(input.snapshot?.clientName || "").trim();
  if (!customerName || customerName.length > 500) throw Object.assign(new Error("กรุณากรอกชื่อลูกค้า"), { status: 400 });
  const subtotal = Number(input.subtotal), vat = Number(input.vatAmount), total = Number(input.total);
  if (type === 'receipt' && (input.snapshot.paymentConfirmed !== true || total <= 0 ||
      input.snapshot.date !== issueDate || input.snapshot.type !== input.type || input.snapshot.profile?.signature))
    throw Object.assign(new Error('กรุณายืนยันการรับเงินจริงและตรวจยอดใบเสร็จ'), { status: 400 });
  if (![subtotal, vat, total].every(n => Number.isFinite(n) && n >= 0 && n <= 100_000_000))
    throw Object.assign(new Error("ยอดเงินไม่ถูกต้อง"), { status: 400 });
  const customerPdf = reservation ? null : decodePdf(input.customerPdf);
  const accountingPdf = reservation ? null : decodePdf(input.accountingPdf);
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
  return tableRequest(config, "?select=id,document_number,document_type,issue_date,booking_id,customer_name,subtotal,vat_amount,total_amount,status,void_reason,voided_at,customer_file_id,accounting_file_id,snapshot,updated_at&order=issue_date.desc,created_at.desc&limit=500");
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

function conflict(message) {
  return Object.assign(new Error(message), {status:409});
}

async function reserveNumber(input, request) {
  const doc = validateDocument({...input, number:'PENDING'}, true);
  const prefix = {invoice:'INV', quote:'QT', receipt:'RC', tax_invoice:'TAX'}[doc.type] + '-' + doc.issueDate.slice(0,7).replace('-','') + '-';
  const id = input.requestId;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id) ||
      input.snapshot.date !== doc.issueDate || input.snapshot.type !== input.type)
    throw Object.assign(new Error('ข้อมูลคำขอไม่ถูกต้อง'), {status:400});
  if (input.snapshot.replaces) {
    const original = input.snapshot.replaces;
    if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(original)) throw conflict('เลขอ้างอิงไม่ถูกต้อง');
    const [source] = await request('?id=eq.' + original + '&select=status,document_type,document_number');
    if (source?.status !== 'void' || source.document_type !== doc.type || source.document_number.startsWith('TEST-'))
      throw conflict('กรุณาตรวจประเภทและยกเลิกใบเดิมก่อนออกใบแทน');
  }
  const snapshotFor = number => ({...input.snapshot, number, fileName:input.snapshot.fileName || number});
  // The unique document_number and primary key arbitrate races across instances.
  // Never filter by status: a void or unfinished record still owns its number.
  for (let attempt = 0; attempt < 20; attempt++) {
    const [prior] = await request('?id=eq.' + id + '&select=*');
    if (prior) {
      if (!['draft','issued'].includes(prior.status) || !prior.document_number.startsWith(prefix) ||
          !matchesBillingRetry(prior, doc, {...input,snapshot:snapshotFor(prior.document_number)}))
        throw conflict('ข้อมูลไม่ตรงกับเลขที่จองไว้ กรุณาตรวจประวัติ');
      return prior;
    }
    const pattern = encodeURIComponent('^' + prefix + '[0-9]{4}$');
    const [last] = await request('?select=document_number&document_number=match.' + pattern + '&order=document_number.desc&limit=1');
    const sequence = last ? Number(last.document_number.slice(-4)) + 1 : 1;
    if (!Number.isInteger(sequence) || sequence > 9999) throw conflict('เลขเอกสารของเดือนนี้เต็มแล้ว');
    const number = prefix + String(sequence).padStart(4,'0');
    try {
      const [created] = await request('', 'POST', {
        id, document_number:number, document_type:doc.type, issue_date:doc.issueDate,
        booking_id:input.bookingId ? String(input.bookingId).slice(0,100) : null,
        customer_name:doc.customerName, customer_tax_id:String(input.snapshot.clientTax || '').slice(0,50),
        subtotal:doc.subtotal, vat_amount:doc.vat, total_amount:doc.total,
        snapshot:snapshotFor(number), status:'draft'
      });
      return created;
    } catch (error) { if (error.status !== 409) throw error; }
  }
  throw conflict('มีการออกบิลพร้อมกันหลายรายการ กรุณาลองอีกครั้ง');
}

async function issueBillingDocument(token, input, auth) {
  const config = billingConfig();
  if (!(await verifyAdmin(token, config))) throw Object.assign(new Error("ไม่มีสิทธิ์ออกบิล"), { status: 403 });
  if (input.action === 'reserve') return reserveNumber(input, (...args) => tableRequest(config, ...args));
  if (input.action === 'reviseUnsent') {
    const doc = validateDocument(input);
    return reviseUnsent(input, doc, (...args) => tableRequest(config, ...args), google.drive({ version: "v3", auth }));
  }
  if (input.action) throw conflict('ไม่รู้จักคำสั่งบิล');
  if (!/^[0-9a-f-]{36}$/.test(input.requestId || '')) throw conflict('กรุณารีเฟรชหน้าเว็บเพื่อใช้ระบบเลขอัตโนมัติ');
  const doc = validateDocument(input);
  const root = String(process.env.GOOGLE_BILLING_PARENT_FOLDER_ID || "root").trim();
  const drive = google.drive({ version: "v3", auth });
  const [record] = await tableRequest(config, '?id=eq.' + input.requestId + '&select=*');
  if (!record || record.document_number !== doc.number || !matchesBillingRetry(record, doc, input))
    throw conflict('เลขหรือข้อมูลไม่ตรงกับบิลที่จองไว้');
  if (record.status === 'issued') return record;
  if (record.status !== 'draft') throw conflict('เลขนี้ถูกยกเลิกแล้ว');
  // The old test PDFs can still have the same printed number. Only reuse files
  // from the same reservation, never from a previous register.
  const folderKey = doc.type === 'tax_invoice' ? doc.number + '-' + record.id : doc.number;
  const customerFolderId = await ensureArchiveFolder(drive, root, folderKey, doc.issueDate, "ลูกค้า");
  const accountingFolderId = await ensureArchiveFolder(drive, root, folderKey, doc.issueDate, "บัญชี");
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
  const [issued] = await tableRequest(config, `?id=eq.${encodeURIComponent(record.id)}&status=eq.draft`, "PATCH", {
    drive_folder_id: customerFolderId, customer_file_id: customerFileId, accounting_file_id: accountingFileId,
    status: "issued", issued_at: new Date().toISOString(), updated_at: new Date().toISOString(),
  });
  if (!issued) throw conflict('สถานะบิลเปลี่ยนแล้ว กรุณาตรวจประวัติ');
  return issued;
}

async function reviseUnsent(input, doc, request, drive) {
  const s = input.snapshot;
  if (input.confirmUnsent !== true || !/^[a-f0-9-]{36}$/i.test(input.id || '') ||
      !input.version || s.number !== doc.number || s.date !== doc.issueDate || s.type !== input.type ||
      s.profile?.signature || !Array.isArray(s.items) || !s.items.length)
    throw conflict('ตรวจข้อมูลและยืนยันว่ายังไม่ได้ส่งเอกสารก่อนแก้เลขเดิม');
  const [row] = await request('?id=eq.' + input.id + '&select=*');
  if (!row || row.status !== 'issued' || row.updated_at !== input.version ||
      row.document_number !== doc.number || row.issue_date !== doc.issueDate || row.document_type !== doc.type ||
      !/^(TAX|INV|QT|RC)-\d{6}-\d{4,}$/.test(doc.number) ||
      !row.customer_file_id || !row.accounting_file_id || !row.snapshot ||
      row.snapshot.sentAt || row.snapshot.accountingSentAt || row.snapshot.postedAt)
    throw conflict('เอกสารเปลี่ยนไปหรือแก้เลขเดิมไม่ได้ กรุณาเปิดประวัติใหม่');
  const base = s.items.reduce((sum, item) => {
    const qty = Number(item.qty), price = Number(item.price);
    if (!(qty >= 0 && price >= 0)) throw conflict('ตรวจจำนวนและราคา');
    return sum + qty * price;
  }, 0);
  const vat = s.vat ? base * 0.07 : 0, net = base + vat - (s.wht ? base * 0.05 : 0);
  if (![base, vat, net].every((v,i) => Math.abs(v - [doc.subtotal,doc.vat,doc.total][i]) <= 0.005001) ||
      Number(String(s.total).replace(/,/g,'')) !== doc.total) throw conflict('ยอดเงินไม่ตรงกับรายการ');
  if (doc.type === 'tax_invoice' && (await request('?document_type=eq.receipt&status=neq.void&snapshot->>reference=eq.' + doc.number + '&select=id&limit=1')).length)
    throw conflict('มีใบเสร็จอ้างอิงแล้ว กรุณาตรวจประวัติ');
  // Stage a separate pair. Only switch both live links in one conditional database write.
  const revision = require('node:crypto').randomUUID();
  const now = new Date().toISOString();
  const snapshot = { ...s, revisions: [...(row.snapshot.revisions || []), {
    at:now, confirmedUnsent:true, customer:row.customer_file_id, accounting:row.accounting_file_id, total:row.total_amount
  }] };
  delete snapshot.replaces;
  if (row.snapshot.replaces) snapshot.replaces = row.snapshot.replaces;
  if (doc.type === 'receipt' && (s.reference || '') !== (row.snapshot.reference || ''))
    throw conflict('ไม่สามารถเปลี่ยนเลขอ้างอิงใบเสร็จในโหมดนี้ได้');
  const created = [];
  let committing = false;
  try {
    for (const [role, oldId, bytes] of [['ลูกค้า',row.customer_file_id,doc.customerPdf],['บัญชี',row.accounting_file_id,doc.accountingPdf]]) {
      const {data:old} = await drive.files.get({fileId:oldId,fields:'parents,trashed,mimeType'});
      if (old.trashed || old.mimeType !== 'application/pdf' || old.parents?.length !== 1) throw conflict('ไม่พบโฟลเดอร์บิลเดิมใน Drive');
      const {data:file} = await drive.files.create({
        requestBody:{name:doc.number+'-'+role+'-'+revision+'.pdf',parents:old.parents},
        media:{mimeType:'application/pdf',body:Readable.from(bytes)},fields:'id,md5Checksum'
      });
      if (file.id) created.push(file.id);
      if (!file.id || file.md5Checksum !== require('node:crypto').createHash('md5').update(bytes).digest('hex'))
        throw conflict('ตรวจสอบ PDF ใน Drive ไม่สำเร็จ');
    }
    committing = true;
    const [updated] = await request('?id=eq.'+row.id+'&status=eq.issued&updated_at=eq.'+encodeURIComponent(row.updated_at), 'PATCH', {
      snapshot, customer_name:doc.customerName, subtotal:doc.subtotal, vat_amount:doc.vat, total_amount:doc.total,
      customer_file_id:created[0], accounting_file_id:created[1], updated_at:now
    });
    if (updated) return updated;
    committing = false;
    throw conflict('มีการแก้ไขจากหน้าต่างอื่น กรุณาเปิดประวัติใหม่');
  } catch (err) {
    // A network timeout during PATCH has an unknown outcome. Never trash potentially live PDFs.
    if (!committing) await Promise.allSettled(created.map(fileId => drive.files.update({fileId, requestBody:{trashed:true}})));
    throw err;
  }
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

module.exports = { billingConfig, verifyAdmin, validateDocument, listBillingDocuments, issueBillingDocument, voidBillingDocument, matchesBillingRetry, monthlyAccountingPdf, reserveNumber, reviseUnsent };
