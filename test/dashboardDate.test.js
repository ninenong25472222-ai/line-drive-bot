const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");
const assert = require("node:assert/strict");

function dashboardDateParser() {
  const source = fs.readFileSync(path.join(__dirname, "..", "web", "dashboard.source.html"), "utf8");
  const start = source.indexOf("var pad =");
  const end = source.indexOf("function ptime");
  return vm.runInNewContext(`${source.slice(start, end)}; pdate;`);
}

function dashboardTimeParser() {
  const source = fs.readFileSync(path.join(__dirname, "..", "web", "dashboard.source.html"), "utf8");
  const start = source.indexOf("var pad =");
  const end = source.indexOf("function prep");
  return vm.runInNewContext(`${source.slice(start, end)}; ptime;`);
}

function dashboardBookingPreparer() {
  const source = fs.readFileSync(path.join(__dirname, "..", "web", "dashboard.source.html"), "utf8");
  const start = source.indexOf("function prep(r)");
  const end = source.indexOf("/* ====== ตัวกรอง", start);
  return vm.runInNewContext(`${source.slice(start, end)}; prep;`, { pdate: dashboardDateParser(), ptime: dashboardTimeParser() });
}

test("Dashboard recognizes Thai dates from Trip booking files", () => {
  const pdate = dashboardDateParser();
  assert.equal(pdate("23 ต.ค. 2026"), "2026-10-23");
  assert.equal(pdate("6 ส . ค . 2026"), "2026-08-06");
  assert.equal(pdate("23/10/2569"), "2026-10-23");
  assert.equal(pdate("๒๓/๑๐/๒๕๖๙"), "2026-10-23");
});

test("Dashboard displays AM/PM times in 24-hour format and flags invalid times", () => {
  const ptime = dashboardTimeParser();
  assert.equal(ptime("8:30:00 PM"), "20:30");
  assert.equal(ptime("12:05 AM"), "00:05");
  assert.equal(ptime("12:05 PM"), "12:05");
  assert.equal(ptime("๒๐:๓๐ น."), "20:30");
  assert.equal(ptime("25:30"), "");
  assert.equal(ptime("8:30 PM extra"), "");
});

test("Dashboard canonicalizes old schedule values and flags a reversed pickup/return order", () => {
  const prep = dashboardBookingPreparer();
  const valid = prep({ pickup_date: "22/10/2569", pickup_time: "8:30 PM", return_date: "23/10/2569", return_time: "9:00 PM" });
  assert.equal(valid.pickup_date, "2026-10-22");
  assert.equal(valid.pickup_time, "20:30");
  assert.equal(valid._bad, false);

  const reversed = prep({ pickup_date: "22/10/2569", pickup_time: "8:30 PM", return_date: "22/10/2569", return_time: "8:00 PM" });
  assert.equal(reversed.pickup_date, "");
  assert.equal(reversed.return_date, "");
  assert.equal(reversed._bad, true);
});

test("Dashboard never presents a company name as a customer's name", () => {
  const prep = dashboardBookingPreparer();
  const row = prep({ company: "ChicCar", customer_name: "" });
  assert.equal(row._nameMissing, true);
  const source = fs.readFileSync(path.join(__dirname, "..", "web", "dashboard.source.html"), "utf8");
  assert.match(source, /r\.customer_name \|\| 'ไม่ระบุชื่อลูกค้า'/);
  assert.doesNotMatch(source, /r\.customer_name \|\| r\.company/);
  assert.match(source, /row\._bad \|\| row\._nameMissing/);
});

test("Dashboard uses the protected server PDF reader instead of a duplicate browser OCR parser", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "web", "dashboard.source.html"), "utf8");
  assert.match(source, /async function readBookingDetails\(row\)/);
  assert.match(source, /\/api\/bookings\/'.*\/reread/);
  assert.doesNotMatch(source, /readDetailsFromText|pdfOcrText|createWorker\(\['eng', 'tha'\]/);
});

