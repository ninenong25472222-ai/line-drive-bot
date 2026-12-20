const test=require('node:test');
const assert=require('node:assert/strict');
const {FleetAvailability:{summarize}}=require('../web/assets/availability.js');
const cars=['1','2','3','4'].map(id=>({id,model:'Yaris Ativ',license_plate:'AB '+id,active:true,status:id==='4'?'ซ่อม':'ว่าง'}));
const date='2026-12-22', span={pickup_date:date,return_date:date,pickup_time:'10:00',return_time:'18:00'};
const job={_p:date,_pt:'11:00',_r:date,_rt:'13:00',car_id:'1'};
const pending={...job,car_id:null,car:'Toyota Yaris ATIV'};
const count=(rows,gap)=>summarize(cars,rows,span,gap).available;
test('PDF reference requires both verified sources; time correction stays local',async()=>{
  const {prepare}=require('../web/assets/availability.js').FleetAvailability;
  const hash=x=>require('node:crypto').createHash('sha256').update(x).digest('hex');
  const docs={appsheet:hash('record|A'),line:hash('file|L')};
  const dates={_p:'2026-12-28',_r:'2027-01-09',_rt:'19:00'};
  const a=Object.freeze({...app,...dates,id:'record',car_id:'1',_pt:''});
  const l=Object.freeze({...line,...dates,drive_url:'https://drive.google.com/file/d/file/view',car:'',car_id:null,_pt:'13:00'});
  const span28={...span,pickup_date:dates._p,return_date:dates._p};
  const prepared=await prepare([l,a,l,l],docs);
  const result=summarize(cars,prepared,span28);
  assert.equal(result.merged.length,1);
  assert.equal(result.repeats.length,2);
  assert.equal(result.available,2);
  assert.equal(result.unknown.length,0);
  assert.equal(a._pt,'');
  assert.equal(summarize(cars,prepared,{...span28,return_time:'13:00'}).available,3);
  for(const diff of [{drive_url:''},{_pt:'14:00'},{customer_name:'Another driver'},{car_id:'2'},{booking_no:'different'}]){
    assert.equal(summarize(cars,await prepare([a,{...l,...diff}],docs),span28).merged.length,0);
  }
  assert.equal(summarize(cars,await prepare([a,l]),span28).merged.length,0);
});
const line=Object.freeze({...pending,_src:'LINE / Partner',booking_no:'L',customer_name:'Test Driver',customer_phone:'+66 81 234 5678',car_id:'1',file_name:'a.pdf'});
const app=Object.freeze({...line,_src:'AppSheet / CarRental_System',booking_no:'A',customer_name:'TEST DRIVER',customer_phone:'0812345678',car_id:null});
test('one LINE and AppSheet pair plus legacy copies use one assigned vehicle',()=>{
  const legacy={...line,_src:'LINE / legacy Booking',car_id:null};
  const r=summarize(cars,Object.freeze([app,legacy,line,legacy]),span);
  assert.deepEqual(r.merged,[['L','A']]);
  assert.equal(r.repeats.length,2);
  assert.equal(r.available,2);
  assert.equal(r.verify.length,0);
  assert.equal(r.groups[0].cars.find(i=>i.car.id==='1').conflicts[0].row,line);
  assert.equal(app.car_id,null);
});
test('prefer AppSheet when assigned; reserve one unmatched model if neither assigned',()=>{
  const assigned={...app,car_id:'2'};
  const r=summarize(cars,[{...line,car_id:null},assigned],span);
  assert.equal(r.groups[0].cars.find(i=>i.car.id==='2').conflicts[0].row,assigned);
  assert.equal(r.available,2);
  assert.equal(summarize(cars,[line,app].map(x=>({...x,car:'Yaris',car_id:null})),span).reserve,1);
});
test('missing or conflicting fields and ambiguous pairs remain separate',()=>{
  for(const diff of [{car_id:'2'},{_src:'LINE'},{customer_name:'Different Driver'},{customer_phone:'0912345678'},
    {customer_phone:''},{_pt:''},{_rt:''},{_pt:'11:01'},{_rt:'13:01'},{car:'Yaris Cross'},{booking_no:''},{status:'ยกเลิก'}]){
    assert.equal(summarize(cars,[line,{...app,...diff}],span).merged.length,0,JSON.stringify(diff));
  }
  assert.equal(summarize(cars,[line,app,{...app,booking_no:'B'}],span).merged.length,0);
  assert.equal(count([line,{...app,car_id:'2'}]),1);
});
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
