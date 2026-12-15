const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const html = require('node:fs').readFileSync(require.resolve('../web/index.html'), 'utf8');

function feedback() {
  const dialog = {dataset:{}, showModal(){this.open=true;}, close(){this.open=false;}};
  const fields = {issueFeedback:dialog, issueMark:{setAttribute(k,v){this[k]=v;}}, issueTitle:{}, issueDetail:{}};
  const timers = new Set();
  const show = vm.runInNewContext(html.slice(html.indexOf('var issueFeedbackTimer;'), html.indexOf('async function billIssueToDrive')) + ';showIssueFeedback', {
    $:id=>fields[id], setTimeout(fn){timers.add(fn);return fn;}, clearTimeout(fn){timers.delete(fn);}
  });
  return {show, dialog, fields, timers};
}

test('success opens a centered result and closes automatically', () => {
  const {show,dialog,timers}=feedback();
  show(true,'บันทึกใบจองสำเร็จ','เลขจอง DEMO');
  assert.equal(dialog.open,true);
  assert.equal(dialog.dataset.result,'success');
  assert.equal(timers.size,1);
  timers.forEach(fn=>fn());
  assert.equal(dialog.open,false);
});

test('errors replace the check mark, retain the reason and cancel old timers', () => {
  const {show,dialog,fields,timers}=feedback();
  show(true,'ออกบิลสำเร็จ');
  const check=fields.issueMark.d;
  show(false,'ยังออกบิลไม่สำเร็จ','กรอกวันที่');
  assert.equal(dialog.dataset.result,'error');
  assert.notEqual(fields.issueMark.d,check);
  assert.equal(fields.issueDetail.textContent,'กรอกวันที่');
  assert.equal(timers.size,0);
  assert.equal(dialog.open,true);
});

test('saved booking with failed PDF preview stays visible as saved', () => {
  const {show,dialog,timers}=feedback();
  show(true,'บันทึกใบจองสำเร็จ','เปิดตัวอย่าง PDF ไม่สำเร็จ',true);
  assert.equal(dialog.dataset.result,'success');
  assert.equal(timers.size,0);
  assert.equal(dialog.open,true);
});