test("Dashboard offers a single re-read action only for incomplete booking files", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "web", "dashboard.source.html"), "utf8");
  assert.match(source, /id="reparseAll"/);
  assert.match(source, /id="reparseModal"/);
  assert.match(source, /id="reparseList"/);
  assert.match(source, /กำลังอ่านไฟล์/);
  assert.doesNotMatch(source, /id="reparseToken"/);
  assert.match(source, /!row\._oth && \(row\._bad \|\| row\._nameMissing\) && row\.id && safeUrl\(row\.drive_url\)/);
  assert.match(source, /o\._bad = !o\._p \|\| !o\._pt \|\| !o\._r \|\| !o\._rt/);
  assert.match(source, /ข้อมูลวัน\/เวลาไม่ครบ/);
  assert.match(source, /อ่านไฟล์ที่ข้อมูลไม่ครบทั้งหมด/);
  assert.match(source, /if \(!row\._pt\) missing\.push\('เวลาส่งรถ'\)/);
  assert.match(source, /if \(!row\._rt\) missing\.push\('เวลาคืนรถ'\)/);
  assert.doesNotMatch(source, /data-reparse=/);
});

test("Dashboard keeps duplicate Drive-file copies out of the normal work list", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "web", "dashboard.source.html"), "utf8");
  assert.match(source, /id="hideDup" type="checkbox" checked/);
  assert.match(source, /ซ่อนสำเนาไฟล์ซ้ำ/);
  assert.match(source, /สำเนาไฟล์ซ้ำ/);
  assert.match(source, /function base\(includeHiddenDuplicates\)/);
  assert.match(source, /\$\('hideDup'\)\.onchange/);
  assert.match(source, /id="lifecycle"[^>]*><option value="active">ใช้งานอยู่<\/option>/);
});

test("booking status buttons are prominent on cards and legacy cancellations are not shown as awaiting delivery", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "web", "dashboard.source.html"), "utf8");
  assert.match(source, /\.quickOps button\{[^}]*min-height:52px/);
  assert.match(source, /\.quickOps button\{flex:1;min-width:0;min-height:48px/);
  assert.match(source, /<\/button><div class="quickOps">' \+ operationalActions/);
  assert.match(source, /o\._rentalStatus = r\.status === 'ยกเลิก' \? 'cancelled'/);
  assert.match(source, /data-op-action="mark_delivered"/);
  assert.match(source, /data-op-action="cancel_booking"/);
  assert.match(source, /data-op-action="mark_returned"/);
  assert.match(source, /b\.closest\('\.card'\)\.classList\.toggle\('open'\)/);
});

test("Dashboard gates customer data behind the administrator PIN for this tab session", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "web", "dashboard.source.html"), "utf8");
  const endpoint = fs.readFileSync(path.join(__dirname, "..", "functions", "api", "bookings.js"), "utf8");
  const admin = fs.readFileSync(path.join(__dirname, "..", "supabase", "functions", "rental-admin", "index.ts"), "utf8");
  assert.match(source, /id="dataUnlockModal"/);
  assert.match(source, /sessionStorage\.setItem\('rd_edit_token', code\)/);
  assert.match(source, /'X-Booking-Edit-Token': editToken\(\)/);
  assert.match(source, /if \(!editToken\(\)\) \{ showDataUnlock\(\); return; \}/);
  assert.match(endpoint, /if \(!token\) return json\(\{ error: "กรอกรหัสผู้ดูแลเพื่อดูข้อมูล" \}, 403\)/);
  assert.match(endpoint, /functions\/v1\/rental-admin\/bookings/);
  assert.match(admin, /if \(req\.method === "GET" && path\.endsWith\("\/bookings"\)\) return await listBookings/);
  assert.match(admin, /if \(!await authorized\(req\)\) return response\(\{ error: "รหัสผู้ดูแลไม่ถูกต้อง" \}, 403\)/);
});

