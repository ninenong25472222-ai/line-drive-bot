const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const html=fs.readFileSync(require.resolve('../web/index.html'),'utf8');
const slice=(a,b)=>html.slice(html.indexOf(a),html.indexOf(b,html.indexOf(a)));
function setup(){
  const ctx={URL,rows:[],CONFIG:{EDIT_API_URL:'/test'},editToken:()=>''};
  vm.runInNewContext(slice('var safeUrl =','function prep(r)')+
    slice('function bookingPdfId','function updateReparseAction')+
    slice('async function requestReparse','function applyReparseResult'),ctx);
  return ctx;
}
const row={id:'a',file_name:'booking.pdf',drive_url:'https://drive.google.com/file/d/demo-file-12345/view',
  _bad:true,customer_name:'Demo Driver',company:'Test',booking_no:'ABC123',pickup_date:'2026-12-28',return_date:'2027-01-09',return_time:'19:00'};
const pdf={...row,pickup_time:'13:00'};
test('skip non-bookings, closed records and reviewed or complete files',()=>{
  const c=setup();
  assert.ok(c.needsBookingRead(row));
  for(const patch of [{_oth:true},{_inTrash:true},{_cancelled:true},{_duplicate:true},{_bad:false},
    {rental_status:'returned'},{ocr_review_status:'confirmed'},{file_name:'Passport.pdf'},{file_name:'report.xlsx'},
    {drive_url:'https://example.org/file/d/demo-file-12345/view'},{_invalidOrder:true}]){
    assert.ok(!c.needsBookingRead({...row,...patch}));
  }
});
test('conflicting existing or peer evidence blocks an entire patch',()=>{
  const {checkedBookingFields:check}=setup();
  assert.throws(()=>check(row,{...pdf,customer_name:'Another Name'},[]),/ข้อมูลไม่ตรง/);
  for(const url of [row.drive_url,'https://drive.google.com/file/d/other-file-12345/view']){
    assert.throws(()=>check(row,pdf,[{...row,id:'b',pickup_time:'12:00',drive_url:url}]),/12:00.*13:00/);
  }
  assert.throws(()=>check(row,{...pdf,pickup_time:'25:00'},[]));
  assert.throws(()=>check(row,{...pdf,return_date:'2027-02-29'},[]));
  assert.throws(()=>check({...row,return_date:''},{...pdf,return_date:'2026-12-27'},[]));
  assert.throws(()=>check({...row,customer_name:''},{...pdf,customer_name:'Telephone.'},[]));
});
test('OCR requires corroboration and cannot forward extra fields',()=>{
  const {checkedBookingFields:check}=setup();
  const ocr={...pdf,usedOcrFallback:true,car_id:'should-not-write'};
  assert.throws(()=>check(row,ocr,[]),/ตรวจต้นฉบับ/);
  assert.throws(()=>check(row,{pickup_time:'13:00'},[]));
  assert.deepEqual({...check(row,ocr,[{...pdf,id:'b'}])},{pickup_time:'13:00'});
});
test('one PDF read per batch, only missing whitelisted fields submitted',async()=>{
  const c=setup(),reads=new Map(),writes=[];
  let n=0;
  c.rows=[row,{...row,id:'b',drive_url:'https://drive.google.com/open?id=demo-file-12345'}];
  c.readBookingDetails=async()=>{n++;return pdf;};
  c.fetch=async(url,options)=>{writes.push(JSON.parse(options.body));return {ok:true,json:async()=>({})};};
  for(const r of c.rows) await c.requestReparse(r.id,reads);
  assert.equal(n,1);
  assert.deepEqual(writes,Array(2).fill({reparse_only:true,pickup_time:'13:00'}));
});
test('tax shortcut opens the editor, selects tax and never issues a bill',()=>{
  const js=fs.readFileSync(require.resolve('../web/assets/dispatch.js'),'utf8');
  const calls=[],fields={deskTax:{},billingBtn:{click:()=>calls.push('open')},billType:{dispatchEvent:e=>calls.push(e.type)}};
  vm.runInNewContext(js.slice(js.indexOf("$('deskTax').onclick"),js.indexOf("$('deskHistory').onclick")),{
    $:id=>fields[id],Event,BILL_DOCUMENT_TYPES:{tax_invoice:'tax'}
  });
  fields.deskTax.onclick();
  assert.deepEqual(calls,['open','change']);
  assert.equal(fields.billType.value,'tax');
});
