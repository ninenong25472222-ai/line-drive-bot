import {adminToken,forward,json,options,renderRead} from "../_shared.js";
export async function onRequest({request,env}){
 if(request.method==="OPTIONS")return options();
 if(request.method!=="GET")return json({error:"Method not allowed"},405);
 const token=adminToken(request);
 if(!token)return json({error:"กรุณาล็อกอินผู้ดูแล"},403);
 const params=new URL(request.url).searchParams;
 const q=new URLSearchParams({page:params.get("page")||"0",day:params.get("day")||""});
 const base=String(env.RENDER_BOT_URL||"https://line-drive-bot-1.onrender.com").replace(/\/$/,"");
 try{return forward(await renderRead(base+"/admin/upload-history?"+q,token));}
 catch{return json({error:"เซิร์ฟเวอร์ยังไม่พร้อม กรุณาลองใหม่"},502);}
}
