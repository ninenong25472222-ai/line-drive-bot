const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '../web/dashboard.source.html'), 'utf8');

test('bill history has search, type, month and clear filters', () => {
  for (const id of ['billHistorySearch', 'billHistoryType', 'billHistoryMonth', 'billHistoryReset', 'billHistoryCount', 'billHistorySummary', 'billHistoryList']) {
    assert.match(html, new RegExp(`id="${id}"`));
  }
  assert.match(html, /ทะเบียนกลางแสดงเอกสารที่ออกและไฟล์ใน Drive/);
  assert.match(html, /ไม่ใช่รายงานภาษี/);
});

test('billing issues on one click and keeps result visible in history', () => {
  assert.doesNotMatch(html, /billIssueConfirmation/);
  assert.match(html, /'billStatus'\)\.hidden = false/);
  assert.match(html, /billIssueResult/);
  assert.match(html, /billWorkflowStep/);
});

test('central history supports expanding a compact row and reusing an issued document', () => {
  assert.match(html, /class="billFlowRow"/);
  assert.match(html, /data-bill-toggle/);
  assert.match(html, /data-bill-source/);
  assert.match(html, /function billCreateFromCentral\(id, type\)/);
  assert.match(html, /!\['issued', 'void'\]\.includes\(source\.status\)/);
  assert.match(html, /billSuggestedNumber\(type\)/);
  assert.match(html, /billVatConfirmed'\)\.checked = type === 'tax_invoice'/);
});

test('tax selection auto-checks VAT while cancellation requires a reason', () => {
  assert.match(html, /function billTypeChanged\(\)/);
  assert.match(html, /billVatConfirmed'\)\.checked = isTax/);
  assert.match(html, /billVat'\)\.checked = true/);
  assert.match(html, /function billVoidCentral\(id, retry\)/);
  assert.match(html, /data-bill-void/);
});

test('dashboard inline JavaScript remains parseable', () => {
  const scripts = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)]
    .map(match => match[1]).filter(Boolean);
  assert.ok(scripts.length > 0);
  for (const script of scripts) new vm.Script(script);
});
