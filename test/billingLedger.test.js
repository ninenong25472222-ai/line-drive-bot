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
