(()=>{
 "use strict";
 const $=id=>document.getElementById(id),labels={saved:"✅ บันทึกใหม่",duplicate:"♻️ ไฟล์ซ้ำ ไม่เพิ่มรายการ",pending:"⏳ ค้าง / รอซิงก์",failed:"⚠️ ประมวลผลไม่สำเร็จ",legacy:"📁 ประวัติเดิม"};
 let page=0,rows=[],more=false,busy=false;
 const token=()=>sessionStorage.getItem("rd_edit_token")||"";
 const stamp=s=>s&&!Number.isNaN(Date.parse(s))?new Date(s).toLocaleString("th-TH",{timeZone:"Asia/Bangkok",dateStyle:"medium",timeStyle:"medium"}):"—";
 const kind=r=>r.state==="failed"?"failed":r.state!=="processed"||r.storage_outcome==="sync_pending"?"pending":["saved","duplicate"].includes(r.storage_outcome)?r.storage_outcome:"legacy";
 const add=(p,tag,text,cls)=>{const e=document.createElement(tag);e.textContent=text;if(cls)e.className=cls;p.append(e);return e;};
 function render(){
  $("list").replaceChildren();
  $("counts").replaceChildren();
  for(const [key,title] of Object.entries({"":"ทั้งหมด",saved:"ใหม่",duplicate:"ซ้ำ",pending:"รอซิงก์",failed:"ไม่สำเร็จ",legacy:"เดิม"})){
   const b=add($("counts"),"button",title,key||"all");
   add(b,"strong",busy?"…":String(rows.filter(r=>!key||kind(r)===key).length));
   b.setAttribute("aria-pressed",String($("status").value===key));
   b.onclick=()=>{$("status").value=key;render();};
  }
  let last="";
  const filtered=rows.filter(r=>(!$("status").value||kind(r)===$("status").value)&&[r.file_name,r.booking?.customer_name].join(" ").toLowerCase().includes($("query").value.trim().toLowerCase()));
  for(const r of filtered){
   const date=stamp(r.created_at).split(" ").slice(0,3).join(" ");
   if(date!==last){add($("list"),"h3",date);last=date;}
   const card=add($("list"),"article","","card"),k=kind(r);
   add(card,"time",stamp(r.created_at).split(" ").pop());
   add(card,"span",labels[k],"badge "+k);
   const box=add(card,"div","","booking"),b=r.booking;
   const bookingDate=(d,t)=>d?d.split("-").reverse().join("/")+(t?" · "+String(t).slice(0,5):" · ไม่ระบุเวลา"):"ไม่ทราบ";
   add(box,"strong",({matched:"✓ พบในเว็บ",multiple:"พบหลายรายการในเว็บ",missing:"ไม่พบรายการที่ใช้งานในเว็บ",unlinked:"ไม่มีรหัสไฟล์ให้เทียบ"})[r.webStatus]||"ยังตรวจเว็บไม่ได้",b?"ok":"check");
   if(b){
    add(box,"h2",b.customer_name&&b.customer_name!=="-"?b.customer_name:"ยังไม่ระบุผู้เช่า");
    add(box,"div","ส่งรถ  "+bookingDate(b.pickup_on,b.pickup_time),"out");
    add(box,"div","คืนรถ  "+bookingDate(b.return_on,b.return_time),"back");
   }
   add(box,"small",r.file_name||"ไม่ทราบชื่อไฟล์");
   const details=add(card,"details","");
   add(details,"summary","รายละเอียดเวลา");
   add(details,"small","รับเข้า: "+stamp(r.created_at));add(details,"small","ประมวลผลเสร็จ: "+stamp(r.processed_at));
   add(details,"small","จำนวนครั้งที่ประมวลผล: "+(r.attempts||1)+" · ไม่ใช่จำนวนไฟล์ซ้ำ");
   if(/^[\w-]{10,150}$/.test(r.storage_drive_id||"")){
    const a=add(card,"a","เปิดไฟล์ต้นฉบับ ↗");a.href="https://drive.google.com/file/d/"+r.storage_drive_id+"/view";a.target="_blank";a.rel="noopener noreferrer";
   }else add(card,"small","ยังไม่มีลิงก์ไฟล์ที่ยืนยัน");
  }
  if(!busy&&!filtered.length)add($("list"),"p","ไม่พบรายการที่ตรงกับตัวกรองในหน้านี้");
  $("page").textContent="หน้า "+(page+1)+" · "+filtered.length+"/"+rows.length+" รายการ";
  $("prev").disabled=busy||page===0;$("next").disabled=busy||!more;
 }
 async function load(){
  if(busy)return;
  if(!token()){$("login").hidden=false;return;}
  busy=true;$("day").disabled=true;$("refresh").disabled=true;render();$("message").textContent="กำลังโหลด… หากเซิร์ฟเวอร์หลับอาจใช้เวลาสักครู่";
  try{
   const q=new URLSearchParams({page,day:$("day").value});
   const r=await fetch("/api/upload-history?"+q,{headers:{"x-booking-edit-token":token()},cache:"no-store"});
   if(r.status===403){sessionStorage.removeItem("rd_edit_token");$("login").hidden=false;throw Error("กรุณาล็อกอินใหม่");}
   const data=await r.json();if(!r.ok||!Array.isArray(data.rows))throw Error(data.error||"โหลดประวัติไม่สำเร็จ");
   rows=data.rows;more=data.hasMore;$("message").textContent="อัปเดต "+stamp(data.checkedAt);
  }catch(e){rows=[];more=false;$("message").textContent=e.message||"โหลดไม่สำเร็จ";}
  finally{busy=false;$("day").disabled=false;$("refresh").disabled=false;render();}
 }
 $("login").onsubmit=e=>{e.preventDefault();sessionStorage.setItem("rd_edit_token",$("pin").value.trim());$("pin").value="";$("login").hidden=true;load();};
 $("refresh").onclick=load;
 $("day").onchange=()=>{if(!busy){page=0;load();}};
 $("query").oninput=render;$("status").onchange=render;
 $("prev").onclick=()=>{if(!busy&&page){page--;load();}};
 $("next").onclick=()=>{if(!busy&&more){page++;load();}};
 load();
})();
