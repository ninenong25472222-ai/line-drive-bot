"use strict";
const {supabaseApiKeyHeaders}=require("./bookingLifecycleService");
const text=x=>String(x||"").replace(/[\r\n\u0000-\u001f]/g," ").slice(0,90);
const valid=id=>/^[\w-]{10,150}$/.test(id||"");
function format(receipts,bookings){
    const counts={saved:0,duplicate:0,pending:0,legacy:0};
    const items=receipts.map(r=>{
        const candidates=bookings.filter(b=>b.drive_file_id===r.storage_drive_id);
        const b=candidates.length===1?candidates[0]:{};
        const kind=r.state!=="processed"||r.storage_outcome==="sync_pending"?"pending":
            ["saved","duplicate"].includes(r.storage_outcome)&&candidates.length===1?r.storage_outcome:"legacy";
        counts[kind]++;
        const date=(d,t)=>/^\d{4}-\d{2}-\d{2}$/.test(d||"")?d.split("-").reverse().join("/")+" "+text(t):"ยังไม่ทราบ";
        const title={saved:"✅ ใหม่",duplicate:"♻️ ซ้ำ — ไม่เพิ่มรายการ",pending:"⏳ ค้าง/รอตรวจ",legacy:"📁 ประวัติเดิม — ไม่ทราบใหม่/ซ้ำ"}[kind];
        return title+"\n"+(text(b.customer_name)||"ยังไม่ทราบชื่อผู้เช่า")+
            "\nรับ "+date(b.pickup_date,b.pickup_time)+" → คืน "+date(b.return_date,b.return_time)+
            "\n"+text(r.file_name)+(valid(b.drive_file_id)?"\nhttps://drive.google.com/file/d/"+b.drive_file_id+"/view":"\nยังไม่มีลิงก์ที่ยืนยัน");
    });
    let body="",shown=0;
    for(const item of items){if(body.length+item.length>4300)break;body+="\n\n"+item;shown++;}
    return "📥 การรับไฟล์ล่าสุด "+receipts.length+" รายการ (สูงสุด 12)"+
        "\nใหม่ "+counts.saved+" · ซ้ำ "+counts.duplicate+" · ค้าง "+counts.pending+" · ประวัติเดิม "+counts.legacy+
        body+(shown<items.length?"\n\nอีก "+(items.length-shown)+" รายการ ดูในเว็บ":"");
}
async function latest(env,request=fetch){
    const base=String(env.RENTALPRO_SUPABASE_URL||"").replace(/\/$/,"");
    if(!base||!env.RENTALPRO_SUPABASE_SERVICE_ROLE_KEY)throw Error("no_database");
    async function get(table,query){
        const res=await request(base+"/rest/v1/"+table+"?"+new URLSearchParams(query),{
            headers:supabaseApiKeyHeaders(env.RENTALPRO_SUPABASE_SERVICE_ROLE_KEY),
            redirect:"error",signal:AbortSignal.timeout(6500)
        });
        if(!res.ok)throw Error("receipt_report_unavailable");
        const data=await res.json();if(!Array.isArray(data))throw Error("bad_rows");return data;
    }
    const receipts=await get("line_event_receipts",{select:"event_id,file_name,state,storage_outcome,storage_drive_id,created_at",
        message_id:"match.^(kv|v1):",order:"created_at.desc,event_id.desc",limit:"12"});
    if(!receipts.length)return "ยังไม่พบประวัติรับไฟล์";
    const ids=[...new Set(receipts.map(r=>r.storage_drive_id).filter(valid))];
    const bookings=ids.length?await get("rental_bookings",{
        select:"drive_file_id,customer_name,pickup_date,pickup_time,return_date,return_time",
        drive_file_id:"in.("+ids.join(",")+")",deletion_status:"in.(active,restored)",limit:"100"
    }):[];
    return format(receipts,bookings);
}
module.exports={latest,format};