test("Dashboard improves Thai readability, mobile calendar density, quick filters, and action hierarchy", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "web", "dashboard.source.html"), "utf8");
  assert.match(source, /--mut:#536579/);
  assert.match(source, /\.tag,\.badge\{font-size:13px/);
  assert.match(source, /\.stats span\{font-size:14px/);
  assert.match(source, /\.cd small\{font-size:12px/);
  assert.match(source, /\.cd \.calDots\{display:flex/);
  assert.match(source, /\.btn\.primary\{background:var\(--brand\)/);
  assert.match(source, /id="rf"[^>]*aria-label="รีเฟรชข้อมูล"/);
  assert.match(source, /<details class="filterMore">/);
  assert.match(source, /class="wide dangerActions"/);
  assert.doesNotMatch(source, /🚗|📍/);
  assert.match(source, /data-quick-filter="incomplete"/);
  assert.match(source, /data-quick-filter="duplicates"/);
  assert.match(source, /\.mainColumns\{display:grid;grid-template-columns:minmax\(0,1fr\) 360px/);
});

test("Dashboard calendar summarizes booked cars and draws a continuous rental timeline", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "web", "dashboard.source.html"), "utf8");
  const start = source.indexOf("function renderCal() {");
  const end = source.indexOf("function refreshAll()", start);
  const makeElement = () => ({ innerHTML: "", hidden: false, classList: { toggle() {} }, setAttribute() {} });
  const elements = Object.fromEntries(["calTitle", "calgrid", "calTimeline", "calDayDetails", "calMonthBtn", "calTimelineBtn", "timelineTools", "timelineCarFilter", "timelineAvailability", "mainColumns"].map((id) => [id, makeElement()]));
  const context = {
    Date,
    Array,
    Set,
    window: { innerWidth: 1200 },
    calendarFleet: [
      { id: "car-1", car_ref: "YARIS", model: "Toyota Yaris", license_plate: "กข 1234", status: "ว่าง", active: true },
      { id: "car-2", car_ref: "XPANDER", model: "Mitsubishi Xpander", license_plate: "กง 5678", status: "ว่าง", active: true },
      { id: "car-3", car_ref: "CITY", model: "Honda City", license_plate: "กจ 9999", status: "ว่าง", active: false },
    ],
    view: { cal: { y: 2026, m: 9 }, day: "", calMode: "month", calCar: "", calSelectedId: "" },
    todayISO: () => "2026-10-08",
    pad: (value) => String(value).padStart(2, "0"),
    addDays: (iso, amount) => { const date = new Date(`${iso}T00:00:00Z`); date.setUTCDate(date.getUTCDate() + amount); return date.toISOString().slice(0, 10); },
    thaiDate: (iso) => iso,
    $(id) { return elements[id]; },
    base: () => [
      { _p: "2026-10-05", _r: "2026-10-12", car: "Toyota Yaris", customer_name: "ลูกค้า A", _pt: "08:00", _rt: "08:00" },
      { _p: "2026-10-08", _r: "2026-10-10", car: "รถเก่าที่ยังไม่ลงทะเบียน", customer_name: "ลูกค้า B" },
      { car: "รถที่ไม่มีวันที่", customer_name: "ลูกค้า C" },
    ],
    esc: (value) => String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]),
  };
  vm.runInNewContext(`${source.slice(start, end)}; renderCal();`, context);
  assert.match(elements.calgrid.innerHTML, /1 คัน/);
  assert.match(elements.calgrid.innerHTML, /data-d="2026-10-05"/);
  assert.match(elements.calTimeline.innerHTML, /class="timelineScroller"/);
  assert.match(elements.calTimeline.innerHTML, /Toyota Yaris/);
  assert.match(elements.calTimeline.innerHTML, /Mitsubishi Xpander/);
  assert.match(elements.calTimeline.innerHTML, /Honda City/);
  assert.match(elements.calTimeline.innerHTML, /--lanes:1/);
  assert.match(elements.calTimeline.innerHTML, /grid-column:5\/13/);
  assert.match(elements.calTimeline.innerHTML, /ส่ง 5 → คืน 12/);
  assert.match(elements.timelineAvailability.innerHTML, /ว่าง 1 คัน · มีคิว 1 คัน/);
  assert.match(elements.timelineAvailability.innerHTML, /ซ่อม\/งดใช้งาน 1 คัน/);
  assert.match(elements.timelineAvailability.innerHTML, /จับคู่ทะเบียนรถไม่ได้ 1 รายการ/);
  assert.match(elements.timelineAvailability.innerHTML, /ข้อมูลวันที่ไม่ครบ 1 รายการ/);
  assert.match(source, /ภาพรวมเดือน/);
  assert.match(source, /คิวรถแต่ละคัน/);
  assert.match(source, /timelineCarFilter/);
  assert.match(source, /loadCalendarFleet/);
});

