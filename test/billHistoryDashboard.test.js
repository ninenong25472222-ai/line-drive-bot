const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '../web/dashboard.source.html'), 'utf8');

test('preview renders locally on repeat, restores the form and never posts or reserves a number',async()=>{
  const fields={}, $=id=>fields[id]||={textContent:'',querySelectorAll:()=>[],removeAttribute(){},classList:{remove(){}},replaceChildren(){}};
  const revoked=[], labels=[], canvas={}, blob={};
  const worker={set(){return this},from(){return this},toPdf(){return this},
    get(key){return key==='canvas'?canvas:{getNumberOfPages:()=>1,output(format){
      assert.equal(format,'blob');
      labels.push([$('billCopyLabel').textContent,$('billNumberPrint').textContent]);
      return blob;
    }}}};
  const ctx={$,editToken:()=>true,document:{},requestAnimationFrame:cb=>cb(),
    billSyncDocument(){$('billNumberPrint').textContent='original'},billCalculate(){},billResizeDescriptions(){},
    billFitPaperToA4:()=>()=>{},loadHtml2Pdf:()=>()=>worker,
    URL:{createObjectURL:b=>{assert.equal(b,blob);return 'blob:preview'},revokeObjectURL:u=>revoked.push(u)}};
  $('billCopyLabel').textContent='customer';
  $('billPreviewDialog').showModal=function(){this.open=true};
  vm.runInNewContext(html.slice(html.indexOf('async function billPdfForArchive'),html.indexOf('async function billPost')),ctx);
  for(let n=0;n<3;n++){
    await ctx.previewBillPdf();
    assert.equal($('billPreviewDialog').open,true);
    assert.equal($('billPreviewLink').href,'blob:preview');
    assert.equal($('billNumberPrint').textContent,'original');
    assert.equal($('billCopyLabel').textContent,'customer');
    $('billPreviewDialog').open=false;
    ctx.clearBillPreview();
  }
  assert.equal(revoked.length,3);
  assert.equal(labels.length,3);
  for(const [label,number] of labels){assert.match(label,/ตัวอย่าง/);assert.match(number,/ยังไม่ออกเลข/)}
  ctx.billRevision={document_number:'TAX-202612-0008'};
  await ctx.previewBillPdf();
  assert.match(labels.at(-1)[0],/ตัวอย่าง/);
  assert.equal(labels.at(-1)[1],ctx.billRevision.document_number);
  assert.equal($('billNumberPrint').textContent,'original');
  $('billPreviewDialog').open=false;
  ctx.clearBillPreview();
  ctx.billRevision=null;
  ctx.loadHtml2Pdf=()=>{throw Error('offline')};
  await ctx.previewBillPdf();
  assert.equal($('billingModal').inert,false);
  assert.equal($('billPreview').disabled,false);
  assert.equal($('billCopyLabel').textContent,'customer');
  assert.match($('billStatus').textContent,/offline/);
});

test('history edits load a separate draft and reference the cancelled original only once',()=>{
  const fields={}, $=key=>fields[key]||={value:'',children:[]};
  const row={id:'a',document_number:'TAX-202612-0001',document_type:'tax_invoice',issue_date:'2026-12-13',status:'issued',
    snapshot:{clientName:'Test',book:'003',note:'note',items:[{qty:3,price:800}]}};
  const ctx={$,centralBills:[row],billReset(){},billClearNumber(){},todayISO:()=> '2027-01-01',billApplyProfile(){},billProfile:{},
    billSwitchTab(){},billCalculate(){},billSyncDocument(){},billThaiDate:x=>x,billAddItem:item=>$('billItems').children.push(item)};
  vm.runInNewContext(html.slice(html.indexOf('var billCorrection ='),html.indexOf('function billReset()')),ctx);
  vm.runInNewContext(html.slice(html.indexOf('var BILL_DOCUMENT_TYPES ='),html.indexOf('var billExportBusy')),ctx);
  ctx.billCreateFromCentral('a','tax_invoice',true);
  assert.equal($('billClientName').value,'Test');
  assert.equal($('billBook').value,'003');
  assert.equal($('billDate').value,row.issue_date);
  assert.equal($('billItems').children[0].price,800);
  assert.throws(()=>ctx.billCheckCorrection(),/ยกเลิก/);
  row.status='void';
  ctx.billCheckCorrection();ctx.billCheckCorrection();
  assert.equal($('billNote').value.split(row.document_number).length,2);
  assert.equal(row.snapshot.note,'note');
  const trial={...row,id:'b',document_number:'TEST-TAX-202612-0003',snapshot:{...row.snapshot,
    note:'ค่าเช่า\nออกแทนใบกำกับภาษีที่ยกเลิกเลขที่ TAX-202612-0002 ลงวันที่ 13\nธันวาคม 2569'}};
  ctx.trialBills=[trial];
  ctx.billReset=()=>ctx.billSetCorrection(null);
  ctx.billCreateFromCentral('b','tax_invoice',false);
  assert.equal(ctx.billCorrection,null);
  assert.equal($('billNote').value,'ค่าเช่า');
  assert.equal($('billDate').value,'2027-01-01');
  assert.equal(ctx.billIsTrial(row),false);
  assert.equal(ctx.billIsTrial(trial),true);
  assert.match(trial.snapshot.note,/0002/);
});

