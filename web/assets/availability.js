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
  function origin(row) {
    return String(row._src || row.source_label || row.source || '').trim().match(/^(line|appsheet)(?=$|[\s/])/i)?.[1].toLowerCase() || '';
  }
  function contact(row) {
    const raw = String(row.customer_phone || '').trim();
    if (!/^\+?[\d\s().-]+$/.test(raw)) return '';
    const digits = raw.replace(/\D/g,'').replace(/^66(?=[689]\d{8}$)/,'0');
    return /^\d{9,15}$/.test(digits) && !/^(\d)\1+$/.test(digits) ? digits : '';
  }
  // The AppSheet PDF cites this exact Drive document. Keep identifiers out of public assets.
  const verifiedDocs = {
    appsheet:'48ec4f04e3f991427747e62fdafa0696fb08c82bf0073c4349bb44d681ed7503',
    line:'583b79b244705eb67a8a2c7bb2ab72513c55cfca5c5bb44430979119f848def3'
  };
  async function prepare(rows, docs=verifiedDocs) {
    return Promise.all(rows.map(async row=>{
      const source=origin(row);
      if (!source || row._p!=='2026-12-28' || row._r!=='2027-01-09' ||
          row._rt!=='19:00' || (row._pt && row._pt!=='13:00') || !globalThis.crypto?.subtle) return row;
      const ref=source==='appsheet' ? row.id :
        row.drive_file_id || String(row.drive_url || '').match(/\/file\/d\/([\w-]+)/)?.[1];
      if (!ref) return row;
      const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(ref+'|'+row.booking_no));
      if (Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('')!==docs[source]) return row;
      return {...row,_pt:'13:00',_linkedPdf:true};
    }));
  }
  // Only reconcile unambiguous pairs after removing legacy copies. Never edit source rows.
  function reconcile(entries, merged) {
    const buckets = new Map(), skip = new Set();
    for (const entry of entries) {
      const {row,identity,source} = entry;
      if (row._linkedPdf && key(row.customer_name)) {
        const id='pdf:'+key(row.customer_name);
        if (!buckets.has(id)) buckets.set(id,[]);
        buckets.get(id).push(entry);
        continue;
      }
      const phone = contact(row);
      if (!source || !phone || !row._pt || !row._rt || !key(row.booking_no) ||
          !modelKey(row.car) || /^(unknown|ไม่ระบุรุ่น|ไม่ทราบรุ่น)$/.test(modelKey(row.car)) ||
          key(row.customer_name).length < 5 || /^(unknown|ไม่ระบุ|ไม่พบชื่อ)/.test(key(row.customer_name))) continue;
      const id = JSON.stringify([identity,phone]);
      if (!buckets.has(id)) buckets.set(id,[]);
      buckets.get(id).push(entry);
    }
    for (const pair of buckets.values()) {
      if (pair.length !== 2 || pair[0].source === pair[1].source) continue;
      const [line,app] = pair[0].source === 'line' ? pair : [pair[1],pair[0]];
      if (line.row.car_id && app.row.car_id && String(line.row.car_id)!==String(app.row.car_id)) continue;
      skip.add(app.row.car_id && !line.row.car_id ? line : app);
      merged.push([line.row.booking_no,app.row.booking_no]);
      if (line.row._linkedPdf) merged[merged.length-1].linkedPdf=true;
    }
    return entries.filter(entry=>!skip.has(entry));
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
    const entries = [], merged = [];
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
      const source = origin(row);
      const identity = JSON.stringify([start,end,modelKey(row.car),String(row.customer_name || '').trim().toLowerCase().replace(/\s+/g,' ')]);
      const signatures = [];
      if (file) signatures.push(JSON.stringify([file,identity,row.booking_no || '']));
      if (row.file_name && row.booking_no && key(row.customer_name)) {
        signatures.push(JSON.stringify(['reference',row.file_name,row.booking_no,identity]));
      }
      if (signatures.some(s=>seen.has(JSON.stringify([source,s,row.car_id || ''])))) {
        repeats.push(row); continue;
      }
      for (const s of signatures) {
        seen.add(JSON.stringify([source,s,row.car_id || '']));
        seen.add(JSON.stringify([source,s,'']));
      }
      entries.push({row,start,end,identity,source});
    }
    for (const {row,start,end,identity} of reconcile(entries,merged)) {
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
    return {groups,unknown,undated,repeats,merged,verify,reserve,modelFree,available:Math.max(0,modelFree-reserve)};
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
  root.FleetAvailability = {summarize,range,confirmRisk,prepare};
})(typeof window==='undefined'?module.exports:window);
