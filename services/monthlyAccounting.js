"use strict";
const { PDFDocument } = require("pdf-lib");

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

async function mergeMonth(month, read, download) {
  if (typeof month !== "string" || !/^[12]\d{3}-(0[1-9]|1[0-2])$/.test(month))
    fail(400, "กรุณาเลือกเดือนที่ออกบิล");
  const [year, m] = month.split("-").map(Number);
  const end = new Date(Date.UTC(year, m, 1)).toISOString().slice(0, 10);
  const query = "?select=id,issue_date,document_number,accounting_file_id&status=eq.issued&document_type=eq.tax_invoice" +
    "&issue_date=gte." + month + "-01&issue_date=lt." + end + "&order=issue_date.asc,document_number.asc,id.asc&limit=200";
  async function manifest() {
    const docs = [];
    for (;;) {
      const page = await read(query + "&offset=" + docs.length);
      if (!Array.isArray(page)) fail(502, "อ่านทะเบียนไม่สำเร็จ");
      if (!page.length) return docs;
      docs.push(...page);
      if (page.length < 200) return docs;
    }
  }
  const docs = await manifest();
  if (!docs.length) fail(404, "เดือนนี้ไม่มีใบกำกับภาษีที่ออกแล้ว");
  const ids = new Set();
  for (const doc of docs) {
    if (!doc.accounting_file_id || ids.has(doc.accounting_file_id))
      fail(409, "ไฟล์บัญชีหายหรือซ้ำ ตรวจสอบเลขที่ " + doc.document_number);
    ids.add(doc.accounting_file_id);
  }
  const merged = await PDFDocument.create();
  let bytes = 0;
  for (let i = 0; i < docs.length; i += 4) {
    const batch = docs.slice(i, i + 4);
    const inputs = await Promise.all(batch.map(async doc => {
      try {
        const data = await download(doc.accounting_file_id);
        bytes += data.byteLength;
        return data;
      } catch { fail(502, "ดาวน์โหลดสำเนาบัญชีไม่ได้ เลขที่ " + doc.document_number); }
    }));
    if (bytes > 96 * 1024 * 1024) fail(413, "ไฟล์รวมเกินขนาดที่รองรับ 96 MB ยังไม่ได้ส่งออก");
    for (const [j, data] of inputs.entries()) {
      try {
        const src = await PDFDocument.load(data);
        if (!src.getPageCount()) throw new Error();
        for (const page of await merged.copyPages(src, src.getPageIndices())) merged.addPage(page);
      } catch { fail(502, "อ่าน PDF ไม่ได้ เลขที่ " + batch[j].document_number); }
    }
  }
  const result = Buffer.from(await merged.save());
  if (!require("node:util").isDeepStrictEqual(docs, await manifest()))
    fail(409, "ทะเบียนเปลี่ยนระหว่างรวมไฟล์ กรุณาดาวน์โหลดใหม่");
  return { result, count: docs.length };
}

module.exports = { mergeMonth };
