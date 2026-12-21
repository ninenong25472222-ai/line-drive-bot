const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const {reserveNumber} = require('../services/billingLedger');
const types = ['ใบเสนอราคา','ใบแจ้งหนี้','ใบเสร็จรับเงิน / ใบกำกับภาษี'];
function input(type=types[0],date='2026-12-13') {
  return {type,date,requestId:crypto.randomUUID(),subtotal:100,vatAmount:7,total:107,vatRegisteredConfirmed:true,
    snapshot:{type,date,clientName:'Test',clientTax:'1111111111111',clientAddress:'Test',vat:true,profile:{tax:'2222222222222',address:'Test'}}};
}
function registry(rows=[]) {
  return async (path,method,body)=>{
    if(method==='POST'){
      if(rows.some(r=>r.id===body.id || r.document_number===body.document_number))
        throw Object.assign(Error('duplicate'),{status:409});
      rows.push(body);
      return [body];
    }
    const q=new URLSearchParams(path);
    if(q.has('id')) return rows.filter(r=>r.id===q.get('id').slice(3));
    assert.equal(q.get('order'),'document_number.desc');
    const pattern=new RegExp(q.get('document_number').slice(6));
    return rows.filter(r=>pattern.test(r.document_number)).sort((a,b)=>b.document_number.localeCompare(a.document_number)).slice(0,1);
  };
}
test('receipts require confirmed payment, use their own monthly sequence and leave TAX 0007 intact',async()=>{
  const tax={document_number:'TAX-202612-0007',status:'issued'};
  const rows=[tax], db=registry(rows);
  function receipt(date) {
    const doc=input('ใบเสร็จรับเงิน',date);
    Object.assign(doc.snapshot,{clientTax:'',clientAddress:'',paymentConfirmed:true,vat:false});
    return {...doc,vatRegisteredConfirmed:false,vatAmount:0,total:100};
  }
  const unconfirmed=receipt();
  unconfirmed.snapshot.paymentConfirmed=false;
  await assert.rejects(reserveNumber(unconfirmed,db),{status:400});
  await assert.rejects(reserveNumber({...receipt(),total:0},db),{status:400});
  const first=receipt();
  first.snapshot.reference=tax.document_number;
  const saved=await reserveNumber(first,db);
  assert.equal(saved.document_number,'RC-202612-0001');
  assert.equal(saved.snapshot.reference,'TAX-202612-0007');
  assert.equal((await reserveNumber(first,db)).document_number,saved.document_number);
  assert.equal((await reserveNumber(receipt(),db)).document_number,'RC-202612-0002');
  assert.equal((await reserveNumber(receipt('2027-01-01'),db)).document_number,'RC-202701-0001');
  assert.equal((await reserveNumber(input(types[2]),db)).document_number,'TAX-202612-0008');
  assert.deepEqual(tax,{document_number:'TAX-202612-0007',status:'issued'});
});
test('monthly counters are independent, ignore legacy formats, never recycle void numbers',async()=>{
  const db=registry([{document_number:'QT-202612-ZZZZ'}]);
  for(const [i,prefix] of ['QT','INV','TAX'].entries()){
    const first=await reserveNumber(input(types[i]),db);
    assert.equal(first.document_number,prefix+'-202612-0001');
    first.status='void';
    assert.equal((await reserveNumber(input(types[i]),db)).document_number,prefix+'-202612-0002');
    assert.equal((await reserveNumber(input(types[i],'2027-01-01'),db)).document_number,prefix+'-202701-0001');
  }
});
test('archived trial numbers stay separate and cannot become replacement sources',async()=>{
  const rows=[1,2,3].map(n=>({id:crypto.randomUUID(),document_number:'TEST-TAX-202612-000'+n,status:'void',document_type:'tax_invoice'}));
  const db=registry(rows), correction=input(types[2]);
  correction.snapshot.replaces=rows[2].id;
  await assert.rejects(reserveNumber(correction,db),{status:409});
  assert.equal((await reserveNumber(input(types[2]),db)).document_number,'TAX-202612-0001');
  assert.equal((await reserveNumber(input(types[2]),db)).document_number,'TAX-202612-0002');
});
test('concurrent requests, retries and mismatched input',async()=>{
  const rows=[], db=registry(rows), doc=input();
  await Promise.all([doc,doc,...Array.from({length:9},()=>input())].map(x=>reserveNumber(x,db)));
  assert.equal(rows.length,10);
  assert.equal(rows.at(-1).document_number,'QT-202612-0010');
  rows[0].status='issued';
  assert.equal(await reserveNumber(doc,db),rows[0]);
  await assert.rejects(reserveNumber({...doc,total:200},db),{status:409});
  await assert.rejects(reserveNumber(input(types[1],'2026-02-30'),db),{status:400});
  await assert.rejects(reserveNumber({...input(types[2]),vatRegisteredConfirmed:false},db),{status:400});
  await assert.rejects(reserveNumber(input(),registry([{document_number:'QT-202612-9999'}])),{status:409});
});
test('dashboard uses one number for both copies and retries lost success response',async()=>{
  const html=require('node:fs').readFileSync(require.resolve('../web/dashboard.source.html'),'utf8');
  const fields={}, $=id=>fields[id]||={value:'',textContent:'100'}, db=registry(), storage=new Map(), copies=[];
  const doc=input(types[2]);
  $('billType').value=doc.type;
  $('billDate').value=doc.date;
  $('billClientName').value='Test';
  $('billVat').checked=$('billVatConfirmed').checked=true;
  const feedback=[];
  const ctx={$,showIssueFeedback(...args){feedback.push(args);},TextEncoder,crypto:crypto.webcrypto,billCorrection:null,billCheckCorrection(){},billSetCorrection(){},billIssued:false,billBookingId:null,BILL_DOCUMENT_TYPES:{tax_invoice:doc.type},
    editToken:()=>true,billCalculate(){},loadHtml2Pdf(){},billSwitchTab(){},billSyncDocument(){},billDriveLink:()=>'',billSnapshot:()=>({...doc.snapshot}),
    sessionStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},
    billPdfForArchive(){copies.push($('billNumber').value);return 'pdf';},
    async billPost(data){
      const record=await reserveNumber(JSON.parse(JSON.stringify(data)),db);
      if(data.action==='reserve')return {document:record};
      Object.assign(record,{status:'issued',customer_file_id:'a',accounting_file_id:'b'});
      throw Error('offline');
    }};
  const start=html.indexOf('async function billIssueToDrive()');
  require('node:vm').runInNewContext(html.slice(start,html.indexOf('\n}',start)+2),ctx);
  await ctx.billIssueToDrive();
  assert.match($('billStatus').textContent,/offline/);
  assert.equal(feedback.at(-1)[0],false);
  assert.ok(feedback.some(([ok,,step])=>ok===null && step.includes('Google Drive')));
  assert.ok(!feedback.some(([ok])=>ok===true));
  await ctx.billIssueToDrive();
  assert.equal(ctx.billIssued,true);
  assert.equal(feedback.at(-1)[0],true);
  assert.match(feedback.at(-1)[2],/TAX-202612-0001/);
  assert.deepEqual(feedback.filter(([ok])=>ok!==null).map(([ok])=>ok),[false,true]);
  assert.deepEqual(copies,['TAX-202612-0001','TAX-202612-0001']);
  assert.equal(storage.size,0);
});
test('replacement requires a cancelled original of the same type and keeps its number',async()=>{
  const db=registry(), source=await reserveNumber(input(types[2]),db);
  const replacement=input(types[2]);
  replacement.snapshot.replaces=source.id;
  source.status='issued';
  await assert.rejects(reserveNumber(replacement,db),{status:409});
  source.status='void';
  const wrong=input();
  wrong.snapshot.replaces=source.id;
  await assert.rejects(reserveNumber(wrong,db),{status:409});
  assert.equal((await reserveNumber(replacement,db)).document_number,'TAX-202612-0002');
  assert.equal(source.document_number,'TAX-202612-0001');
});
