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

test('pending feedback blocks escape until a result replaces it',()=>{
  const {show,dialog,timers}=feedback();
  show(null,'กำลังบันทึกใบจอง');
  assert.equal(dialog.dataset.result,'pending');
  assert.equal(timers.size,0);
  let blocked=false;
  dialog.oncancel({preventDefault(){blocked=true;}});
  assert.equal(blocked,true);
  show(true,'บันทึกใบจองสำเร็จ');
  assert.equal(dialog.oncancel,null);
  assert.equal(dialog.dataset.result,'success');
});

function mockBooking(replies, risk='', allow=false) {
  const src=require('node:fs').readFileSync(require.resolve('../web/booking-workspace.js'),'utf8');
  const start=src.indexOf("by('bookingForm').addEventListener('submit'");
  const {show,fields,dialog}=feedback();
  const events=[];
  let submit,posts=0;
  const form={elements:{edit_token:{value:'demo'},wants_tax_invoice:{},withhold_tax_5:{},document_language:{}},
    dataset:{},addEventListener(_,fn){submit=fn;}};
  Object.assign(fields,{bookingForm:form,bookingErr:{},bookingSave:{},rf:{click(){}}});
  vm.runInNewContext(src.slice(start,src.indexOf("document.addEventListener('click'",start)),{
    by:id=>fields[id],cars:[],validateBookingForm:()=>null,FormData:class{forEach(){}},
    window:{fetchRows:async()=>[],prep:x=>x,showIssueFeedback(...args){show(...args);events.push(dialog.dataset.result);}},
    bookingRisk:()=>risk,FleetAvailability:{prepare:x=>x,confirmRisk:async()=>{assert.equal(dialog.open,false);return allow;}},
    fetch:async()=>{assert.equal(dialog.dataset.result,'pending');const reply=replies[posts++];return {ok:!!reply.ok,text:async()=>JSON.stringify(reply)};},
    close(){},previewBookingPdf:async()=>{}
  });
  return {send:()=>submit({preventDefault(){}}),events,dialog,fields,posts:()=>posts};
}

test('booking waits for confirmed ID and ignores a second submit',async()=>{
  const m=mockBooking([{ok:true,id:'demo',booking_no:'TEST'}]);
  await Promise.all([m.send(),m.send()]);
  assert.deepEqual(m.events,['pending','pending','success']);
  assert.equal(m.posts(),1);
  assert.equal(m.fields.bookingSave.disabled,false);
  assert.match(m.fields.issueDetail.textContent,/TEST/);
});

test('cancel before or after conflict never leaves a spinner or a success',async()=>{
  for(const risk of ['busy','']){
    const m=mockBooking([{confirmation_required:true}],risk);
    await m.send();
    assert.equal(m.posts(),risk?0:1);
    assert.equal(m.dialog.open,false);
    assert.equal(m.events.includes('success'),false);
    assert.equal(m.fields.bookingSave.disabled,false);
  }
});

test('retry after overlap shows loading again; missing ID produces error',async()=>{
  const m=mockBooking([{confirmation_required:true},{ok:true}], '',true);
  await m.send();
  assert.deepEqual(m.events,['pending','pending','pending','error']);
  assert.equal(m.dialog.open,true);
  assert.equal(m.fields.bookingSave.disabled,false);
});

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
