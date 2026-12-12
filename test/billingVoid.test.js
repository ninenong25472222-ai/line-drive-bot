const test = require('node:test');
const assert = require('node:assert/strict');
const { google } = require('googleapis');
const { voidBillingDocument } = require('../services/billingLedger');

const id = '11111111-1111-4111-8111-111111111111';

test('voiding an ordinary bill retains its audit record and trashes only its two Drive files', async () => {
  const oldFetch = global.fetch, oldDrive = google.drive;
  const oldUrl = process.env.RENTALPRO_SUPABASE_URL, oldKey = process.env.RENTALPRO_SUPABASE_SERVICE_ROLE_KEY, oldAnon = process.env.SUPABASE_ANON_KEY;
  const trashed = [], patches = [];
  let record = { id, document_number: 'TEST-1', document_type: 'quote', status: 'issued', customer_file_id: 'customer-id', accounting_file_id: 'accounting-id' };
  process.env.RENTALPRO_SUPABASE_URL = 'https://example.supabase.co';
  process.env.RENTALPRO_SUPABASE_SERVICE_ROLE_KEY = 'test-service';
  process.env.SUPABASE_ANON_KEY = 'test-anon';
  global.fetch = async (url, options = {}) => {
    if (String(url).includes('/functions/v1/rental-admin/settings')) return { ok: true };
    if (options.method === 'PATCH') { patches.push(JSON.parse(options.body)); record = { ...record, ...patches.at(-1) }; return { ok: true, json: async () => [record] }; }
    return { ok: true, json: async () => [record] };
  };
  google.drive = () => ({ files: { update: async ({ fileId, requestBody }) => { trashed.push([fileId, requestBody]); return { data: { id: fileId, trashed: true } }; } } });
  try {
    const result = await voidBillingDocument('test-pin', { id, reason: 'ทดสอบยกเลิก' }, {});
    assert.equal(result.document.status, 'void');
    assert.equal(result.filesTrashed, true);
    assert.deepEqual(trashed, [['customer-id', { trashed: true }], ['accounting-id', { trashed: true }]]);
    assert.equal(patches[0].void_reason, 'ทดสอบยกเลิก');
    assert.equal(patches[0].status, 'void');
  } finally {
    global.fetch = oldFetch; google.drive = oldDrive;
    for (const [key, value] of [['RENTALPRO_SUPABASE_URL', oldUrl], ['RENTALPRO_SUPABASE_SERVICE_ROLE_KEY', oldKey], ['SUPABASE_ANON_KEY', oldAnon]]) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});

test('voiding a tax invoice preserves its original files', async () => {
  const oldFetch = global.fetch, oldDrive = google.drive;
  const oldUrl = process.env.RENTALPRO_SUPABASE_URL, oldKey = process.env.RENTALPRO_SUPABASE_SERVICE_ROLE_KEY, oldAnon = process.env.SUPABASE_ANON_KEY;
  let record = { id, document_number: 'TAX-1', document_type: 'tax_invoice', status: 'issued', customer_file_id: 'customer-id', accounting_file_id: 'accounting-id' };
  process.env.RENTALPRO_SUPABASE_URL = 'https://example.supabase.co';
  process.env.RENTALPRO_SUPABASE_SERVICE_ROLE_KEY = 'test-service';
  process.env.SUPABASE_ANON_KEY = 'test-anon';
  global.fetch = async (url, options = {}) => {
    if (String(url).includes('/functions/v1/rental-admin/settings')) return { ok: true };
    if (options.method === 'PATCH') { record = { ...record, ...JSON.parse(options.body) }; return { ok: true, json: async () => [record] }; }
    return { ok: true, json: async () => [record] };
  };
  google.drive = () => { throw new Error('Drive must not be called for a cancelled tax invoice'); };
  try {
    const result = await voidBillingDocument('test-pin', { id, reason: 'ข้อมูลผิด' }, {});
    assert.equal(result.filesRetained, true);
    assert.equal(result.document.status, 'void');
    assert.equal(result.document.customer_file_id, 'customer-id');
  } finally {
    global.fetch = oldFetch; google.drive = oldDrive;
    for (const [key, value] of [['RENTALPRO_SUPABASE_URL', oldUrl], ['RENTALPRO_SUPABASE_SERVICE_ROLE_KEY', oldKey], ['SUPABASE_ANON_KEY', oldAnon]]) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});