test("Dashboard provides invoice PDF export with an editable short LINE OA filename", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "web", "dashboard.source.html"), "utf8");
  const pdfLibrary = fs.statSync(path.join(__dirname, "..", "web", "assets", "rental-document-engine.js"));
  assert.match(source, /id="billingBtn"[^>]*>ออกบิล \/ ภาษี/);
  assert.match(source, /id="billFileName"/);
  assert.match(source, /ชื่อไฟล์ย่อสำหรับ LINE OA/);
  assert.match(source, /function billDownloadPdf/);
  assert.match(source, /data-bill=/);
  assert.match(source, /id="billSettingsPanel"/);
  assert.match(source, /id="billLogoInput"[^>]*type="file"/);
  assert.match(source, /id="billSignatureInput"[^>]*type="file"/);
  assert.match(source, /function billReset\(\) \{\s*billClearInk\(\)/);
  assert.match(source, /class="line billSignatureLine"/);
  assert.match(source, /billSetImage\('billSignature', null, ''\)/);
  assert.doesNotMatch(source, /signature: billProfile\.signature/);
  assert.match(source, /class="billDel"[^>]*>ลบรายการ<\/button>/);
  assert.ok(pdfLibrary.size > 500_000, "the PDF library is self-hosted so export does not depend on a third-party CDN");
  assert.match(source, /script\.src = '\/assets\/rental-document-engine\.js'/);
  assert.match(source, /var makePdf = await loadHtml2Pdf\(\)/);
  assert.match(source, /function billPdfFactory\(\)/);
  assert.match(source, /typeof candidate\.default === 'function'/);
  assert.match(source, /function billFitPaperToA4/);
  assert.match(source, /height = '296mm'/);
  assert.match(source, /format: 'a4', orientation: 'portrait'/);
  assert.match(source, /pages !== 1/);
  assert.match(source, /@page\{size:A4 portrait;margin:0\}/);
});

test("Dashboard exposes direct delete, trash and restore actions without browser prompt dialogs", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "web", "dashboard.source.html"), "utf8");
  assert.match(source, /closest\('\[data-trash\]'\)/);
  assert.match(source, /data-restore=/);
  assert.match(source, /data-delete=/);
  assert.match(source, /id="editTrash"/);
  assert.match(source, /id="lifecycleModal"/);
  assert.match(source, /ลบรายการจอง/);
  assert.match(source, /ย้ายเข้าถังขยะ/);
  assert.match(source, /runLifecycleAction/);
  assert.match(source, /data-delete-now=/);
  assert.doesNotMatch(source, /window\.(?:confirm|prompt)\(/);
  assert.match(source, /showLifecycleToast/);
});

