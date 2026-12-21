const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { reviseUnsent } = require('../services/billingLedger');

test('editor requires confirmation and posts just one revision without reserving a number', async()=>{
  const html=require('node:fs').readFileSync(require('node:path').join(__dirname,'../web/index.html'),'utf8');
  const fields={}, $=id=>fields[id] ||= {value:'',textContent:'0.00'};
  const {row,input}=setup(), posts=[], copies=[], feedback=[];
  $('billType').value=input.type;
  $('billNumber').value=row.document_number;
  $('billDate').value=row.issue_date;
  $('billClientName').value='Demo';
  const ctx={$,billRevision:row,billCorrection:null,billBookingId:null,billIssued:false,
    BILL_DOCUMENT_TYPES:{tax_invoice:input.type},editToken:()=>true,showIssueFeedback(ok){feedback.push(ok);},billCheckCorrection(){},
    billSetCorrection(){},billRevisionMode(){},billSwitchTab(){},billSyncDocument(){},billCalculate(){},loadHtml2Pdf(){},
    billSnapshot:()=>({...input.snapshot}),billPdfForArchive(){copies.push($('billNumber').value);return 'pdf'},
    billPost(data){posts.push(data);return {document:{...row,customer_file_id:'newA',accounting_file_id:'newB'}}}};
  const start=html.indexOf('async function billIssueToDrive()');
  require('node:vm').runInNewContext(html.slice(start,html.indexOf('\n}',start)+2),ctx);
  await ctx.billIssueToDrive();
  assert.equal(posts.length,0);
  $('billUnsent').checked=true;
  await ctx.billIssueToDrive();
  assert.equal(ctx.billIssued,true);
  assert.deepEqual(copies,[row.document_number,row.document_number]);
  assert.deepEqual(posts.map(p=>p.action),['reviseUnsent']);
  assert.deepEqual(feedback,[false,null,null,null,null,true]);
  assert.equal(posts[0].snapshot.number,row.document_number);
});

test('history revision retains original issue date, number and version across years for both PDF copies', async()=>{
  const html=require('node:fs').readFileSync(require.resolve('../web/index.html'),'utf8');
  const vm=require('node:vm');
  for(const [type,prefix] of Object.entries({tax_invoice:'TAX',receipt:'RC',invoice:'INV',quote:'QT'})){
    const fields={}, $=id=>fields[id]||={value:'',children:[],textContent:'800.00'};
    const {row}=setup();
    row.document_type=type;
    row.document_number=prefix+'-202612-0008';
    row.snapshot={clientName:'Test',items:[{qty:1,price:800}],reference:'ref'};
    const copies=[], posts=[];
    const ctx={$,centralBills:[row],billReset(){},billClearNumber(){},todayISO:()=> '2027-01-01',
      billApplyProfile(){},billProfile:{},billSwitchTab(){},billCalculate(){},billThaiDate:x=>x,
      billAddItem:item=>$('billItems').children.push(item),billItemsValue:()=>row.snapshot.items,
      billShortName:x=>x,editToken:()=>true,billIssued:false,loadHtml2Pdf(){},showIssueFeedback(){},
      billPdfForArchive(){copies.push([$('billDatePrint').textContent,$('billNumberPrint').textContent]);return 'mock';},
      billPost(data){posts.push(data);return {document:{...row,customer_file_id:'newA',accounting_file_id:'newB'}}}};
    for(const [start,end] of [['var billCorrection =','function billReset()'],['function billSnapshot()','var billExportBusy'],
      ['function billSyncDocument()','function billReadyToPrint()']]){
      vm.runInNewContext(html.slice(html.indexOf(start),html.indexOf(end)),ctx);
    }
    const start=html.indexOf('async function billIssueToDrive()');
    vm.runInNewContext(html.slice(start,html.indexOf('\n}',start)+2),ctx);
    ctx.billCreateFromCentral(row.id,type,false);
    assert.equal($('billDate').value,'2027-01-01');
    ctx.billRevisionMode(row);
    assert.equal($('billDate').value,row.issue_date);
    assert.equal($('billDate').disabled,true);
    $('billPaid').checked=$('billUnsent').checked=true;
    await ctx.billIssueToDrive();
    assert.deepEqual(copies,Array(2).fill([row.issue_date,row.document_number]));
    assert.deepEqual(posts.map(p=>[p.action,p.version,p.date,p.snapshot.date]),[
      ['reviseUnsent',row.updated_at,row.issue_date,row.issue_date]]);
  }
});

