const {test}=require("node:test"),assert=require("node:assert/strict");
const {register}=require("../services/uploadHistory");
test("history browser script parses",()=>{
 new (require("node:vm").Script)(require("node:fs").readFileSync(require.resolve("../web/assets/upload-history.js"),"utf8"));
});
const env={RENTALPRO_SUPABASE_URL:"https://example.invalid",SUPABASE_ANON_KEY:"anon",RENTALPRO_SUPABASE_SERVICE_ROLE_KEY:"secret"};
async function invoke(token,query,fetcher){
 let handler;register({get:(path,h)=>{assert.equal(path,"/admin/upload-history");handler=h;}},env,fetcher);
 const res={code:200,set(k,v){assert.equal(v,"private, no-store");},status(c){this.code=c;return this;},json(data){this.data=data;return this;}};
 await handler({get:()=>token,query},res);return res;
}
test("history denies unauthenticated reads without querying data",async()=>{
 const r=await invoke("",{},()=>{throw Error("must not call");});assert.equal(r.code,403);
 const denied=await invoke("wrong",{},async()=>({ok:false,status:403}));assert.equal(denied.code,403);
});
test("history uses bounded paging after authorization, Thailand day filter",async()=>{
 let calls=0;
 const r=await invoke("admin",{page:"2",day:"2026-12-30"},async(url,opts)=>{
  calls++;if(calls===1){assert.match(url,/rental-admin\/settings$/);return {ok:true};}
  const u=new URL(url);assert.equal(u.searchParams.get("limit"),"51");assert.equal(u.searchParams.get("offset"),"100");
  assert.match(u.searchParams.get("and"),/2026-12-30T17:00:00.000Z/);
  assert.ok(!u.searchParams.get("select").includes("message_id"));
  return {ok:true,json:async()=>Array(51).fill({file_name:"demo.pdf"})};
 });
 assert.equal(r.code,200);assert.equal(r.data.rows.length,50);assert.equal(r.data.hasMore,true);
});
test("invalid page and upstream error do not expose credentials",async()=>{
 assert.equal((await invoke("admin",{page:"-1"},async()=>({ok:true}))).code,400);
 const r=await invoke("admin",{},async()=>{throw Error("secret");});assert.equal(r.code,502);assert.ok(!JSON.stringify(r).includes("secret"));
});
test("matches only unique active Drive IDs, never filenames",async()=>{
 const ids=["aaaaaaaaaaa","bbbbbbbbbbb","ccccccccccc",null];
 const r=await invoke("admin",{},async url=>({ok:true,json:async()=>url.includes("rental_bookings")?
 [ids[0],ids[1],ids[1]].map(drive_file_id=>({drive_file_id,customer_name:"Demo"})):
 ids.map(storage_drive_id=>({storage_drive_id,file_name:"same.pdf"}))}));
 assert.deepEqual(r.data.rows.map(x=>x.webStatus),["matched","multiple","missing","unlinked"]);
 assert.equal(r.data.rows.filter(x=>x.booking).length,1);
});
