const test = require('node:test');
const assert = require('node:assert/strict');
const { archivePath, ensureArchiveFolder } = require('../services/billingArchive');

test('archive uses issue date, not rental dates', () => {
  assert.deepEqual(archivePath('TAX-2026-0001', '2026-12-10', 'ลูกค้า'), ['บิลภาษี', 'ลูกค้า', '2026', '12', 'TAX-2026-0001']);
  assert.deepEqual(archivePath('TAX-2026-0001', '2026-12-10', 'บัญชี'), ['บิลภาษี', 'บัญชี', '2026', '12', 'TAX-2026-0001']);
  assert.throws(() => archivePath('../bad', '2026-12-10', 'ลูกค้า'));
  assert.throws(() => archivePath('TAX-1', '2026-02-30', 'ลูกค้า'));
  assert.throws(() => archivePath('TAX-1', '2026-12-10', 'อื่น'));
});

test('archive folder creation reuses existing segments', async () => {
  const created = [];
  const drive = { files: {
    list: async ({ q }) => ({ data: { files: q.includes("name = 'บิลภาษี'") ? [{ id: 'tax-root', name: 'บิลภาษี' }] : [] } }),
    create: async ({ requestBody }) => { created.push(requestBody); return { data: { id: `id-${created.length}` } }; },
  } };
  const id = await ensureArchiveFolder(drive, 'root', 'TAX-2026-0001', '2026-12-10', 'ลูกค้า');
  assert.equal(id, 'id-4');
  assert.deepEqual(created.map(x => x.name), ['ลูกค้า', '2026', '12', 'TAX-2026-0001']);
});