function setup() {
  const row = { id: 'a'.repeat(36), status:'issued', document_number:'TAX-202612-0008', issue_date:'2026-12-17',
    updated_at:'2026-12-17T12:00:00+00:00', document_type:'tax_invoice', customer_file_id:'customer',
    accounting_file_id:'accounting', snapshot:{note:'original'}, total_amount:7704 };
  const doc = { number:row.document_number, issueDate:row.issue_date, type:row.document_type,
    customerPdf:Buffer.from('customer'), accountingPdf:Buffer.from('accounting'), subtotal:7200, vat:504, total:7344 };
  const input = {id:row.id, version:row.updated_at, confirmUnsent:true, type:'tax',
    snapshot:{number:doc.number,date:doc.issueDate,type:'tax',items:[{price:800,qty:9}],vat:true,wht:true,total:'7,344.00',note:'changed'}};
  const state = {row, input, doc, created:[], trash:[], writes:[], linked:false};
  const files = {
    get:async ({fileId})=>({data:{mimeType:'application/pdf',parents:[fileId]}}),
    create:async ({requestBody,media})=>{
      const hash = createHash('md5');
      for await (const chunk of media.body) hash.update(chunk);
      const id='new-'+requestBody.parents[0];
      if (state.fail && id==='new-accounting') throw Error('upload failed');
      state.created.push(id);
      return {data:{id,md5Checksum:hash.digest('hex')}};
    },
    update:async ({fileId})=>state.trash.push(fileId)
  };
  async function request(path,method,body) {
    if(!method) return path.includes('receipt') ? (state.linked?[{}]:[]) : [row];
    assert.equal(method,'PATCH');
    assert.ok(path.includes('updated_at=eq.'+encodeURIComponent(input.version)));
    assert.equal(state.created.length,2);
    state.writes.push(body);
    if(state.timeout) throw Error('timeout');
    return state.race ? [] : [{...row,...body}];
  }
  state.run=()=>reviseUnsent(input,doc,request,{files});
  return state;
}
test('same number switches both copies together, preserving the original in history',async()=>{
  const s=setup(), result=await s.run();
  assert.equal(result.document_number,s.row.document_number);
  assert.equal(result.total_amount,7344);
  assert.equal(result.snapshot.note,'changed');
  assert.equal(result.snapshot.revisions[0].accounting,'accounting');
  assert.equal(result.customer_file_id,'new-customer');
  assert.equal(result.accounting_file_id,'new-accounting');
  assert.equal(s.writes.length,1);
});
test('reject missing attestation, void, sent, stale, linked, changed date and incorrect amount',async()=>{
  for(const change of [s=>s.input.confirmUnsent=false,s=>s.row.status='void',s=>s.row.snapshot.sentAt='sent',
    s=>s.input.version='stale',s=>s.linked=true,s=>s.input.snapshot.date='2026-12-18',s=>s.doc.total=1]){
    const s=setup();change(s);await assert.rejects(s.run);assert.deepEqual(s.created,[]);
  }
});
test('second upload failure never changes register or trashes originals',async()=>{
  const s=setup();s.fail=true;await assert.rejects(s.run);
  assert.deepEqual(s.trash,['new-customer']);assert.deepEqual(s.writes,[]);
});
test('stale save cleans staged pair but ambiguous timeout preserves both',async()=>{
  for(const mode of ['race','timeout']){
    const s=setup();s[mode]=true;await assert.rejects(s.run);
    assert.deepEqual(s.trash,mode==='race'?s.created:[]);
  }
});
