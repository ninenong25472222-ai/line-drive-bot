const test = require('node:test');
const assert = require('node:assert/strict');
const source = require('node:fs').readFileSync(require.resolve('../web/booking-workspace.js'),'utf8');
const summarize = require('node:vm').runInNewContext(source.slice(source.indexOf('function fleetKey'),source.indexOf('function renderCars'))+'\nfleetSummary');
const cars = [
  {model:'Yaris ativ',license_plate:'กข 1122',status:'ว่าง',active:true},
  {model:'YARIS  Ativ',status:'ว่าง',active:false},
  {model:'Yaris Cross',status:'ซ่อม',active:true},
  {model:'Honda City',status:'ว่าง',active:true}
];
test('fleet counts every car once, distinguishes trims and disabled vehicles',()=>{
  const view = summarize(cars,'','','model');
  assert.equal(view.groups.length,3);
  assert.equal(view.counts.get('ว่าง'),2);
  assert.equal(view.counts.get('ปิดรับจอง'),1);
  assert.equal(view.groups.reduce((sum,g)=>sum+g.rows.length,0),4);
});
test('fleet filters combine status, brand and normalized plate',()=>{
  assert.equal(summarize(cars,'Toyota','','brand').groups[0].rows.length,3);
  assert.equal(summarize(cars,'กข-1122','ว่าง','year').found,1);
  assert.equal(summarize(cars,'ativ','ซ่อม','color').found,0);
});
