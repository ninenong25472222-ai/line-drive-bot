/* Jiraporn dispatch desk. Reuse the dashboard's authenticated data and operations. */
(() => {
  'use strict';
  const paths = {
    home:'M3 10L12 3l9 7v11h-6v-7H9v7H3z',
    chart:'M3 3v18h18M8 17v-6m5 6V5m5 12V9',
    receipt:'M5 21V3l3 2 4-2 4 2 3-2v18l-3-2-4 2-4-2zM9 10h6m-6 4h4',
    calendar:'M4 5h16v16H4zM4 10h16M8 3v4m8-4v4M8 14h2m4 0h2m-8 3h2',
    fleet:'M3 12l3-7h12l3 7v7H3zM3 12h18M6 15h2m8 0h2M5 19v2m14-2v2',
    docs:'M5 3h10l4 4v14H5zM14 3v5h5M9 12h6m-6 4h4',
    menu:'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
    find:'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0M15 15l6 6',
    filters:'M3 7h18M3 17h18M8 4v6m8 4v6',
    plus:'M12 4v16M4 12h16',more:'M6 12h.1m5.9 0h.1m5.9 0h.1',
    phone:'M4 3h5l1 5-3 2q2 5 7 7l2-3 5 1v5q-1 2-5 1C8 19 2 12 3 5z',
    out:'M5 18L18 5M7 5h11v11',back:'M19 6L6 19M6 8v11h11',
    left:'M15 6l-6 6 6 6',right:'M9 6l6 6-6 6',clock:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M12 7v5l3 2'
  };
  const icon = k => '<svg class="deskIcon" aria-hidden="true" viewBox="0 0 24 24"><path d="'+paths[k]+'"/></svg>';
  const btn = (id,title,g='') => '<button type="button" id="'+id+'">'+(g?icon(g):'')+title+'</button>';
  const main=$('main'),filters=main.querySelector('.filters'),stats=main.querySelector('.stats'),header=document.querySelector('.top');
  document.title='Jiraporn Car Rent · ตารางงาน';
  header.querySelector('h1').textContent='Jiraporn Car Rent';
  const pages={home:'หน้าหลัก',calendar:'ปฏิทิน',fleet:'รถเช่า',docs:'เอกสาร',menu:'เมนู'};
  main.insertAdjacentHTML('afterbegin',`
    <nav id="deskNav" aria-label="เมนูหลัก">${Object.keys(pages).map(k=>btn('nav-'+k,pages[k],k)).join('')}</nav>
    <section id="deskTools" hidden>
      <div id="deskDocuments"><h2>เอกสาร</h2><div id="docActions" class="deskActions"></div></div>
      <div id="deskMore"><h2>จัดการร้าน</h2><div id="menuActions" class="deskActions"></div>
        <h3>ตรวจข้อมูลการจอง</h3><div id="dataChecks"></div></div>
    </section>
    <section id="deskStart">
      <div class="deskHeading"><h2 id="deskTitle">งานวันนี้</h2><div id="deskDate"></div></div>
      <div id="deskRange">${btn('deskPrev',icon('left'))}${btn('deskToday','วันนี้')}${btn('deskTomorrow','พรุ่งนี้')}${btn('deskWeek','7 วัน')}${btn('deskPick','เลือกวัน','calendar')}${btn('deskNext',icon('right'))}<input type="date" id="deskDateInput" aria-label="เลือกวันที่"></div>
      <div id="deskNumbers">${[['out','ส่งรถ'],['back','รับคืน'],['fleet','กำลังเช่า']].map(([key,label])=>btn('num-'+key,'<span>'+label+'</span><b>0</b>',key)).join('')}</div>
    </section>`);
  $('deskPrev').ariaLabel='วันก่อนหน้า'; $('deskNext').ariaLabel='วันถัดไป';
  $('docActions').append($('bookingBtn'),$('billingBtn'));
  $('docActions').insertAdjacentHTML('beforeend',btn('deskHistory','ประวัติบิล / รวม PDF','docs'));
  $('docActions').append($('summaryBtn'));
  for(const [id,key,caption] of [
    ['bookingBtn','plus','สร้างใบจองรถให้ลูกค้า'],
    ['billingBtn','receipt','ใบเสนอราคา ใบแจ้งหนี้ ใบเสร็จ และใบกำกับภาษี'],
    ['deskHistory','clock','ค้นหาเอกสารและรวมไฟล์ส่งบัญชี'],
    ['summaryBtn','chart','ตรวจรายได้และยอดแยกตามรถ']
  ]){
    const item=$(id),label=item.textContent;
    item.innerHTML=icon(key)+'<span></span>';
    item.lastElementChild.textContent=label;
    item.lastElementChild.insertAdjacentHTML('beforeend','<small>'+caption+'</small>');
    item.setAttribute('aria-label',label);
  }
  $('menuActions').append($('settingsBtn'),$('syncQueueBtn'),$('lockDataBtn'));
  const uploadHistory=document.querySelector('a[href="/upload-history.html"]');
  if(uploadHistory) $('menuActions').prepend(uploadHistory);
  $('dataChecks').append(stats);
  $('deskMore').append($('driveStorage'));
  stats.querySelector('#sOther + span').textContent='ไฟล์อื่น ๆ';
  $('sOther').parentElement.innerHTML='<button type="button" id="deskOther"><b id="sOther">0</b>ไฟล์อื่น ๆ</button>';
  $('kind').options[0].textContent='การจองและไฟล์อื่น ๆ';
  $('kind').options[1].textContent='เฉพาะการจอง';
  $('kind').options[2].textContent='เฉพาะไฟล์อื่น ๆ';
  $('calbtn').hidden=true;
  $('today').hidden=true;
  header.querySelector('.topActions').insertAdjacentHTML('beforeend',btn('deskNew','ใบจอง','plus')+btn('deskTax','บิลภาษี','receipt'));
  $('deskNew').insertAdjacentHTML('beforebegin','<a id="deskUploads" href="/upload-history">'+icon('clock')+'ประวัติไฟล์</a>');
  $('deskNew').onclick=()=>$('bookingBtn').click();
  $('deskTax').onclick=()=>{
    $('billingBtn').click();
    $('billType').value=BILL_DOCUMENT_TYPES.tax_invoice;
    $('billType').dispatchEvent(new Event('change',{bubbles:true}));
  };
  $('deskHistory').onclick=()=>{ $('billingBtn').click(); $('billTabHistory').click(); };
  filters.insertAdjacentHTML('beforebegin',`<div id="deskFind"><label>${icon('find')}</label>${btn('deskFilters','ตัวกรอง','filters')}</div>`);
  $('deskFind').querySelector('label').append($('q'));
  $('q').placeholder='ชื่อ รถ เลขจอง เบอร์โทร';
  $('deskFind').insertAdjacentHTML('afterend','<button id="deskSearchAll" type="button" hidden>ค้นหาทุกช่วงเวลา</button>');
  $('deskSearchAll').onclick=()=>range('all');
  filters.hidden=true;
  filters.insertAdjacentHTML('beforeend',btn('deskReset','ล้างตัวกรอง'));
  filters.insertAdjacentHTML('afterend',`<div id="deskQueue"><span id="deskCount"></span><label><input type="checkbox" id="showFinished"> รวมงานจบแล้ว</label></div>`);
  $('deskFilters').setAttribute('aria-controls',filters.id='deskFilterPanel');
  function showFilters(open){filters.hidden=!open;$('deskFilters').setAttribute('aria-expanded',String(open));}
  $('deskFilters').onclick=()=>showFilters(filters.hidden);
  $('period').add(new Option('เฉพาะวันที่เลือก','single'));
  const selectedOption=$('period').lastElementChild;
  selectedOption.hidden=selectedOption.disabled=true;
  let page='home', selected='', next=null, fleetOnly=false;
  const today=()=>todayISO();
  function go(k){
    if(k==='fleet'){ $('carsBtn').click(); return; }
    page=k;
    main.dataset.desk=k;
    const tools=k==='menu'||k==='docs';
    $('deskTools').hidden=!tools; $('deskDocuments').hidden=k!=='docs'; $('deskMore').hidden=k!=='menu';
    $('calendar').hidden=k!=='calendar';
    for(const key in pages) $('nav-'+key).setAttribute('aria-current',k===key?'page':'false');
    if(k==='calendar'){ view.calMode='month';loadCalendarFleet(); }
    if(!tools) {LIMIT=40;refreshAll();}
    window.scrollTo(0,0);
  }
  function range(value){
    selected=/^\d{4}-\d\d-\d\d$/.test(value)?value:'';
    view.day=''; view.calSelectedId='';view.quickFilter='';fleetOnly=false;
    $('bookingMonth').value='';
    $('period').value=selected?'single':value;
    if(selected)view.cal={y:+selected.slice(0,4),m:+selected.slice(5,7)-1};
    LIMIT=40;refreshAll();
  }
  function reset(){
    ['q','source','kind','rentalStatus'].forEach(id=>$(id).value='');
    $('lifecycle').value='active';$('mode').value='both';$('hideDup').checked=true;
    $('onlyDup').checked=$('showFinished').checked=false;view.quickFilter='';
    view.day='';view.calSelectedId='';fleetOnly=false;
  }
  Object.keys(pages).forEach(k=>$('nav-'+k).onclick=()=>{
    if(k==='home'&&page!=='home'){reset();selected='';$('period').value='today';$('bookingMonth').value='';}
    if(k==='calendar'){reset();selected='';$('period').value='upcoming';$('bookingMonth').value='';}
    go(k);
  });
  $('deskToday').onclick=()=>range('today');
  $('deskTomorrow').onclick=()=>range(addDays(today(),1));
  $('deskWeek').onclick=()=>range('week');
  function shift(n){range(addDays(selected||today(),n));}
  $('deskPrev').onclick=()=>shift(-1);$('deskNext').onclick=()=>shift(1);
  $('deskPick').onclick=()=>{
    const el=$('deskDateInput');el.value=selected||today();
    try{el.showPicker();}catch{el.focus();el.click();}
  };
  $('deskDateInput').onchange=e=>{if(e.target.value)range(e.target.value);};
  let start;
  main.addEventListener('touchstart',e=>{
    start=page==='home'&&e.touches.length===1&&e.target.closest('.sum,.dh,#deskRange')?e.touches[0]:null;
  },{passive:true});
  main.addEventListener('touchend',e=>{
    if(!start)return;
    const dx=e.changedTouches[0].clientX-start.clientX,dy=e.changedTouches[0].clientY-start.clientY;
    start=null;if(Math.abs(dx)>85&&Math.abs(dy)<35)shift(dx<0?1:-1);
  },{passive:true});
  $('deskReset').onclick=()=>{reset();range('today');showFilters(false);};
  $('showFinished').onchange=()=>refreshAll();
  ['period','bookingMonth','mode','rentalStatus'].forEach(id=>$(id).addEventListener('change',()=>{
    fleetOnly=false;
    if(id==='period'||id==='bookingMonth')selected='';
  },true));
  for(const [key,mode] of [['out','pickup'],['back','return'],['fleet','both']]){
    $('num-'+key).onclick=()=>{
      fleetOnly=key==='fleet'&&!fleetOnly;
      $('mode').value=$('mode').value===mode?'both':mode;
      refreshAll();
    };
  }
  for(const id of ['sBadAction','sDupAction','deskOther']) $(id).addEventListener('click',()=>{
    reset();selected='';$('period').value='all';$('bookingMonth').value='';
    if(id==='deskOther')$('kind').value='other';
    go('home');showFilters(true);
  },true);
  $('period').value='today';
  main.dataset.desk='home';$('nav-home').setAttribute('aria-current','page');

  const done=e=>e.r._cancelled||e.r._rentalStatus==='returned'||(e.t==='p'&&e.r._rentalStatus==='delivered');
  const active=r=>!r._oth&&!r._cancelled&&!r._inTrash&&r.status!=='ผิดพลาด';
  const stamp=e=>Date.parse(e.d+'T'+e.tm+':00+07:00');
  const actionable=e=>active(e.r)&&!done(e)&&e.t!=='s'&&e.d&&e.tm;
  function plan(ev,list,now){
    const p=$('period').value,cal=page==='calendar',mode=$('mode').value;
    const heading=selected?thaiDate(selected,{day:'numeric',month:'long'}):({today:'งานวันนี้',week:'7 วันข้างหน้า',upcoming:'งานที่กำลังจะถึง',all:'งานทั้งหมด',month:'30 วันข้างหน้า',past:'ย้อนหลัง',specific:'งานประจำเดือน'}[p]||'ตารางงาน');
    $('deskSearchAll').hidden=cal||!$('q').value.trim()||p==='all';
    $('deskTitle').textContent=cal?'ปฏิทินรถเช่า':fleetOnly?'รถที่กำลังเช่า':p==='specific'?$('bookingMonth').selectedOptions[0].textContent:heading;
    $('deskDate').textContent=thaiDate(selected||now,{weekday:'short',day:'numeric',month:'short',year:'numeric'});
    for(const [key,on] of [['Today',p==='today'||selected===now],['Tomorrow',selected===addDays(now,1)],['Week',p==='week'],['Pick',selected&&selected!==now&&selected!==addDays(now,1)]])
      $('desk'+key).setAttribute('aria-pressed',String(!!on));
    const filtersOn=view.quickFilter||$('rentalStatus').value||$('lifecycle').value!=='active'||$('onlyDup').checked||$('kind').value||$('bookingMonth').value;
    const browsing=!!(filtersOn||$('q').value.trim()||p==='past'||p==='all'||selected&&selected<now);
    const show=browsing||$('showFinished').checked||cal;
    $('deskQueue').querySelector('label').hidden=browsing||cal||fleetOnly;
    const hired=list.filter(r=>active(r)&&r._rentalStatus==='delivered');
    const counts=['p','r'].map(t=>list.filter(r=>active(r)&&r['_'+t]&&inPeriod({d:r['_'+t]},now)&&(show||!done({r,t}))).length);
    ['out','back','fleet'].forEach((k,i)=>{
      const b=$('num-'+k);b.querySelector('b').textContent=i===2?hired.length:counts[i];
      b.setAttribute('aria-pressed',String(i===2?fleetOnly:!fleetOnly&&mode===(i?'return':'pickup')));
    });
    if(fleetOnly&&!cal)ev=hired.map(r=>({r,t:'r',d:r._r,tm:r._rt})).sort((a,b)=>(a.d+a.tm).localeCompare(b.d+b.tm));
    else if(!show)ev=ev.filter(e=>!done(e)&&!e.r._oth&&e.d);
    next=ev.find(e=>actionable(e)&&stamp(e)>=Date.now());
    const late=ev.filter(e=>actionable(e)&&stamp(e)<Date.now()).length;
    $('deskCount').textContent=(view.quickFilter==='duplicates'?'ไฟล์ซ้ำ':view.quickFilter==='incomplete'?'ข้อมูลไม่ครบ':fleetOnly?'กำหนดคืน':cal?'รายการตามปฏิทิน':'ตารางงาน')+' · '+ev.length+' งาน'+(late&&!browsing&&!cal?'  /  เลยเวลา '+late:'');
    $('deskFilters').classList.toggle('applied',!!(filtersOn||$('source').value||!$('hideDup').checked));
    return ev;
  }
  function plates(){
    const index=new Map(calendarFleet.map(c=>[String(c.id),c.license_plate]));
    const byId=new Map(rows.map(r=>[String(r.id),r]));
    for(const card of $('list').querySelectorAll('.card')){
      const r=byId.get(card.dataset.bookingId);
      const plate=r&&(r.license_plate||index.get(String(r.car_id)));
      if(!plate||card.querySelector('.deskPlate'))continue;
      const el=document.createElement('strong');el.className='deskPlate';el.textContent=plate;
      card.querySelector('.meta').prepend(el);
    }
  }
  function tick(){
    for(const el of $('list').querySelectorAll('[data-clock]')){
      const minutes=Math.ceil((Number(el.dataset.clock)-Date.now())/60000);
      el.classList.toggle('late',minutes<0);
      const n=Math.abs(minutes);
      const time=n>=1440?Math.floor(n/1440)+' วัน':n>=60?Math.floor(n/60)+' ชม.'+(n%60?' '+(n%60)+' นาที':''):n+' นาที';
      el.textContent=minutes<0?'เลยเวลา '+time:minutes===0?'ถึงเวลา':(el.closest('.nextJob')?'งานถัดไป · ':'')+'อีก '+time;
    }
  }

  function decorate(ev){
    $('list').querySelectorAll('.card').forEach((card,i)=>{
      const e=ev[i],r=e.r,ops=card.querySelector('.quickOps'),sum=card.querySelector('.sum'),detail=card.querySelector('.det');
      card.classList.toggle('nextJob',e===next);
      card.classList.toggle('closedJob',done(e));
      const tag=sum.querySelector('.tag');
      if(e.t==='r')tag.textContent='รับคืน';
      const info=document.createElement('div');info.className='wide deskInfo';
      for(const badge of sum.querySelectorAll('.badge,.opBadge')){
        if(badge.textContent==='Other')badge.textContent='ไฟล์อื่น ๆ';
        if(badge.textContent==='รอตรวจข้อมูล OCR')badge.textContent='รอตรวจข้อมูลจากไฟล์';
        if(badge.textContent==='ตรวจข้อมูล OCR แล้ว')badge.textContent='ตรวจข้อมูลแล้ว';
        if(!badge.classList.contains('w')&&!badge.classList.contains('cancelled')&&!done(e)||badge.textContent==='รอตรวจข้อมูลจากไฟล์')info.append(badge);
      }
      if(info.childElementCount)detail.prepend(info);
      const cancel=ops.querySelector('.opCancel');
      if(cancel){cancel.textContent='ยกเลิกการจอง';detail.querySelector('.dangerActions')?.prepend(cancel);}
      if(actionable(e)&&Number.isFinite(stamp(e))&&(e===next||e.d===today())){
        tag.insertAdjacentHTML('afterend','<span data-clock="'+stamp(e)+'"></span>');
      }
      const tel=telOf(r.customer_phone),url=safeUrl(r.drive_url);
      const link=(href,title,key)=>{
        const a=document.createElement('a');a.href=href;a.innerHTML=icon(key);a.setAttribute('aria-label',title);a.title=title;
        if(key==='docs'){a.target='_blank';a.rel='noopener noreferrer';}
        ops.prepend(a);
      };
      if(url)link(url,'เปิดไฟล์จอง','docs');
      if(tel)link('tel:'+tel,'โทรหาลูกค้า','phone');
      if(ops.childElementCount){
        ops.insertAdjacentHTML('beforeend',btn('deskMore'+i,icon('more')));
        const more=ops.lastElementChild;more.ariaLabel='รายละเอียดและคำสั่งเพิ่มเติม';more.onclick=()=>sum.click();
      }
    });
    plates();tick();
    if(rows.some(r=>r.car_id)&&!calendarFleetLoaded&&editToken())loadCalendarFleet();
  }
  function calendar(days){
    for(const cell of $('calgrid').querySelectorAll('[data-d]')){
      const d=cell.dataset.d,booked=days[d]||[];
      if(!booked.length)continue;
      const n=booked.filter(x=>x.row._p===d).length,m=booked.filter(x=>x.row._r===d).length;
      cell.querySelector('.calDots').innerHTML='<em>'+n+'</em><em>'+m+'</em>';
      cell.setAttribute('aria-label',cell.getAttribute('aria-label')+' ส่ง '+n+' รับคืน '+m);
    }
  }
  document.querySelector('.calLegend').innerHTML='<b>สีฟ้า ส่งรถ</b><b>สีส้ม รับคืน</b>แตะวันที่เพื่อดูงาน';
  window.dispatchDesk={date:()=>selected,plan,decorate,calendar,plates};
  let lastDay=today();
  setInterval(()=>{
    if(main.hidden)return;
    if(today()!==lastDay){lastDay=today();refreshAll();}
    else tick();
  },30000);
})();
