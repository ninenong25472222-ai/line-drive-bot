const {test}=require("node:test"),assert=require("node:assert/strict");
const {format,latest}=require("../services/lineReceiptReport");
test("receipt outcomes never infer new files from booking creation dates",()=>{
 const b={drive_file_id:"abcdefghijk",customer_name:"Customer",pickup_date:"2026-12-28",pickup_time:"13:00",return_date:"2027-01-03",return_time:"13:00"};
 const rows=["saved","duplicate","sync_pending",null].map(storage_outcome=>({state:"processed",storage_outcome,storage_drive_id:b.drive_file_id,file_name:"test.pdf"}));
 const report=format(rows,[b]);
 assert.match(report,/ใหม่ 1 · ซ้ำ 1 · ค้าง 1 · ประวัติเดิม 1/);
 assert.match(report,/Customer/);assert.match(report,/28\/12\/2026/);assert.match(report,/03\/01\/2027/);
 assert.match(report,/https:\/\/drive.google.com\/file\/d\/abcdefghijk\/view/);
 assert.match(format(rows,[]),/ใหม่ 0 · ซ้ำ 0/);
 assert.match(format(rows,[b,b]),/ใหม่ 0 · ซ้ำ 0/);
});
test("bounded reply and safe links; fetches receipts not only new bookings",async()=>{
 const r={state:"failed",file_name:"x".repeat(300),storage_drive_id:"x".repeat(150)};
 const b={drive_file_id:r.storage_drive_id,customer_name:"y".repeat(300)};
 assert.ok(format(Array(12).fill(r),[b]).length<5000);
 assert.ok(!format([{...r,storage_drive_id:"javascript:alert(1)"}],[]).includes("javascript:"));
 const urls=[];
 const data=await latest({RENTALPRO_SUPABASE_URL:"https://example.invalid",RENTALPRO_SUPABASE_SERVICE_ROLE_KEY:"mock"},
 async url=>{urls.push(url);return {ok:true,json:async()=>[]};});
 assert.match(urls[0],/line_event_receipts/);assert.match(data,/ยังไม่พบ/);
});
