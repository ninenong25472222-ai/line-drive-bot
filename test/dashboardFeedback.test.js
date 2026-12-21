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

function mockIssue(type,missingCopy=false) {
  const {fields,dialog,show}=feedback();
  const $=id=>fields[id]||={value:'',textContent:'100.00'};
  const types=vm.runInNewContext(html.match(/var BILL_DOCUMENT_TYPES = (.*);/)[0]+' BILL_DOCUMENT_TYPES');
  $('billType').value=types[type];
  $('billDate').value='2026-12-20';
  $('billClientName').value='Demo';
  $('billPaid').checked=$('billVat').checked=$('billVatConfirmed').checked=true;
  const steps=[],posts=[];
  let release;
  const upload=new Promise(resolve=>{release=resolve;});
  const ctx={$,BILL_DOCUMENT_TYPES:types,TextEncoder,crypto:require('node:crypto').webcrypto,
    billIssued:false,billBookingId:null,billCorrection:null,editToken:()=>true,
    billCalculate(){},billSetCorrection(){},billCheckCorrection(){},billSwitchTab(){},
    billSyncDocument(){},billDriveLink:()=>'',loadHtml2Pdf(){},billPdfForArchive:async label=>label,
    sessionStorage:{getItem(){},setItem(){},removeItem(){}},
    billSnapshot:()=>({type:types[type],date:$('billDate').value}),
    showIssueFeedback(...args){show(...args);steps.push(args);},
    async billPost(data){
      posts.push(data.action || 'save');
      const doc={id:data.requestId,document_number:'TEST-01',status:'draft'};
      if(data.action==='reserve') return {document:doc};
      await upload;
      return {document:{...doc,status:'issued',customer_file_id:'customer',accounting_file_id:missingCopy?'':'accounting'}};
    }};
  const start=html.indexOf('async function billIssueToDrive()');
  vm.runInNewContext(html.slice(start,html.indexOf('\n}',start)+2),ctx);
  return {dialog,steps,posts,$,release,send:ctx.billIssueToDrive};
}

for(const type of ['quote','invoice','receipt','tax_invoice']){
  test(type+' stays pending until both PDFs have been acknowledged',async()=>{
    const m=mockIssue(type);
    const pending=m.send();
    await m.send();
    assert.equal(m.dialog.dataset.result,'pending');
    assert.equal(m.$('billIssue').disabled,true);
    m.release();
    await pending;
    assert.deepEqual(m.posts,['reserve','save']);
    assert.deepEqual(m.steps.map(step=>step[0]),[null,null,null,null,null,true]);
    assert.match(m.steps[2][2],/PDF สำหรับลูกค้า/);
    assert.match(m.steps[3][2],/PDF สำหรับบัญชี/);
    assert.match(m.steps[4][2],/Google Drive/);
    assert.equal(m.dialog.dataset.result,'success');
    assert.match(m.$('issueDetail').textContent,/TEST-01/);
    assert.equal(m.$('billingModal').inert,false);
    assert.equal(m.$('billIssue').disabled,false);
  });
}

test('missing accounting file replaces progress with an error, never success',async()=>{
  const m=mockIssue('tax_invoice',true);
  m.release();
  await m.send();
  assert.equal(m.dialog.dataset.result,'error');
  assert.equal(m.steps.some(([ok])=>ok===true),false);
  assert.equal(m.$('billIssue').disabled,false);
  assert.equal(m.$('billingModal').inert,false);
});

test('compact vehicle warning hides stale conflicts and keeps the confirmation text intact',()=>{
  const src=require('node:fs').readFileSync(require.resolve('../web/booking-workspace.js'),'utf8');
  const box={}, title={}, detail={};
  const item={car:{id:'car'},conflicts:[{label:'เช่าอยู่',row:{}}]};
  const summary={groups:[{cars:[item],pending:[{}],available:0}],reserve:7,available:3};
  const ctx={by:id=>({bookingConflict:box,bookingRiskTitle:title,bookingRiskDetail:detail})[id],
    cars:[],gapMinutes:()=>0,FleetAvailability:{summarize:()=>summary},scheduleText:()=>'DEMO'};
  vm.runInNewContext(src.slice(src.indexOf('function bookingRisk('),src.indexOf('function bookingTimes(')),ctx);
  const risk=ctx.bookingRisk({car_id:'car'},[]);
  ctx.updateBookingWarning(risk);
  assert.equal(box.open,false);
  assert.equal(box.hidden,false);
  assert.equal(title.textContent,'รถคันนี้ติดคิว 1 งาน');
  assert.equal(detail.textContent.split('\n').length,3);
  assert.equal(ctx.bookingRisk({car_id:'car'},[],true),detail.textContent);
  box.open=true;
  ctx.updateBookingWarning(risk);
  assert.equal(box.open,true);
  ctx.updateBookingWarning(ctx.bookingRisk({car_id:'other'},[]));
  assert.equal(box.hidden,true);
  assert.equal(box.open,false);
  assert.equal(detail.textContent,'');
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
