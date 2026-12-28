'use strict';
const Cloud = (() => {
  const {url='', publishableKey:key=''} = window.NEWSORA || {};
  const host = url.replace(/\/+$/,'');
  const enabled = !!(host || key);
  const headers = {apikey:key};
  if(key.startsWith('eyJ'))headers.Authorization='Bearer '+key;
  let session=null;
  async function request(path,options={},user=false){
    if(!enabled)throw Error('অ্যাডমিন চালু করতে প্রথমে Supabase সংযোগ দিন।');
    if(!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(host)||(!key.startsWith('sb_publishable_')&&!key.startsWith('eyJ')))throw Error('প্রকল্পের ঠিকানা ও Publishable key যাচাই করুন।');
    const h={...headers,...options.headers};
    if(user){
      if(!session)throw Error('লগইন করুন।');
      if(session.expires_at*1000 < Date.now()+60000){
        session=await request('/auth/v1/token?grant_type=refresh_token',{method:'POST',body:{refresh_token:session.refresh_token}});
      }
      h.Authorization='Bearer '+session.access_token;
    }
    const init={...options,headers:h,cache:'no-store',signal:AbortSignal.timeout(15000)};
    if(init.body && !(init.body instanceof Blob)){h['Content-Type']='application/json';init.body=JSON.stringify(options.body)}
    const r=await fetch(host+path,init);
    if(!r.ok){
      const reason=await r.json().catch(()=>({}));
      if(r.status===409)throw Error('এই স্লাগ ইতিমধ্যে ব্যবহার করা হয়েছে। আরেকটি দিন।');
      if(r.status===401||r.status===403||reason.error_code==='invalid_credentials')throw Error('অনুমতি নেই। ইমেইল, পাসওয়ার্ড ও অ্যাডমিনের অনুমতি যাচাই করুন।');
      if(r.status===429)throw Error('অল্প সময়ে অনেক অনুরোধ এসেছে। একটু পর আবার চেষ্টা করুন।');
      throw Error('তথ্য সংরক্ষণ বা পড়া যায়নি। সেটআপ ও ফরম দেখুন। ('+r.status+')');
    }
    return r.status===204?null:r.json();
  }
  const table='/rest/v1/newsora_content';
  async function list(admin=false){
    const rows=[];
    for(let offset=0;;){
      const batch=await request(table+'?select=*&order=publish_at.desc,id.asc&limit=200&offset='+offset,{},admin);
      rows.push(...batch);offset+=batch.length;if(batch.length<200)return rows;
    }
  }
  async function login(email,password){
    session=await request('/auth/v1/token?grant_type=password',{method:'POST',body:{email,password}});
    try{
      if(await request('/rest/v1/rpc/newsora_is_editor',{method:'POST',body:{}},true)!==true)throw Error('এই অ্যাকাউন্টের সম্পাদনার অনুমতি নেই।');
      return await list(true);
    }catch(e){session=null;throw e}
  }
  async function logout(){
    if(session)await request('/auth/v1/logout?scope=local',{method:'POST'},true).catch(()=>{});
    session=null;
  }
  async function write(row,del=false){
    const existing=row.version!==undefined;
    const path=table+(existing?'?id=eq.'+encodeURIComponent(row.id)+'&version=eq.'+Number(row.version):'');
    const {version,updated_at,...body}=row;
    const result=await request(path,{method:del?'DELETE':existing?'PATCH':'POST',headers:{Prefer:'return=representation'},body:del?undefined:body},true);
    if(!result?.length)throw Error('লেখাটি অন্য ট্যাবে পরিবর্তন হয়েছে। লেখার কপি রেখে আবার লগইন করুন।');
    return result[0];
  }
  async function upload(blob){
    const path=crypto.randomUUID()+'.webp';
    await request('/storage/v1/object/newsora-images/'+path,{method:'POST',body:blob,headers:{'Content-Type':'image/webp'}},true);
    return path;
  }
  async function pictures(rows,admin=false){
    const paths=[...new Set(rows.map(r=>r.data.picture).filter(k=>/^[a-f0-9-]{36}\.webp$/.test(k)))];
    if(!paths.length)return {};
    const result=await request('/storage/v1/object/sign/newsora-images',{method:'POST',body:{paths,expiresIn:3600}},admin);
    const out={};
    for(const item of result)if(item.signedURL?.startsWith('/object/sign/'))out[item.path]=host+'/storage/v1'+item.signedURL;
    return out;
  }
  return {enabled,list,login,logout,write,upload,pictures};
})();