test("booking rates are entered per reservation and can be adjusted from the booking editor", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "web", "dashboard.source.html"), "utf8");
  const workspace = fs.readFileSync(path.join(__dirname, "..", "web", "booking-workspace.js"), "utf8");
  const admin = fs.readFileSync(path.join(__dirname, "..", "supabase", "functions", "rental-admin", "index.ts"), "utf8");
  assert.match(workspace, /กำหนดราคาแยกตามใบจอง/);
  assert.doesNotMatch(workspace, /form\.elements\.daily_rate\.value\s*=\s*car\.default_daily_rate/);
  assert.match(source, /name="daily_rate" type="number"/);
  assert.match(source, /name="delivery_fee" type="number"/);
  assert.match(source, /name="booking_deposit" type="number"/);
  assert.match(source, /editMoneyPreview/);
  assert.match(source, /dataset\.moneyChanges/);
  assert.match(admin, /const intervalChanged = scheduleChanged && scheduleFields\.some/);
  assert.match(admin, /&duplicate_of=is\.null/);
  const inlineScripts = Array.from(source.matchAll(/<script\s*>([\s\S]*?)<\/script>/gi));
  assert.ok(inlineScripts.length > 0);
  inlineScripts.forEach((script) => assert.doesNotThrow(() => new Function(script[1])));
  assert.doesNotThrow(() => new Function(workspace));
});

test("Dashboard exposes a monthly booking summary with archive breakdown and CSV export", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "web", "dashboard.source.html"), "utf8");
  const summary = fs.readFileSync(path.join(__dirname, "..", "web", "assets", "monthly-summary.js"), "utf8");
  assert.match(source, /id="summaryBtn"[^>]*>สรุปยอดรายเดือน/);
  assert.match(source, /id="monthlySummaryModal"/);
  assert.match(source, /id="summaryMonth" type="month"/);
  assert.match(source, /id="summaryExport"[^>]*>ดาวน์โหลด CSV/);
  assert.match(source, /function renderMonthlySummary/);
  assert.match(source, /ค่าบริการรายการใช้งาน/);
  assert.match(source, /ยอดคาดว่าจะชำระวันรับรถ/);
  assert.match(source, /function monthlySummaryCsv/);
  assert.match(summary, /row\.duplicate_of \|\| row\._duplicate/);
  assert.match(summary, /cancelledService/);
  assert.match(summary, /archivedService/);
  const inlineScripts = Array.from(source.matchAll(/<script\s*>([\s\S]*?)<\/script>/gi));
  inlineScripts.forEach((script) => assert.doesNotThrow(() => new Function(script[1])));
  assert.doesNotThrow(() => new Function(summary));
});

test("administrator API allows direct deletion of active bookings while retaining their stored summaries", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "supabase", "functions", "rental-admin", "index.ts"), "utf8");
  assert.match(source, /"delete_now"/);
  assert.doesNotMatch(source, /ลบถาวรได้เฉพาะรายการที่ยกเลิกหรือผิดพลาด/);
  assert.match(source, /"active", "restored", "pending_move", "move_failed"/);
  assert.match(source, /hasFile && !isDuplicate \? "pending_permanent_delete" : "deleted"/);
  assert.match(source, /deletion_status=eq\.\$\{encodeURIComponent\(expectedStatus\)\}/);
});

test("Dashboard clearly opens the real Google Drive attachment through its own file route", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "web", "dashboard.source.html"), "utf8");
  assert.match(source, /data-booking-file=/);
  assert.match(source, /ดูไฟล์จริง \(Google Drive\)/);
  assert.match(source, /ดาวน์โหลดไฟล์จริง/);
  assert.match(source, /\/content/);
  assert.match(source, /URL\.createObjectURL\(blob\)/);
  assert.match(source, /async function openBookingFile/);
  assert.match(source, /'X-Booking-Edit-Token': editToken\(\)/);
  assert.match(source, /openBookingFile\(file\.dataset\.bookingFile/);
  assert.match(source, /id="dataUnlockModal"/);
});

