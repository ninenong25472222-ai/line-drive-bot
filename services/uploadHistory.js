"use strict";
const {supabaseApiKeyHeaders}=require("./bookingLifecycleService");
function register(app,env=process.env,request=fetch){
 app.get("/admin/upload-history",async(req,res)=>{
  res.set("Cache-Control","private, no-store");
  const token=String(req.get("x-booking-edit-token")||"").trim();
  if(!token||token.length>200)return res.status(403).json({error:"กรุณาล็อกอินผู้ดูแล"});
  const url=String(env.RENTALPRO_SUPABASE_URL||env.SUPABASE_URL||"").replace(/\/$/,"");
  if(!url||!env.SUPABASE_ANON_KEY||!env.RENTALPRO_SUPABASE_SERVICE_ROLE_KEY)
   return res.status(503).json({error:"ระบบประวัติยังตั้งค่าไม่ครบ"});
  try{
   const allowed=await request(url+"/functions/v1/rental-admin/settings",{
    headers:{...supabaseApiKeyHeaders(env.SUPABASE_ANON_KEY),"x-booking-edit-token":token},
    redirect:"error",signal:AbortSignal.timeout(15000)});
   if(!allowed.ok)return res.status(allowed.status===403?403:502).json({error:"ตรวจสอบสิทธิ์ไม่สำเร็จ"});
   const page=Number(req.query.page||0);
   if(!Number.isInteger(page)||page<0||page>10000)return res.status(400).json({error:"หน้าไม่ถูกต้อง"});
   const q=new URLSearchParams({select:"event_id,file_name,created_at,processed_at,state,storage_outcome,storage_drive_id,attempts",
    message_id:"match.^(kv|v1):",file_name:"not.is.null",order:"created_at.desc,event_id.desc",limit:"51",offset:String(page*50)});
   const day=String(req.query.day||"");
   if(day){
    if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||Number.isNaN(Date.parse(day)))return res.status(400).json({error:"วันที่ไม่ถูกต้อง"});
    const end=new Date(Date.parse(day+"T00:00:00+07:00")+86400000).toISOString();
    q.set("and","(created_at.gte."+day+"T00:00:00+07:00,created_at.lt."+end+")");
   }
   const r=await request(url+"/rest/v1/line_event_receipts?"+q,{
    headers:supabaseApiKeyHeaders(env.RENTALPRO_SUPABASE_SERVICE_ROLE_KEY),redirect:"error",signal:AbortSignal.timeout(15000)});
   if(!r.ok)throw Error("read");
   const data=await r.json();if(!Array.isArray(data))throw Error("data");
   const rows=data.slice(0,50);
   const ids=[...new Set(rows.map(r=>r.storage_drive_id).filter(id=>/^[\w-]{10,150}$/.test(id||"")))];
   let matches=null;
   if(ids.length)try{
    const params=new URLSearchParams({select:"drive_file_id,customer_name,pickup_on,return_on,pickup_time,return_time",
     drive_file_id:"in.("+ids.join(",")+")",deletion_status:"in.(active,restored)",limit:"1000"});
    const result=await request(url+"/rest/v1/rental_bookings?"+params,{
     headers:supabaseApiKeyHeaders(env.RENTALPRO_SUPABASE_SERVICE_ROLE_KEY),redirect:"error",signal:AbortSignal.timeout(12000)});
    if(result.ok){const list=await result.json();if(Array.isArray(list)&&list.length<1000)matches=list;}
   }catch{/* Preserve history when booking lookup is unavailable. */}
   for(const row of rows){
    const found=matches?.filter(b=>b.drive_file_id===row.storage_drive_id);
    row.webStatus=!ids.includes(row.storage_drive_id)?"unlinked":!found?"unknown":found.length===0?"missing":found.length===1?"matched":"multiple";
    if(row.webStatus==="matched")row.booking=found[0];
   }
   return res.json({rows,hasMore:data.length>50,page,checkedAt:new Date().toISOString()});
  }catch{return res.status(502).json({error:"โหลดประวัติไม่สำเร็จ กรุณาลองใหม่"});}
 });
}
module.exports={register};
