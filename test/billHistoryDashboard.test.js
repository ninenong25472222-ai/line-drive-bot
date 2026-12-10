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
  assert.match(html, /ยังไม่ใช่ทะเบียนบิลกลางหรือไฟล์ใน Drive/);
  assert.match(html, /ยังไม่ใช่รายงานภาษี/);
});

test('dashboard inline JavaScript remains parseable', () => {
  const scripts = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)]
    .map(match => match[1]).filter(Boolean);
  assert.ok(scripts.length > 0);
  for (const script of scripts) new vm.Script(script);
});