test("Dashboard loads the car workspace and AppSheet-style booking form", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "web", "dashboard.source.html"), "utf8");
  const workspace = fs.readFileSync(path.join(__dirname, "..", "web", "booking-workspace.js"), "utf8");
  assert.match(source, /id="bookingBtn"[^>]*>ออกใบจอง/);
  assert.match(source, /id="carsBtn"[^>]*>ข้อมูลรถ/);
  assert.match(source, /id="settingsBtn"[^>]*>ตั้งค่าข้อมูล/);
  assert.match(source, /booking-workspace\.js/);
  assert.match(workspace, /ข้อมูลลูกค้า/);
  assert.match(workspace, /สรุปยอดเงิน/);
  assert.match(workspace, /ข้อมูลการเดินทาง/);
  assert.match(workspace, /pickup_time/);
  assert.match(workspace, /return_time/);
  assert.match(workspace, /bookingConflict/);
  assert.match(workspace, /id="bookingChannel"/);
  assert.match(workspace, /id="bookingPickupLocation"/);
  assert.match(workspace, /id="bookingReturnLocation"/);
  assert.match(workspace, /id="settingsModal"/);
  assert.match(workspace, /ตั้งค่าข้อมูล/);
  assert.match(workspace, /สนามบินสุราษฎร์ธานี/);
  assert.match(workspace, /ระยะเวลาเช่า/);
  assert.match(workspace, /totals\.days \+ ' วัน ' \+ totals\.hours \+ ' ชั่วโมง ' \+ totals\.minutes \+ ' นาที'/);
  assert.doesNotMatch(workspace.slice(workspace.indexOf("duration: 'ระยะเวลาเช่า'"), workspace.indexOf("function documentBookingData")), /คิดค่าเช่า/);
  assert.match(workspace, /booking-options/);
  assert.match(workspace, /carImageFile/);
  assert.match(workspace, /image_data/);
});

test("Dashboard previews complete booking confirmations without loading a third-party script", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "web", "dashboard.source.html"), "utf8");
  const workspace = fs.readFileSync(path.join(__dirname, "..", "web", "booking-workspace.js"), "utf8");
  assert.doesNotMatch(source, /https:\/\/(?:cdnjs|cdn\.jsdelivr)\.com/);
  assert.match(source, /data-booking-pdf=/);
  assert.match(source, /ดูร่างจากข้อมูลระบบ EN/);
  assert.match(workspace, /CAR RENTAL BOOKING/);
  assert.match(workspace, /ภาษาใบจอง/);
  assert.match(workspace, /function previewBookingPdf/);
  assert.match(workspace, /function canvasPdfBlob/);
  assert.match(workspace, /missingDocumentFields/);
  assert.match(workspace, /bookingPreviewModal/);
  assert.match(workspace, /function documentBookingData/);
  assert.match(workspace, /function bookingTemplateCanvas/);
  assert.match(workspace, /รายละเอียดการชำระเงิน/);
  assert.match(workspace, /คำขอพิเศษ/);
  assert.match(workspace, /jiraporn-car-rent-logo\.png/);
  assert.match(workspace, /นโยบายการขับขี่และพื้นที่การใช้รถ/);
  assert.match(workspace, /50,000 บาท/);
  assert.match(workspace, /data-booking-pdf/);
});
test("Month filter keeps only the matching pickup or return across years", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "web", "dashboard.source.html"), "utf8");
  const controls = {period: {value: "upcoming"}, bookingMonth: {value: "2026-12"}, mode: {value: "both"}};
  const {events, inPeriod} = vm.runInNewContext(
    source.slice(source.indexOf("function events(list)"), source.indexOf("function inWin(")) + "; ({events,inPeriod})",
    {view: {day: ""}, $: id => controls[id]}
  );
  const rows = [{_p:"2026-12-31", _r:"2027-01-02"}, {_p:"2025-12-31"}, {}];
  const dates = () => Array.from(events(rows).filter(e => inPeriod(e,"2026-12-15")), e => e.d);
  assert.deepEqual(dates(), ["2026-12-31"]);
  controls.bookingMonth.value = "2027-01";
  assert.deepEqual(dates(), ["2027-01-02"]);
  controls.mode.value = "pickup";
  assert.deepEqual(dates(), []);
  controls.mode.value = "return";
  assert.deepEqual(dates(), ["2027-01-02"]);
  controls.bookingMonth.value = "";
  controls.period.value = "all";
  assert.equal(dates().length, 3);
});
