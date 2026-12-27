"use strict";
const crypto = require("node:crypto");
const { supabaseApiKeyHeaders } = require("./bookingLifecycleService");
const { blockedGroups } = require("./lineRouting");
const thaiTime = ms => new Date(ms + 7*3600000).toISOString();
const clean = x => Array.from(String(x || "").replace(/[\s\u0000-\u001f]+/g," ").trim()).slice(0,70).join("");
function destination(env) {
    const id = String(env.DESTINATION_GROUP_ID || "").trim();
    return /^C[a-f0-9]{32}$/.test(id) && !blockedGroups(env).has(id.toLowerCase()) ? id : "";
}
async function rows(env, query) {
    const url = (env.RENTALPRO_SUPABASE_URL || "").replace(/\/$/,"");
    const key = env.RENTALPRO_SUPABASE_SERVICE_ROLE_KEY;
    if (!key || !url) throw Error("no_database");
    const params = new URLSearchParams({
        duplicate_of:"is.null", deletion_status:"in.(active,restored)", rental_status:"neq.cancelled",
        status:"not.in.(ยกเลิก,ผิดพลาด)", ...query
    });
    const res = await fetch(url + "/rest/v1/rental_bookings?" + params,{
        headers:supabaseApiKeyHeaders(key), redirect:"error",signal:AbortSignal.timeout(6500)
    });
    if (!res.ok) throw Error("query_" + res.status);
    const data = await res.json();
    if (!Array.isArray(data)) throw Error("bad_rows");
    return data;
}
function compact(files) {
    const date = d => /^\d{4}-\d{2}-\d{2}$/.test(d) ? d.slice(8)+"/"+d.slice(5,7) : "—";
    const stamp = thaiTime(Date.parse(files[0].created_at));
    const title = "✅ ในเว็บ · ล่าสุด "+date(stamp.slice(0,10))+" "+stamp.slice(11,16);
    const contents = [{type:"text",text:title,weight:"bold",size:"sm"},
        {type:"text",text:"รับ → คืน  ·  แตะรายการเพื่อเปิดไฟล์",size:"xs",color:"#526478"}];
    for(const f of files) {
        const id = f.drive_file_id || String(f.drive_url || "").match(/^https:\/\/drive\.google\.com\/file\/d\/([\w-]+)/)?.[1];
        const link = /^[\w-]{10,150}$/.test(id || "");
        const label = clean(f.booking_no) || clean(f.file_name) || "ไฟล์";
        contents.push({type:"box",layout:"horizontal",paddingAll:"sm",spacing:"sm",
            backgroundColor:"#F2F7FC",cornerRadius:"md",
            ...(link ? {action:{type:"uri",uri:"https://drive.google.com/file/d/"+id+"/view"}} : {}),
            contents:[
                {type:"text",size:"sm",flex:0,text:date(f.pickup_on)+" → "+date(f.return_on)},
                {type:"text",size:"sm",flex:1,text:label,color:"#0867AB"},
                {type:"text",size:"xs",flex:0,text:link?"เปิด ↗":"ไม่มีลิงก์"}
            ]});
    }
    return {type:"flex",altText:title,contents:{type:"bubble",body:{type:"box",layout:"vertical",spacing:"sm",paddingAll:"md",contents}}};
}
async function report(kind, day, env, read = rows) {
    if(kind==="latest" && read===rows) return require("./lineReceiptReport").latest(env);
    const date = day.split("-").reverse().join("/");
    const lines = [];
    if (kind !== "latest") {
        const list = await read(env,{
            select:"pickup_on,return_on,pickup_time,return_time,car,booking_no,company",
            or:"(pickup_on.eq." + day + ",return_on.eq." + day + ")", limit:"1000"
        });
        if (list.length >= 1000) throw Error("too_many_rows");
        lines.push("📅 งานวันที่ " + date);
        for (const [field,title] of [["pickup","🚗 รับรถ"],["return","🔄 คืนรถ"]]) {
            const tasks = list.filter(r => r[field+"_on"] === day).map(r=>{
                const time = clean(r[field+"_time"]).match(/^(\d{1,2})[:.](\d{2})/);
                const clock = time ? time[1].padStart(2,"0")+":"+time[2] : "--:--";
                return clock+" · "+(clean(r.car)||"ไม่ระบุรถ")+" · "+(clean(r.booking_no)||clean(r.company)||"-");
            }).sort();
            lines.push("",title+" "+tasks.length+" งาน",...tasks.slice(0,12));
            if(tasks.length>12) lines.push("อีก "+(tasks.length-12)+" งาน ดูเพิ่มเติมในเว็บ");
        }
    }
    if(kind !== "today") {
        const files = await read(env,{
            source:"eq.LINE",file_name:"not.is.null",select:"file_name,created_at,booking_no,pickup_on,return_on,drive_file_id,drive_url",
            order:"created_at.desc,id.desc",limit:"5",
            ...(kind==="daily"?{created_at:"gte."+day+"T00:00:00+07:00"}:{})
        });
        if(kind==="latest") return files.length ? compact(files) : "ไม่พบไฟล์ LINE ในเว็บ";
        lines.push("","📄 ไฟล์ LINE วันนี้ (ล่าสุดไม่เกิน 5)");
        if(!files.length) lines.push("ไม่พบไฟล์");
        for(const f of files){
            const t = thaiTime(Date.parse(f.created_at));
            lines.push(t.slice(8,10)+"/"+t.slice(5,7)+" "+t.slice(11,16)+" · "+clean(f.file_name)+(f.booking_no?" · "+clean(f.booking_no):""));
        }
    }
    return lines.join("\n").trim().slice(0,4750);
}
async function quota(client) {
    const [max,usage] = await Promise.all([client.getMessageQuota(),client.getMessageQuotaConsumption()]);
    if(max.type==="none") return {left:Infinity,label:"ไม่จำกัด"};
    if(!Number.isInteger(max.value)||!Number.isInteger(usage.totalUsage)) throw Error("quota_unknown");
    const left = Math.max(0,max.value-usage.totalUsage);
    return {left,label:left+"/"+max.value};
}
async function command(event, client, env=process.env, build=report) {
    const to = destination(env);
    if (!to || event?.source?.type!=="group" || event.source.groupId!==to ||
        event.type!=="message" || event.message?.type!=="text" || !event.replyToken || event.mode==="standby") return;
    const name = String(event.message.text || "").trim();
    const kind = name==="งานวันนี้"?"today":name==="เช็กงาน"||name==="เช็คงาน"?"latest":null;
    if (!kind) return;
    if(kind==="latest"){
        const result=await build(kind,thaiTime(Date.now()).slice(0,10),env).catch(()=>"⚠️ โหลดไฟล์ไม่สำเร็จ");
        if(destination(env)!==to) return;
        return client.replyMessage({replyToken:event.replyToken,messages:[typeof result==="string"?{type:"text",text:result}:result]});
    }
    const [text,q] = await Promise.all([
        build(kind,thaiTime(Date.now()).slice(0,10),env).catch(()=>"⚠️ โหลดรายการไม่สำเร็จ กรุณาลองอีกครั้ง"),
        quota(client).catch(()=>null)
    ]);
    if(destination(env)!==to) return;
    await client.replyMessage({replyToken:event.replyToken,messages:[{type:"text",text:text+"\n\nโควตา Push คงเหลือ: "+(q?.label || "ตรวจไม่ได้")}]});
}
function dailyKey(day, to) {
    const h = crypto.createHash("sha256").update("line-summary:"+day+":"+to).digest("hex");
    return [h.slice(0,8),h.slice(8,12),"4"+h.slice(13,16),"a"+h.slice(17,20),h.slice(20,32)].join("-");
}
async function daily(day, client, env=process.env, build=report, pause=ms=>new Promise(r=>setTimeout(r,ms))) {
    const to = destination(env);
    if (!to) throw Error("no_destination");
    const q = await quota(client);
    if (!q.left) return "quota";
    const {count} = await client.getGroupMemberCount(to);
    if(!Number.isInteger(count)||count<1) throw Error("member_count");
    if(q.left<count) return "quota";
    const text = "สรุป 18:00 น.\n"+await build("daily",day,env)+"\n\nโควตาก่อนส่ง: "+q.label+"\nพิมพ์ เช็กงาน หรือ งานวันนี้";
    const key = dailyKey(day,to);
    for(let n=0;n<3;n++){
        if(destination(env)!==to) throw Error("destination_changed");
        try {
            await client.pushMessage({to,messages:[{type:"text",text}]},key);
            return "sent";
        } catch(error) {
            const status=Number(error?.status || error?.response?.status);
            if(status===409 && error.headers?.get?.("x-line-accepted-request-id")) return "sent";
            if(status===429 && /monthly limit|monthly quota/i.test(String(error.body))) return "quota";
            if(n===2 || (status && status<500)) throw error;
            await pause(500*2**n);
        }
    }
}
function authorizedDay(req, env, now) {
    const stamp=req.get("x-report-time")||"", sig=req.get("x-report-signature")||"";
    if(!env.CHANNEL_SECRET||!/^\d{13}$/.test(stamp)||Math.abs(now-Number(stamp))>180000||!/^\w{64}$/.test(sig)) return "";
    const expected=crypto.createHmac("sha256",env.CHANNEL_SECRET).update("line-daily-v1:"+stamp).digest("hex");
    const time=thaiTime(now);
    return time.slice(11,13)==="18" && crypto.timingSafeEqual(Buffer.from(sig),Buffer.from(expected)) ? time.slice(0,10) : "";
}
async function snapshot(req, env=process.env, now=Date.now(), build=report) {
    const stamp=req.get("x-report-time")||"", sig=req.get("x-report-signature")||"";
    if(!env.CHANNEL_SECRET||!/^\d{13}$/.test(stamp)||Math.abs(now-Number(stamp))>120000||!/^[a-f0-9]{64}$/.test(sig)) return null;
    const mac=value=>crypto.createHmac("sha256",env.CHANNEL_SECRET).update(value).digest();
    if(!crypto.timingSafeEqual(mac("line-read-v1:"+stamp),Buffer.from(sig,"hex"))) return null;
    const to=destination(env);
    if(!to) return null;
    const day=thaiTime(now).slice(0,10), tomorrow=thaiTime(now+86400000).slice(0,10);
    const [latest,today,next]=await Promise.all([
        build("latest",day,env),build("today",day,env),build("today",tomorrow,env)
    ]);
    return {at:now,audience:mac("line-group:"+to).toString("hex"),latest,days:{[day]:today,[tomorrow]:next}};
}
function registerReports(app, verify, client) {
    app.post("/line-report-cache",async(req,res)=>{
        res.set("Cache-Control","no-store");
        try {
            const data=await snapshot(req);
            if(!data) return res.sendStatus(403);
            res.json(data);
        } catch { res.sendStatus(503); }
    });
    app.post("/line-commands",verify,async(req,res)=>{
        try {
            await Promise.all(req.body.events.map(event=>command(event,client)));
            res.sendStatus(200);
        } catch(e) {
            console.warn("LINE_COMMAND_FAILED",Number(e?.status)||0);
            res.sendStatus(503);
        }
    });
    app.post("/line-daily",async(req,res)=>{
        const day=authorizedDay(req,process.env,Date.now());
        if(!day) return res.sendStatus(403);
        try {
            const result=await daily(day,client);
            console.log("LINE_DAILY",day,result);
            res.json({day,result});
        } catch(e) {
            console.warn("LINE_DAILY_FAILED",Number(e?.status)||0);
            res.sendStatus(503);
        }
    });
    // Read-only production check. Never call reply or push at startup.
    const to=destination(process.env);
    if(to) Promise.allSettled([
        report("daily",thaiTime(Date.now()).slice(0,10),process.env),
        quota(client),client.getGroupMemberCount(to)
    ]).then(([data,q,group])=>console.log("LINE_REPORT_CHECK",data.status,q.value?.label || "unknown",group.status));
}
module.exports={report,command,daily,authorizedDay,registerReports,destination,snapshot};
