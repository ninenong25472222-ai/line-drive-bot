const test=require('node:test');
const assert=require('node:assert/strict');
const {FleetAvailability:{summarize}}=require('../web/assets/availability.js');
const cars=['1','2','3','4'].map(id=>({id,model:'Yaris Ativ',license_plate:'AB '+id,active:true,status:id==='4'?'ซ่อม':'ว่าง'}));
const date='2026-12-22', span={pickup_date:date,return_date:date,pickup_time:'10:00',return_time:'18:00'};
const job={_p:date,_pt:'11:00',_r:date,_rt:'13:00',car_id:'1'};
const pending={...job,car_id:null,car:'Toyota Yaris ATIV'};
const count=(rows,gap)=>summarize(cars,rows,span,gap).available;
test('legacy copies do not reserve an extra car, distinct assigned plates stay blocked',()=>{
  const r={...pending,file_name:'reservation.pdf',booking_no:'AB123',customer_name:'Example'};
  const assigned={...r,car_id:'1'};
  assert.equal(count([r,r,assigned]),2);
  assert.equal(count([assigned,{...r,car_id:'2'},r]),1);
  assert.equal(summarize(cars,[assigned,{...r,booking_no:'Z'}],span).verify.length,1);
});
test('reserve unmatched models and concurrent shortages without double subtraction',()=>{
  const fleet=cars.concat({id:'5',model:'City',active:true});
  const city={...pending,car:'City'}, other={...pending,car:'Everest'};
  const calc=rows=>summarize(fleet,rows,span);
  assert.equal(calc([city,city,other]).available,1);
  assert.equal(calc([city,city,{...other,_pt:'13:00',_rt:'15:00'}]).available,2);
  assert.equal(calc([other,{...other,_oth:true}]).available,3);
  assert.equal(calc([other,other,other,other,other]).available,0);
});
test('only collapse identical Drive bookings; different references require review',()=>{
  const r={...pending,drive_url:'https://drive.google.com/file/d/abc/view',customer_name:'Example',booking_no:'X'};
  const result=summarize(cars,[r,{...r,id:'copy'},{...r,booking_no:'Y'}],span);
  assert.equal(result.repeats.length,1);
  assert.deepEqual(result.verify,[['X','Y']]);
  assert.equal(result.available,1);
});
test('assigned vehicle counts once even with overlapping reservations; maintenance excluded',()=>{
  assert.equal(count([job,{...job,booking_no:'different'}]),1);
  assert.equal(count([job,{...job,_pt:'13:00',_rt:'15:00'}]),2);
  assert.equal(count([job,{...job,car_id:'4'}]),1);
  assert.equal(count([{...pending,car:'AB2'},job]),1);
  assert.equal(count([{...job,_rt:'10:00',_pt:'09:00'}]),3);
  assert.equal(count([{...job,_pt:'18:00',_rt:'19:00'}],30),2);
  assert.equal(count([{...job,_pt:'08:00',_rt:'09:00'}],60),3);
});
test('pending model demand uses concurrent peak and does not pick plates',()=>{
  const next={...pending,_pt:'13:00',_rt:'14:00'};
  assert.equal(count([job,pending,next]),1);
  assert.equal(count([job,pending,next],30),0);
  assert.equal(count([job,pending,pending,pending]),0);
  assert.equal(summarize(cars,[pending],span).groups[0].busy,0);
});
test('cancelled, trash, returns and duplicates excluded; missing times handled conservatively',()=>{
  assert.equal(count([{...job,status:'ยกเลิก'},{...job,deletion_status:'deleted'},{...job,rental_status:'returned'},{...job,duplicate_of:'x'}]),3);
  assert.equal(count([{...job,_pt:'',_rt:''}]),2);
  assert.equal(summarize(cars,[{...pending,car:'unknown'}],span).unknown.length,1);
  assert.equal(summarize(cars,[job],{...span,return_time:'09:00'}),null);
});
