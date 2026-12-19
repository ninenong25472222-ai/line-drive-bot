const test = require('node:test');
const assert = require('node:assert/strict');
const { validateDocument } = require('../services/billingLedger');
const { matchesBillingRetry } = require('../services/billingLedger');

test('retry ignores JSONB ordering and local timestamp but not booking, amounts or items', () => {
  const record = { document_type: 'invoice', issue_date: valid.date, booking_id: null,
    subtotal: '100.00', vat_amount: '7.00', total_amount: '107.00',
    snapshot: { id: 1, items: [{ qty: 1, price: 100 }], ...valid.snapshot } };
  const input = { snapshot: { ...valid.snapshot, items: [{ price: 100, qty: 1 }], id: 2 } };
  const doc = validateDocument(valid);
  assert.ok(matchesBillingRetry(record, doc, input));
  assert.ok(!matchesBillingRetry(record, doc, { ...input, bookingId: 'other' }));
  assert.ok(!matchesBillingRetry(record, { ...doc, total: 0 }, input));
  input.snapshot.items[0].qty++;
  assert.ok(!matchesBillingRetry(record, doc, input));
});

const pdf = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(120, 32)]).toString('base64');
const valid = {
  number: 'INV-20261210-001', date: '2026-12-10', type: 'ใบแจ้งหนี้',
  snapshot: { clientName: 'Sample Customer' }, subtotal: 100, vatAmount: 7, total: 107,
  customerPdf: pdf, accountingPdf: pdf,
};

const html = require('node:fs').readFileSync(require.resolve('../web/index.html'), 'utf8');
const fitHistory = require('node:vm').runInNewContext(
  html.slice(html.indexOf('async function billFitHistoryLogo'),html.indexOf('function billSnapshot()')) + ';billFitHistoryLogo', {
    Image:class { naturalWidth=1200; naturalHeight=600; async decode(){} },
    document:{createElement:()=>({
      getContext:()=>({drawImage(){}, fillRect(){}}),
      toDataURL:format=>'data:'+format+';base64,'+'A'.repeat(format==='image/png'?340000:50000)
    })}
  });

test('oversize logo shrinks before reservation, not in the PDF profile or normal bills', async () => {
  const original = { logo:'data:image/png;base64,' + 'A'.repeat(500000), signature:'', name:'Example' };
  const snapshot = {...valid.snapshot, profile:original, note:'unchanged'};
  const input = {...valid, snapshot};
  assert.throws(()=>validateDocument(input,true), /ข้อมูลบิลใหญ่เกินกำหนด/);
  await fitHistory(snapshot);
  assert.ok(original.logo.length > 500000);
  assert.ok(snapshot.profile.logo.startsWith('data:image/jpeg'));
  assert.equal(snapshot.note, 'unchanged');
  assert.equal(validateDocument(input,true).total,107);
  assert.equal(validateDocument(input).total,107);
  const saved = JSON.stringify(snapshot);
  await fitHistory(snapshot);
  assert.equal(JSON.stringify(snapshot),saved);
});

test('excessive text fails without truncating the bill', async () => {
  const snapshot = {note:'ก'.repeat(310000),profile:{logo:'data:image/png;base64,AAA'}};
  await assert.rejects(fitHistory(snapshot), /ข้อความในบิล/);
  assert.equal(snapshot.note.length,310000);
});

test('billing validates archive identifier, amounts and both PDFs', () => {
  assert.equal(validateDocument(valid).number, valid.number);
  assert.throws(() => validateDocument({ ...valid, number: '../escape' }), /เลขที่หรือวันที่/);
  assert.throws(() => validateDocument({ ...valid, total: -1 }), /ยอดเงิน/);
  assert.throws(() => validateDocument({ ...valid, accountingPdf: 'bad' }), /PDF/);
});

test('tax invoice needs explicit VAT confirmation and buyer details', () => {
  const tax = { ...valid, type: 'ใบเสร็จรับเงิน / ใบกำกับภาษี', snapshot: {
    ...valid.snapshot, vat: true, profile: { tax: '1234567890123', address: 'Seller address' },
    clientAddress: 'Buyer address', clientTax: '1234567890123',
  } };
  assert.throws(() => validateDocument(tax), /ยืนยันสถานะ VAT/);
  assert.equal(validateDocument({ ...tax, vatRegisteredConfirmed: true }).type, 'tax_invoice');
  assert.throws(() => validateDocument({ ...tax, vatRegisteredConfirmed: true, snapshot: { ...tax.snapshot, clientTax: '' } }), /เลขผู้เสียภาษีของลูกค้า/);
});
