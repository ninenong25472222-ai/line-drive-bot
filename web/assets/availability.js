(function (root) {
  'use strict';
  const key = s => String(s || '').toLowerCase().replace(/[\s·•._:-]+/g, '');
  const modelKey = s => key(s).replace(/^(toyota|โตโยต้า)(?=yaris)/,'');
  const slot = (date,time) => date && time ? Date.parse(date+'T'+time+'+07:00') : NaN;
  function range(r) {
    const start = slot(r.pickup_date,r.pickup_time), end = slot(r.return_date,r.return_time);
    return end > start ? {start,end} : null;
  }
  function peak(intervals) {
    const points = intervals.flatMap(x=>[[x.start,1],[x.end,-1]]);
    let count = 0, max = 0;
    for (const [,delta] of points.sort((a,b)=>a[0]-b[0] || a[1]-b[1])) {
      count += delta;
      max = Math.max(count,max);
    }
    return max;
  }
  function summarize(cars, rows, dates, minutes=0, exclude='', now=Date.now()) {
    const span = range(dates);
    if (!span) return null;
    const gap = Math.max(0,Number(minutes)||0)*60000;
    const models = new Map(), unknown = [], undated = [];
    const items = cars.map(car=>{
      const id = modelKey(car.model);
      if (!models.has(id)) models.set(id,{name:car.model || 'ไม่ระบุรุ่น', cars:[], pending:[]});
      const group = models.get(id);
      const item = {car, conflicts:[], blocked:!car.active || ['ซ่อม','งดใช้งาน'].includes(car.status)};
      group.cars.push(item);
      return item;
    });
    const seen = new Set(), similar = new Map(), repeats = [], verify = [];
    // Prefer the assigned record over older imported copies, never merge two plates.
    for (const row of [...rows].sort((a,b)=>Number(!!b.car_id)-Number(!!a.car_id))) {
      if ((exclude && String(row.id)===String(exclude)) || row._inTrash || row._duplicate || row._cancelled ||
        row.duplicate_of || row._oth || /ยกเลิก|ผิดพลาด|cancel|error/i.test(row.status) ||
        (row.deletion_status && !['active','restored'].includes(row.deletion_status)) ||
        ['cancelled','returned'].includes(row.rental_status)) continue;
      if (!row._p || !row._r) { undated.push(row); continue; }
      const start = slot(row._p,row._pt || '00:00');
      const end = row._rt ? slot(row._r,row._rt) : slot(row._r,'00:00') + 86400000;
      if (!(end>start)) { undated.push(row); continue; }
      if (start>=span.end+gap || end+gap<=span.start) continue;
      const file = row.drive_file_id || String(row.drive_url || '').match(/\/file\/d\/([\w-]+)/)?.[1];
      const identity = JSON.stringify([start,end,modelKey(row.car),key(row.customer_name)]);
      const signatures = [];
      if (file) signatures.push(JSON.stringify([file,identity,row.booking_no || '']));
      if (row.file_name && row.booking_no && key(row.customer_name)) {
        signatures.push(JSON.stringify(['reference',row.file_name,row.booking_no,identity]));
      }
      if (signatures.some(s=>seen.has(JSON.stringify([s,row.car_id || ''])))) {
        repeats.push(row); continue;
      }
      for (const s of signatures) {
        seen.add(JSON.stringify([s,row.car_id || '']));
        seen.add(JSON.stringify([s,'']));
      }
      if (key(row.customer_name).length > 4 && row.booking_no) {
        const prior = similar.get(identity);
        if (prior && prior !== row.booking_no) verify.push([prior,row.booking_no]);
        similar.set(identity,row.booking_no);
      }
      const entry = {row,start,end:end+gap, label:!row._pt || !row._rt ? 'เวลาไม่ครบ' :
        start>=span.end || end<=span.start ? 'เว้นล้างรถ' :
        start<=now && now<end ? 'เช่าอยู่' : 'ติดจอง'};
      const label = key(row.car);
      const model = models.get(modelKey(row.car));
      const matches = items.filter(({car})=>row.car_id ? String(car.id)===String(row.car_id) :
        label && !model && [car.license_plate,car.car_ref,[car.model,car.car_ref].join(' · '),
          [car.model,car.car_ref,car.license_plate].filter(Boolean).join(' · ')].some(v=>key(v)===label));
      if (matches.length===1) matches[0].conflicts.push(entry);
      else if (model && label) model.pending.push(entry);
      else unknown.push(entry);
    }
    const groups = [...models.values()].sort((a,b)=>a.name.localeCompare(b.name,'th',{numeric:true}));
    for (const group of groups) {
      for (const item of group.cars) {
        item.conflicts.sort((a,b)=>a.start-b.start);
        item.state = item.blocked ? (!item.car.active?'ปิดรับจอง':item.car.status) :
          item.conflicts[0]?.label || (item.car.status && item.car.status!=='ว่าง' ? 'ตรวจสถานะรถ' : 'ว่าง');
      }
      group.free = group.cars.filter(x=>x.state==='ว่าง').length;
      group.demand = peak(group.pending);
      group.shortage = Math.max(0,group.demand-group.free);
      group.available = Math.max(0,group.free-group.demand);
      group.busy = group.cars.filter(x=>!x.blocked && x.conflicts.length).length;
      group.off = group.cars.length-group.free-group.busy;
      group.cars.sort((a,b)=>Number(b.state==='ว่าง')-Number(a.state==='ว่าง'));
    }
    // Reserve across the fleet only when demand exceeds the model's free pool.
    // A return frees capacity before a simultaneous pickup.
    const events = [];
    for (const item of items) {
      const capacity = {free:item.blocked ? 0 : 1};
      item.shortage = Math.max(0,peak(item.conflicts)-capacity.free);
      for (const e of item.conflicts) events.push([e.start,1,capacity],[e.end,-1,capacity]);
    }
    for (const g of [...groups,{pending:unknown,free:0}]) {
      for (const e of g.pending) events.push([e.start,1,g],[e.end,-1,g]);
    }
    const active = new Map();
    let reserve = 0, overflow = 0;
    for (const [,delta,g] of events.sort((a,b)=>a[0]-b[0] || a[1]-b[1])) {
      const n = active.get(g) || 0;
      active.set(g,n+delta);
      overflow += Math.max(0,n+delta-g.free)-Math.max(0,n-g.free);
      reserve = Math.max(reserve,overflow);
    }
    const modelFree = groups.reduce((n,g)=>n+g.available,0);
    return {groups,unknown,undated,repeats,verify,reserve,modelFree,available:Math.max(0,modelFree-reserve)};
  }
  function confirmRisk(message, action='ยืนยันจองซ้อน') {
    const dialog = document.createElement('dialog');
    dialog.className = 'avConfirm';
    dialog.innerHTML = '<form method="dialog"><h3>ตรวจสอบคิวรถก่อนบันทึก</h3><p></p><button class="btn" value="cancel" autofocus>กลับไปแก้ไข</button> <button class="btn save" value="allow"></button></form>';
    dialog.querySelector('p').textContent = message;
    dialog.querySelector('.save').textContent = action;
    document.body.append(dialog);
    return new Promise(resolve=>{
      dialog.onclose=()=>{dialog.remove();resolve(dialog.returnValue==='allow');};
      dialog.showModal();
    });
  }
  root.FleetAvailability = {summarize,range,confirmRisk};
})(typeof window==='undefined'?module.exports:window);