test('type changes sync generated numbers, preserve custom fields and clear old VAT notices', () => {
  const fields = {};
  const $ = name => fields[name] ||= {};
  const ctx = { $, crypto: require('node:crypto').webcrypto, todayISO: () => '2026-12-12',
    billDateForFile: () => '20261212', billShortName: x => x, billSyncDocument() {}, billCalculate() {} };
  let cleared = 0;
  ctx.billClearInk = () => { cleared++; };
  for (const name of ['billClearNumber', 'billTypeChanged']) {
    const start = html.indexOf('function ' + name + '(');
    vm.runInNewContext(html.slice(start, html.indexOf('\n}', start) + 2), ctx);
  }
  $('billNumber').value = $('billFileName').value = 'INV-001';
  $('billType').value = 'ใบเสร็จรับเงิน / ใบกำกับภาษี';
  ctx.billTypeChanged();
  assert.equal(cleared, 1);
  assert.equal($('billNumber').value, '');
  assert.equal($('billFileName').value, $('billNumber').value);
  assert.equal($('billVatConfirmed').checked, true);
  $('billNumber').value = 'CUSTOM';
  $('billFileName').value = 'short';
  $('billType').value = 'ใบเสนอราคา';
  ctx.billTypeChanged();
  assert.equal($('billNumber').value, '');
  assert.equal($('billFileName').value, 'short');
  assert.equal($('billVatConfirmed').checked, false);
  assert.equal($('billStatus').textContent, '');
});

test('receipt uses its own prefix, shows the source and requires issuance before download', () => {
  const fields = {}, $ = id => fields[id] ||= { value:'' };
  const ctx = {$, billIssued:false, billThaiDate:x=>x};
  vm.runInNewContext(html.slice(html.indexOf('var BILL_DOCUMENT_TYPES ='),html.indexOf('function billCreateFromCentral')),ctx);
  vm.runInNewContext(html.slice(html.indexOf('function billSyncDocument()'),html.indexOf('function billTypeChanged()')),ctx);
  $('billType').value = 'ใบเสร็จรับเงิน';
  $('billDate').value = '2026-12-17';
  $('billReceiptRef').value = 'TAX-202612-0007';
  ctx.billSyncDocument();
  assert.equal($('billNumber').placeholder,'RC-202612-####');
  assert.match($('billReceiptText').textContent,/ไม่ใช่ใบกำกับภาษี.*TAX-202612-0007/);
  assert.equal(ctx.billReadyToPrint(),false);
  ctx.billIssued=true;
  assert.equal(ctx.billReadyToPrint(),true);
  $('billType').value = 'ใบแจ้งหนี้';
  ctx.billSyncDocument();
  assert.equal($('billReceiptText').hidden,true);
  assert.equal($('billNumber').placeholder,'INV-202612-####');
});
test('tax references are visible, complete and required for print, download and archive', () => {
  const fields = {};
  const $ = key => fields[key] ||= { value: '', focus() {} };
  const ctx = { $, billIssued:false, billSeriesHint:()=>'', BILL_DOCUMENT_TYPES: { tax_invoice: 'tax' }, billThaiDate: x => x };
  vm.runInNewContext(html.slice(html.indexOf('function billSyncDocument()'), html.indexOf('function billTypeChanged()')), ctx);
  $('billType').value = 'tax';
  ctx.billSyncDocument();
  assert.equal(ctx.billReadyToPrint(), false);
  $('billNumber').value = 'TAX-202612-0001';
  ctx.billIssued = true;
  $('billBook').value = '001';
  ctx.billSyncDocument();
  assert.equal(ctx.billReadyToPrint(), true);
  assert.equal($('billNumberPrint').textContent, $('billNumber').value);
  assert.equal($('billBookPrint').textContent, 'เล่มที่ 001');
  $('billType').value = 'quote';
  ctx.billSyncDocument();
  assert.ok($('billBookPrint').hidden);
  assert.equal(html.split('if (!billReadyToPrint()) return;').length - 1, 2);
});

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
  assert.match(html, /function billCreateFromCentral\(id, type, editing\)/);
  assert.match(html, /data-bill-edit=/);
  assert.match(html, /!\['issued', 'void'\]\.includes\(source\.status\)/);
  assert.match(html, /id="billNumber" readonly/);
  assert.doesNotMatch(html, /billSuggestedNumber/);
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
test('signature pad applies only the selected image, supports cancel and clears for wet signing', async () => {
  const fields = {}, $ = id => fields[id] ||= {};
  const modal = $('billInk');
  modal.addEventListener = (_,f) => modal.cleanup=f;
  modal.showModal = () => { modal.open=true; };
  modal.close = () => { modal.open=false; modal.cleanup(); };
  const pad=$('inkPad'), pen={clearRect(){},drawImage(){},beginPath(){},moveTo(){},lineTo(){},stroke(){}};
  Object.assign(pad,{width:960,height:300,getContext:()=>pen,toDataURL:()=>'data:image/png;base64,test',
    setPointerCapture(){},getBoundingClientRect:()=>({left:0,top:0,width:480,height:150})});
  const img=$('billSignature');
  img.removeAttribute=()=>delete img.src;
  const ctx={$,createImageBitmap:async()=>({width:100,height:60,close(){}})};
  vm.runInNewContext(html.slice(html.indexOf('function billSetImage('),html.indexOf('function billApplyProfile(')),ctx);
  const open=$('billSignOpen').onclick;
  open();
  pad.onpointerdown({pointerId:1,button:0,clientX:3,clientY:4});
  pad.onpointermove({pointerId:1,clientX:20,clientY:12});
  $('inkApply').onclick();
  assert.equal(img.hidden,false);
  open(); $('inkClear').onclick(); $('inkCancel').onclick();
  assert.ok(img.src);
  open(); $('inkClear').onclick(); $('inkApply').onclick();
  assert.equal(img.hidden,true);
  open();
  const picker=$('billSignatureInput');
  picker.files=[{type:'image/png',size:200}];
  await picker.onchange(); $('inkApply').onclick();
  assert.ok(img.src);
  ctx.billClearInk();
  assert.equal(img.src,undefined);
});
