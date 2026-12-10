const test = require('node:test');
const assert = require('node:assert/strict');
const { validateDocument } = require('../services/billingLedger');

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
