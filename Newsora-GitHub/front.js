(function(){
'use strict';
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
'use strict';
const school=['বাংলাদেশ','আন্তর্জাতিক','বাংলা','বিজ্ঞান ও প্রযুক্তি','গণিত ও যুক্তি','ইংরেজি','সাম্প্রতিক','অন্যান্য'];
const strip = value=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
function webURL(value,facebook=false){
 try{
  const u=new URL(value);
  if(u.protocol!=='https:'||u.password||u.username||(facebook&&!/(^|\.)(facebook\.com|fb\.watch|fb\.com)$/.test(u.hostname)))return '';
  u.searchParams.delete('fbclid');return u.href;
 }catch{return ''}
}
const builtImage=n=>/^(parliament|metro|acc|gst|cricket|ai|sundarbans|moon|curzon|survey|ccb|ruet|apply|form|bank|earth|biwta|gsb|bbs|reel[0-4]|news-cover)$/.test(n||'');
const officialDate=iso=>new Date(iso).toLocaleDateString('bn-BD',{day:'numeric',month:'long',year:'numeric',timeZone:'Asia/Dhaka'});
const snippet=t=>String(t||'').split(/\n+/).filter(Boolean).map(strip);
const fingerprint=rows=>rows.map(r=>r.id+':'+r.version+':'+r.updated_at).join('|');
function parseFeed(rows){
 const stories=Object.create(null),photos=Object.create(null),lessons=[],clips=[],subjects=school.slice(0,5);
 for(const r of rows){
  const d=r.data,id=r.id;
  if(!/^[a-z][a-z0-9_-]{0,85}$/.test(id)||!/^[a-z0-9][a-z0-9-]{0,99}$/.test(r.slug)||!d?.title)continue;
  const image=builtImage(d.picture)?d.picture:'news-cover';
  const picture=/^[a-f0-9-]{36}\.webp$/.test(d.picture)?d.picture:'';
  const fb=strip(webURL(d.facebook,true));
  if(r.kind==='video'){
   if(fb)clips.push({id,title:strip(d.title),picture,photo:'/assets/'+image+'.webp',url:fb});continue;
  }
  if(r.kind==='study'){
   const subject=school.includes(d.category)?d.category:'অন্যান্য';
   if(!subjects.includes(subject))subjects.push(subject);
   const n=lessons.length;
   const questions=(d.questions||[]).filter(q=>q.prompt&&Array.isArray(q.options)&&q.options.length===4&&new Set(q.options).size===4&&q.why&&q.options.slice(1).every(a=>q.errors?.[a])).map(q=>({
     id:n,prompt:strip(q.prompt),options:q.options.map(strip),why:strip(q.why),errors:Object.fromEntries(q.options.slice(1).map(a=>[strip(a),strip(q.errors[a])]))
   }));
   lessons.push({id:n,key:id,slug:r.slug,rawTitle:d.title,supplement:d.examNotes,cat:subjects.indexOf(subject),title:strip(d.title),paragraphs:snippet(d.body),urls:[d.url,...(d.extra||[])].map(x=>webURL(x)).filter(Boolean),questions});
   continue;
  }
  const s={id,slug:r.slug,reporter:String(d.author||'').trim(),summary:d.excerpt||d.body||'',picked:d.picked===true,urgent:Date.parse(d.breakingUntil)||0,edited:r.version>1?Date.parse(r.updated_at):0,kind:r.kind,plain:d.title,title:strip(d.title),category:strip(d.category),body:snippet(d.body),tags:strip(d.tags),url:strip(webURL(d.url)),source:strip(d.source),apply:strip(webURL(d.apply)),facebook:fb,picture,originalPhoto:image,featured:!!d.featured,caption:strip(d.caption),date:officialDate(r.publish_at),timestamp:Date.parse(r.publish_at),updated:r.version>1?officialDate(r.updated_at):'',start:d.start,end:d.end,closed:d.closed===true,description:d.description,seo:d.seo,organization:strip(d.organization),eligibility:strip(d.eligibility),excerpt:strip(d.excerpt)};
  stories[id]=s;
  if(webURL(d.credit))photos[id]=strip(webURL(d.credit));
 }
 return {stories,photos,lessons,clips,subjects,version:fingerprint(rows)};
}

// Begin the normal public query while the UI module and quiz dependency load.
const feedCacheKey='newsora.public.v1:'+window.NEWSORA.url;
const cacheLife=120000;
function cachedFeed(){
 try{
  const entry=JSON.parse(sessionStorage.getItem(feedCacheKey));
  const age=Date.now()-entry.time;
  if(age>=0&&age<cacheLife&&Array.isArray(entry.rows)&&entry.rows.every(r=>r.state==='published'&&/^[a-z0-9-]+$/.test(r.slug)))return entry;
  sessionStorage.removeItem(feedCacheKey);
 }catch{}
}
function storeFeed(rows){
 try{
  if(rows.every(r=>r.state==='published'))sessionStorage.setItem(feedCacheKey,JSON.stringify({time:Date.now(),rows}));
 }catch{}
}
const firstQuery=Cloud.list().catch(()=>null);
const DAY=86400000,offset=21600000;
const dayAt=time=>Math.floor((time+offset)/DAY);
function shuffled(list,seed){
 const out=list.slice();
 for(let k=out.length-1;k>0;k--){
  seed=(Math.imul(1664525,seed)+1013904223)>>>0;
  const index=Math.floor(seed/4294967296*(k+1));
  [out[k],out[index]]=[out[index],out[k]]
 }
 return out
}
function dailySet(day,lessons){
 // The subject cycle and question offsets advance independently. Keep each day's prompts unique.
 const categories=[...new Set(lessons.map(l=>l.cat))].sort((a,b)=>a-b);
 const slots=categories.map(cat=>{
   const list=lessons.filter(l=>l.cat===cat);
   const pool=[];
   for(let j=0;list.some(l=>l.questions.length>j);j++)for(const lesson of list)if(lesson.questions[j])pool.push(lesson.questions[j]);
   return pool
 }).filter(q=>q.length);
 if(!slots.length)return [];
 const selected=[],seen=new Set();
 const total=slots.reduce((s,p)=>s+p.length,0);
 for(let k=0;k<Math.max(...slots.map(p=>p.length))*slots.length&&selected.length<Math.min(10,total);k++){
   const serial=day*10+k,slot=serial%slots.length,group=slots[slot];
   const q=group[(Math.floor(serial/slots.length)+slot)%group.length];
   if(seen.has(q.prompt))continue;
   seen.add(q.prompt);
   const options=shuffled(q.options,Math.imul(day,67231)+k*177013);
   selected.push({...q,options,correct:options.indexOf(q.options[0])})
 }
 return shuffled(selected,Math.imul(day,1341351))
}
'use strict';
const $=s=>document.querySelector(s), $$=s=>Array.from(document.querySelectorAll(s));
const paths={
 search:'<circle cx="10.75" cy="10.75" r="7.6"/><path d="m16.5 16.5 5 5"/>',
 bookmark:'<path d="M6 3h12a1 1 0 0 1 1 1v17l-7-4.6L5 21V4a1 1 0 0 1 1-1Z"/>',
 fb:'<path fill="currentColor" stroke="none" d="M12 1A11 11 0 0 0 10.3 22.87V15H7.5v-3.2h2.8V9.4c0-2.8 1.6-4.4 4.1-4.4 1.2 0 2.4.24 2.4.24v2.7h-1.53c-1.36 0-1.78.84-1.78 1.7v2.16h3.09L16.1 15h-2.61v7.9A11 11 0 0 0 12 1"/>',
 menu:'<path d="M3 6h18M3 12h18M3 18h18"/>',close:'<path d="m5 5 14 14M19 5 5 19"/>',
 trend:'<path d="m2 18 7-7 4 4 9-10m-7 0h7v7"/>', 
 radio:'<circle cx="12" cy="12" r="2.3" fill="currentColor" stroke="none"/><path d="M7.9 7.8a6 6 0 0 0 0 8.4M16.1 7.8a6 6 0 0 1 0 8.4M5 5a10 10 0 0 0 0 14M19 5a10 10 0 0 1 0 14"/>',
 pause:'<path stroke-width="3" d="M8 5v14m8-14v14"/>',
 play:'<path d="M6 4 20 12 6 20Z" fill="currentColor"/>',
 video:'<rect x="1.7" y="4" width="20.6" height="16" rx="4"/><path d="m10 9 5 3-5 3Z" fill="currentColor"/>',
 clock:'<circle cx="12" cy="12" r="9.5"/><path d="M12 6v6l3.5 2"/>',
 calendar:'<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18"/>',
 left:'<path d="m15 5-7 7 7 7"/>',right:'<path d="m9 5 7 7-7 7"/>',down:'<path d="m5 9 7 7 7-7"/>',up:'<path d="m5 15 7-7 7 7"/>',
 link:'<path d="m10 13 4-4m-3-2 3-3a4.4 4.4 0 1 1 6 6l-3 3m-4 4-3 3a4.4 4.4 0 1 1-6-6l3-3"/>'
};
const icon=n=>'<svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round">'+paths[n]+'</svg>';
$$('[data-icon]').forEach(e=>e.innerHTML=icon(e.dataset.icon));
const bn=n=>n.toLocaleString('bn-BD');
let stories,photos,clips,lessons,subjects,version,all,posted,ticker,group,trends,picks,filterNames,jobs,bank;
const menu=$('#menu'),navPanel=$('#nav');
const menuLayout=matchMedia('(max-width:1020px)');
menu.innerHTML=icon('menu')+icon('close');
function toggleMenu(open){
 if(navPanel.classList.contains('open')===open)return;
 navPanel.classList.toggle('open',open);
 menu.setAttribute('aria-expanded',String(open));
 menu.setAttribute('aria-label',open?'মেনু বন্ধ করুন':'মেনু');
}
menu.addEventListener('click',e=>{
 const open=!navPanel.classList.contains('open');
 toggleMenu(open);
 if(open && e.detail===0)navPanel.querySelector('a').focus({preventScroll:true});
});
document.addEventListener('click',e=>{
 if(!navPanel.classList.contains('open'))return;
 const path=e.composedPath();
 if(path.includes(menu))return;
 if(!path.includes(navPanel)||e.target.closest('a'))toggleMenu(false);
});
menuLayout.addEventListener('change',()=>toggleMenu(false));
document.addEventListener('focusin',e=>{
 if(!navPanel.contains(e.target)&&!menu.contains(e.target))toggleMenu(false)
});
const navigation=Array.from(navPanel.children);
const sections=navigation.map(a=>document.getElementById(a.hash.slice(1)));
let previousSection=-1,highlightPending=false;
function highlight(){
 highlightPending=false;
 let current=0;
 if(window.scrollY+innerHeight>=document.documentElement.scrollHeight-5)current=sections.length-1;
 else for(let i=1;i<sections.length;i++){
  if(sections[i].getBoundingClientRect().top>150)break;
  current=i;
 }
 if(current===previousSection)return;
 if(previousSection===-1)navigation[0]?.classList.remove('active');
 navigation[previousSection]?.classList.remove('active');
 navigation[current].classList.add('active');
 previousSection=current;
}
function scheduleHighlight(){
 if(highlightPending)return;
 highlightPending=true;requestAnimationFrame(highlight);
}
window.addEventListener('scroll',scheduleHighlight,{passive:true});
window.addEventListener('resize',scheduleHighlight,{passive:true});
const ordered=(ids,priority=[],fallback=all)=>[...new Set([...priority,...ids,...fallback])].filter(id=>stories[id]);
const core='acc ai apply ccb cricket curzon form gst metro moon parliament ruet sundarbans survey biwta bbs gsb earth bank'.split(' ');
let externalNews=[],latestLoaded=false,tickerTimer,lastMarkup='';
const todayAt=ms=>Math.floor((ms+21600000)/86400000);
function renderTicker(){
 const now=Date.now(),today=todayAt(now);
 const local=all.filter(id=>stories[id].timestamp&&(!core.includes(id)||stories[id].updated||id==='bank')).map(id=>({title:stories[id].title,ts:stories[id].timestamp,source:'Newsora',id}));
 const fresh=[...local,...externalNews].filter(h=>h.ts<=now&&todayAt(h.ts)===today).sort((a,b)=>b.ts-a.ts);
 let own=fresh.filter(h=>h.source==='Newsora').slice(0,4),others=fresh.filter(h=>h.source!=='Newsora').slice(0,8);
 const picked=[...own,...others].sort((a,b)=>b.ts-a.ts),seen=new Set();
 let headlines='';
 for(const h of picked){
  const title=h.id?h.title:escapeHTML(h.title);
  const normalized=title.replace(/[\s।,.!?]/g,'');
  if(seen.has(normalized))continue;
  seen.add(normalized);
  const target=h.id?'href="/news/'+stories[h.id].slug+'"':'target="_blank" rel="noopener noreferrer" href="'+escapeHTML(h.url)+'"';
  headlines+='<a '+target+'>'+title+'<small>'+escapeHTML(h.source)+' · '+new Date(h.ts).toLocaleTimeString('bn-BD',{hour:'2-digit',minute:'2-digit',hour12:false,timeZone:'Asia/Dhaka'})+'</small></a>';
 }
 const label=$('.ticker b');
 const extras=latestLoaded&&seen.size<3?ticker.filter(id=>{
  const s=stories[id];return s&&!seen.has(s.title.replace(/[\s।,.!?]/g,''))&&(!s.end||now<Date.parse(s.end));
 }).slice(0,5).map(id=>'<a href="/news/'+stories[id].slug+'">'+stories[id].title+'<small>'+stories[id].category+' · নির্বাচিত</small></a>').join(''):'';
 const urgent=breaking();$('.ticker').classList.toggle('flash',!!urgent);
 const markup=urgent||(headlines+extras)||(latestLoaded?'নতুন খবরের জন্য সঙ্গে থাকুন':'শিরোনাম আসছে…');
 if(markup!==lastMarkup||label.dataset.live!==String(!!urgent)){
  label.dataset.live=String(!!urgent);
  lastMarkup=markup;
  label.innerHTML=icon('radio')+(urgent?'ব্রেকিং':headlines?'সর্বশেষ':'শিরোনাম');
  setContent($('#tape'),'<div>'+markup+(latestLoaded?markup.replaceAll('<a ','<a aria-hidden="true" tabindex="-1" '):'')+'</div>');
  $('#tape').firstElementChild.style.animationDuration=Math.max(35,($('#tape').textContent.length/2)*.21)+'s';
 }
 clearTimeout(tickerTimer);tickerTimer=setTimeout(renderTicker,(today+1)*86400000-21600000-now+150);
}
async function loadLatest(){
 if(!window.NEWSORA.rss){latestLoaded=true;renderTicker();return}
 try{
  const res=await fetch('/api/latest',{signal:AbortSignal.timeout(7500)});
  if(res.ok){const data=await res.json();if(Array.isArray(data.items))externalNews=data.items.filter(h=>webURL(h.url))}
 }catch{}
 latestLoaded=true;renderTicker()
}

setInterval(()=>{if(all&&!document.hidden){loadLatest();}},300000);
document.addEventListener('visibilitychange',()=>{if(all&&!document.hidden){renderTicker();loadLatest()}});

$('#pause').onclick=()=>{const stop=$('#tape').classList.toggle('paused');$('#pause').innerHTML=icon(stop?'play':'pause');$('#pause').setAttribute('aria-label',stop?'শিরোনাম চালু করুন':'শিরোনাম থামান')};
if('IntersectionObserver' in window){
 const watchTape=new IntersectionObserver(([entry])=>$('#tape').classList.toggle('offscreen',!entry.isIntersecting));
 watchTape.observe($('#tape'));
}
let saved=new Set(),persist=true;
function restoreSaved(){
try{saved=new Set(JSON.parse(localStorage.getItem('newsora-saved')||'[]').filter(id=>all.includes(id)||lessons.some(l=>l.key===id)))}catch{persist=false}
}
const readTime=s=>bn(Math.max(1,Math.ceil(s.body.join(' ').split(/\s+/).length/140)))+' মিনিটে পড়ুন';
const meta=s=>'<span class="meta">'+icon('clock')+readTime(s)+'</span>';
const oldTag=s=>'<span class="tagline"><span class="topic">'+s.category+'</span><em></em>'+readTime(s)+'</span>';
const tagline=s=>s.timestamp&&Date.now()-s.timestamp<604800000?'<span class="tagline"><span class="topic">'+s.category+'</span><em></em>'+timeLabel(s)+'</span>':oldTag(s);
const widths={parliament:1480,acc:1200,metro:966,gst:900,cricket:1012,ai:1480,curzon:1480,sundarbans:1280,moon:960,survey:1467,ccb:1000,ruet:1200,form:1408,apply:1480};
function image(id,c='',lazy=true,slot='card'){
 const entry=stories[id];
 if(entry?.picture)return '<img class="'+c+'" alt="" '+photoAttrs(entry.picture,c==='detail')+' decoding="async" '+(lazy?'loading="lazy"':'fetchpriority="high"')+'>';
 if(entry?.originalPhoto)id=entry.originalPhoto;
 const src='/assets/'+id+'.webp';
 let attrs='';
 if(widths[id]){
  const sizes=c.startsWith('cover')?'(max-width:800px) 100vw, (max-width:1150px) 64vw, (max-width:1440px) 60vw, 850px':
    c==='detail'?'(max-width:700px) 92vw, 650px':
    slot==='thumb'?'(max-width:520px) 30vw, 150px':
    '(max-width:800px) 92vw, (max-width:1020px) 46vw, (max-width:1440px) 30vw, 410px';
  attrs=' srcset="/assets/small/'+id+'.webp 320w, /assets/small/wide-'+id+'.webp 640w, '+src+' '+widths[id]+'w" sizes="'+sizes+'"';
 }
 return '<img class="'+c+'" src="'+src+'"'+attrs+' alt="" decoding="async" '+(lazy?'loading="lazy"':'fetchpriority="high"')+'>';
}
let pos=0;
const lead=$('#lead');
function slide(n,focus){
 if(!group)return;
 if(!group.length){lead.innerHTML='<div class="empty-cover">NEWSORA</div>';return}
 pos=(n+group.length)%group.length;
 const id=group[pos],s=stories[id];
 setContent(lead,'<a href="/news/'+stories[id].slug+'" class="hero">'+image(id,'cover '+id,false)+'<img class="stamp" src="/assets/newsora.png" alt="Newsora"><span class="tag">'+s.category+'</span><h1>'+s.title+'</h1><span class="meta">'+icon('calendar')+(s.date||'২৭ ডিসেম্বর ২০২৬')+'<em></em>'+icon('clock')+readTime(s)+'</span></a><div class="controls"><div class="dots">'+group.map((key,i)=>'<button data-slide="'+i+'" aria-label="'+stories[key].title+'" class="'+(i===pos?'on':'')+'" aria-pressed="'+(i===pos)+'"></button>').join('')+'</div><button class="icon" id="prev" aria-label="আগের খবর">'+icon('left')+'</button><button class="icon" id="next" aria-label="পরের খবর">'+icon('right')+'</button></div>');
 if(focus)$(focus)?.focus({preventScroll:true});
}
lead.onclick=e=>{
 let b=e.target.closest('button');if(!b)return;
 slide(b.id==='prev'?pos-1:b.id==='next'?pos+1:Number(b.dataset.slide),e.detail?null:b.id?'#'+b.id:'.dots .on')
};
lead.onkeydown=e=>{if(['ArrowRight','ArrowLeft'].includes(e.key)){e.preventDefault();slide(pos+(e.key==='ArrowRight'?1:-1),'.dots .on')}};
let startX=0;
lead.ontouchstart=e=>startX=e.touches[0].clientX;
lead.ontouchend=e=>{let dx=e.changedTouches[0].clientX-startX;if(Math.abs(dx)>55)slide(pos+(dx<0?1:-1))};
function mini(id){
 const s=stories[id];
 return '<a class="mini" href="/news/'+stories[id].slug+'"><span class="thumb">'+image(id,'',true,'thumb')+'</span><span class="copy">'+tagline(s)+'<strong>'+s.title+'</strong></span></a>'
}
function status(s){
 if(s.closed)return 'আবেদন শেষ';if(!s.end)return 'চাকরির খবর';
 const now=Date.now();
 if(s.closed||now>Date.parse(s.end))return 'আবেদন শেষ';
 let soon=now<Date.parse(s.start);
 return (soon?'আবেদন শুরু ':'শেষ সময় ')+new Date(soon?s.start:s.end).toLocaleDateString('bn-BD',{day:'numeric',month:'long',year:'numeric',timeZone:'Asia/Dhaka'});
}
function card(id){
 const s=stories[id],href='/news/'+s.slug;
 return '<article class="card"><a aria-label="'+s.title+'" class="visual" href="'+href+'">'+image(id)+'</a><button class="icon save" data-save="'+id+'" aria-label="সংরক্ষণ করুন">'+icon('bookmark')+'</button>'+(s.category==='চাকরি'?'<span class="tagline"><span class="topic">'+status(s)+'</span></span>':tagline(s))+'<h3><a href="'+href+'">'+s.title+'</a></h3></article>'
}
let selected='সব',extended=false;
function refresh(){
 const items=picks.filter(id=>selected==='সব'||(selected==='সম্পাদকের পছন্দ'&&stories[id].picked)||stories[id].category===selected||(selected==='বাংলাদেশ'&&['curzon','sundarbans'].includes(id))||(selected==='শিক্ষা'&&id==='curzon'));
 setContent($('#filters'),filterNames.map(k=>'<button '+(k==='সম্পাদকের পছন্দ'?'data-picked="" ':'')+'aria-pressed="'+(k===selected)+'" class="'+(k===selected?'on':'')+'">'+k+'</button>').join(''));
 setContent($('#grid'),items.slice(0,extended?items.length:4).map(card).join(''));
 $('#expand').hidden=items.length<=4;scheduleHighlight();
 $('#expand').innerHTML=extended?'কম দেখুন '+icon('up'):'আরও দেখুন '+icon('down');
 syncSaved();
}
$('#filters').onclick=e=>{const b=e.target.closest('button');if(b){selected=b.textContent;extended=false;refresh();$('#filters .on').focus({preventScroll:true});$('#filters .on').scrollIntoView({block:'nearest',inline:'nearest'})}};
$('#expand').onclick=()=>{extended=!extended;refresh();if(!extended)$('#news').scrollIntoView()};
let moreJobs=false;
$('#moreJobs').onclick=()=>{moreJobs=!moreJobs;jobCards();if(!moreJobs)$('#jobs').scrollIntoView()};
function jobCards(){
 const live=jobs.filter(k=>!stories[k].closed&&(!stories[k].end||Date.now()<=Date.parse(stories[k].end)));
 const older=jobs.filter(k=>!live.includes(k));
 $('#moreJobs').hidden=live.length<=3;
 $('#moreJobs').innerHTML=moreJobs?'কম দেখুন '+icon('up'):'আরও চাকরি দেখুন '+icon('down');
 $('#jobsGrid').innerHTML=live.slice(0,moreJobs?live.length:3).map(card).join('')||'<p class="quiet">এই মুহূর্তে চলমান বিজ্ঞপ্তি নেই। <a class="topic" href="https://alljobs.teletalk.com.bd/" target="_blank" rel="noopener">টেলিটকে চাকরি দেখুন</a></p>';
 $('#oldJobs').hidden=!older.length;
 $('#expiredGrid').innerHTML=older.map(card).join('');
 syncSaved();
}
let previousTime=Date.now();setInterval(()=>{
 const now=Date.now();
 if(jobs?.some(k=>['start','end'].some(t=>{const ms=Date.parse(stories[k][t]);return ms>previousTime&&ms<=now})))jobCards();
 previousTime=now;
},15000);
function syncSaved(){
 $('#saved').classList.toggle('has',saved.size>0);
 $$('[data-save]').forEach(b=>{let on=saved.has(b.dataset.save);b.classList.toggle('marked',on);b.setAttribute('aria-pressed',on);b.setAttribute('aria-label',on?'সংরক্ষণ থেকে সরান':'সংরক্ষণ করুন');if(b.querySelector('span'))b.querySelector('span').textContent=on?'সংরক্ষিত':'সংরক্ষণ করুন'})
}

const reel=(v,small=false)=>'<a class="'+(small?'mini':'reel')+'" target="_blank" rel="noopener" aria-label="ফেসবুকে দেখুন — '+v.title+'" href="'+v.url+'">'+(small?'<span class="thumb">':'')+'<img '+(v.picture?photoAttrs(v.picture):'src="'+v.photo+'"')+' loading="lazy" alt="">'+(small?'</span><span>ভিডিও · '+v.title+'</span>':'<i>'+icon('play')+'</i>')+'</a>';
const modal=$('#modal'),box=$('#content');
let previous=null,lastList=null,toastTimer,origin='';
function toast(msg){
 const t=$('#toast');(modal.open?modal:document.body).append(t);
 t.textContent=msg;clearTimeout(toastTimer);toastTimer=setTimeout(()=>t.textContent='',1900)
}
function show(title,html,back=false){
 modal.classList.remove('reading');cleanSEO();$('#dialogTitle').textContent=title;$('#back').hidden=!back;box.innerHTML=html;
 if(!modal.open)modal.showModal();modal.scrollTop=0;$('#close').focus({preventScroll:true});syncSaved()
}
const empty='<p>কোনো লেখা পাওয়া যায়নি। অন্য শব্দ দিয়ে খুঁজুন।</p>';
function list(kind,term=''){
 if(!all)return;
 lastList={kind,term};
 if(kind==='search'){
  show('নিউজোরায় খুঁজুন','<input type="search" autocomplete="off" aria-label="অনুসন্ধান" placeholder="খবর, চাকরি বা বিষয় খুঁজুন…"><div id="results"></div>');
  let input=$('#content input');input.value=term;input.focus();
  input.oninput=()=>{
   lastList.term=input.value;
   const norm=v=>v.toLowerCase().normalize('NFC').replace(/[‌‍]/g,'');
   const query=norm(input.value).trim().split(/\s+/);
   const match=t=>{const normalized=norm(t);return query.every(w=>normalized.includes(w))};
   let found=all.filter(k=>{const s=stories[k];return match([s.title,s.category,s.tags,...s.body].join(' '))});
   const foundClips=clips.filter(v=>match('ভিডিও রিলস '+v.title)).map(v=>reel(v,true)).join('');
   const foundLessons=lessons.filter(l=>match([l.title,subjects[l.cat],...l.paragraphs].join(' '))).map(l=>topic(l.id)).join('');
   $('#results').innerHTML=(found.map(mini).join('')+foundLessons+foundClips)||empty;
  };input.oninput();return
 }
 if(kind==='about')return show('আমাদের সম্পর্কে','<p>নিউজোরা ঢাকাভিত্তিক বাংলা সংবাদ ও তথ্যের প্ল্যাটফর্ম। এখানে পাবেন খবরের সংক্ষিপ্ত ব্যাখ্যা, চাকরির বিজ্ঞপ্তি, আবেদনের ধাপ এবং পরীক্ষার প্রস্তুতির জন্য সাধারণ জ্ঞান।</p><p>খবরের শেষে মূল সূত্র দেওয়া আছে। কোনো তথ্য সংশোধনের প্রয়োজন হলে লেখার লিংকসহ আমাদের জানান।</p><a class="topic" href="mailto:newsora.contact@gmail.com">newsora.contact@gmail.com</a>');
 const ids=kind==='saved'?[...saved].filter(id=>stories[id]).reverse():['আলোচিত','সর্বশেষ'].includes(kind)?railItems(kind):all.filter(id=>stories[id].category==='আবেদন গাইড'||id==='gst');
 show(kind==='saved'?'সংরক্ষিত লেখা':kind,(ids.map(mini).join('')+(kind==='saved'?lessons.filter(l=>saved.has(l.key)).map(l=>topic(l.id)).join(''):''))||'<p>কোনো লেখা সংরক্ষণ করা হয়নি। পছন্দের লেখার বুকমার্ক চিহ্নে চাপলে এই ব্রাউজার থেকে পরে পড়তে পারবেন।</p>');
}
const dhaka='Asia/Dhaka';
const banglaTime=(ms,day=false)=>new Date(ms).toLocaleString('bn-BD',day?
 {weekday:'long',day:'numeric',month:'long',year:'numeric',timeZone:dhaka}:
 {hour:'2-digit',minute:'2-digit',hour12:false,timeZone:dhaka});
const stamp=ms=>officialDate(ms)+' · '+banglaTime(ms);
const sortByDate=(a,b)=>stories[b].timestamp-stories[a].timestamp;
const relative=ts=>{
 const m=Math.max(0,Math.floor((Date.now()-ts)/60000));
 return m<1?'এইমাত্র':m<60?bn(m)+' মিনিট আগে':m<1440?bn(Math.floor(m/60))+' ঘণ্টা আগে':m<10080?bn(Math.floor(m/1440))+' দিন আগে':officialDate(ts);
};
function dateBar(){
 $('#today').textContent=banglaTime(Date.now(),true);
 if(!all)return;
 $$('time[data-since]').forEach(t=>t.textContent=relative(+t.dataset.since));
}
function timeLabel(s){
 return '<time class="since" data-since="'+s.timestamp+'" title="'+stamp(s.timestamp)+'">'+relative(s.timestamp)+'</time>';
}
function breaking(){
 const now=Date.now();
 const urgent=all.filter(id=>stories[id].urgent>now&&stories[id].timestamp<=now).sort(sortByDate);
 return urgent.length?urgent.map(id=>'<a href="/news/'+stories[id].slug+'">'+stories[id].title+'<small>'+banglaTime(stories[id].timestamp)+'</small></a>').join(''):'';
}
let rail='আলোচিত';
function railItems(kind){
 return kind==='সর্বশেষ'?all.filter(k=>stories[k].kind==='news').sort(sortByDate):trends;
}
function renderRail(){
 if(!all)return;
 setContent($('#trends'),railItems(rail).slice(0,4).map(mini).join(''));
 $$('[data-rail]').forEach(el=>el.setAttribute('aria-pressed',String(el.dataset.rail===rail)));
 $('#seeRail').dataset.list=rail;
}
$$('[data-rail]').forEach(el=>el.onclick=()=>{rail=el.dataset.rail;renderRail()});
dateBar();
setInterval(()=>{if(!document.hidden){dateBar();if(all)renderTicker()}},30000);
const info={
 about:['আমাদের সম্পর্কে','নিউজোরা একটি বাংলা সংবাদ ও তথ্যের প্ল্যাটফর্ম। এখানে বাংলাদেশ ও বিশ্বের খবর, চাকরির বিজ্ঞপ্তি, আবেদনের নিয়ম, সাধারণ জ্ঞান এবং অনুশীলনী পাওয়া যায়।','খবর সম্পর্কে কোনো প্রশ্ন থাকলে লেখার লিংকসহ আমাদের লিখুন।'],
 contact:['যোগাযোগ','সম্পাদকীয় মতামত, সাইটের কোনো সমস্যা বা সাধারণ জিজ্ঞাসার জন্য নিচের ঠিকানায় লিখুন। নির্দিষ্ট সংবাদ নিয়ে প্রশ্ন থাকলে তার লিংক দিন।'],
 editorial:['সম্পাদকীয় নীতি','খবরে তথ্যের উৎস, প্রকাশের সময় ও প্রাসঙ্গিক প্রেক্ষাপট উল্লেখ করা আমাদের লক্ষ্য। কোনো পক্ষের দাবি ও যাচাই করা তথ্যের পার্থক্য স্পষ্ট রাখাকে আমরা গুরুত্ব দিই।','চাকরির আবেদনের আগে সংশ্লিষ্ট প্রতিষ্ঠানের মূল বিজ্ঞপ্তিতে যোগ্যতা, ফি ও শেষ সময় মিলিয়ে নিন।'],
 corrections:['ভুল সংশোধন','কোনো লেখায় ভুল দেখলে খবরের লিংক, ভুল অংশ এবং সঠিক তথ্যের নির্ভরযোগ্য সূত্র পাঠান। ইমেইলের বিষয়ে “তথ্য সংশোধন” লিখুন।','ব্যক্তিগত নথি, পরিচয়পত্র বা পাসওয়ার্ড পাঠাবেন না।'],
 privacy:['গোপনীয়তা','সংরক্ষিত লেখা, কুইজের অগ্রগতি ও লেখার আকারের পছন্দ এই ব্রাউজারে থাকে। দ্রুত খবর দেখাতে কিছু সময়ের জন্য প্রকাশিত লেখা ও ছবির লিংক রাখা হয়। ব্রাউজারের সাইট ডেটা মুছে এই তথ্য সরানো যায়।','সাইট হোস্ট করতে Netlify এবং তথ্য, ছবি ও সম্পাদকদের লগইনের জন্য Supabase ব্যবহার করা হয়। এই সেবাগুলো অনুরোধের সঙ্গে আইপি ঠিকানার মতো কারিগরি তথ্য পেতে পারে।','বাইরের লিংক বা শেয়ার বাটন ব্যবহার করলে সংশ্লিষ্ট সেবার নিজস্ব গোপনীয়তা নীতি প্রযোজ্য।'],
 ads:['বিজ্ঞাপন','বিজ্ঞাপন বিষয়ে জানতে প্রতিষ্ঠানের নাম, প্রচারের বিষয় ও সম্ভাব্য সময়সীমা লিখে ইমেইল করুন।'],
 submit:['সংবাদ পাঠান','কী ঘটেছে, কোথায় ও কখন ঘটেছে এবং তথ্যটি কীভাবে জানা গেছে তা লিখুন। সম্ভব হলে প্রাসঙ্গিক সূত্রের লিংক দিন।','নিজের তোলা বা প্রকাশের অনুমতি আছে এমন ছবি পাঠান। কারও গোপন তথ্য বা নিরাপত্তার ঝুঁকি তৈরি করতে পারে এমন বিবরণ পাঠাবেন না।']
};
function showInfo(key){
 const [title,...paras]=info[key];
 const email='newsora.contact@gmail.com';
 show('নিউজোরা','<h1>'+title+'</h1>'+paras.map(p=>'<p>'+p+'</p>').join('')+'<a class="topic" href="mailto:'+email+'?subject='+encodeURIComponent(title)+'">'+email+'</a>');
 document.title=title+' | Newsora';
 $('meta[name=description]').content=paras[0];
 setCanonical('/info/'+key);
}
let readerScale=1;
try{readerScale=Math.min(1.45,Math.max(.85,Number(localStorage.getItem('newsora-size'))||1))}catch{}
function scaleText(by){
 readerScale=Math.min(1.45,Math.max(.85,Math.round((readerScale+by)*100)/100));
 $('#content').style.setProperty('--type', (1.16*readerScale)+'rem');
 $('#smaller').disabled=readerScale<=.85;$('#larger').disabled=readerScale>=1.45;
 if(by)try{localStorage.setItem('newsora-size',String(readerScale))}catch{}
 progress();
}
function progress(){
 const line=$('#readingProgress');
 if(!line||!modal.classList.contains('reading'))return;
 const article=$('#storyBody');
 if(!article)return;
 const bottom=article.getBoundingClientRect().bottom-modal.getBoundingClientRect().top+modal.scrollTop;
 const total=bottom-modal.clientHeight+20;
 line.style.transform='scaleX('+(total<=0?1:Math.min(1,Math.max(0,modal.scrollTop/total)))+')';
}
let progressQueued=false;
function onRead(){
 if(progressQueued||!modal.classList.contains('reading'))return;
 progressQueued=true;requestAnimationFrame(()=>{progressQueued=false;progress()});
}
modal.addEventListener('scroll',onRead,{passive:true});
window.addEventListener('resize',onRead);
box.addEventListener('load',onRead,true);
function cleanSEO(){
 document.getElementById('articleJSON')?.remove();
 setCanonical('/');
 $('meta[name=description]').content=metaBase;
}
function setCanonical(path){
 let el=$('link[rel=canonical]');
 if(!el){el=document.createElement('link');el.rel='canonical';document.head.append(el)}
 el.href=new URL(path,location.origin).href;
}
function metadata(s){
 const url=location.origin+'/news/'+s.slug;
 setCanonical('/news/'+s.slug);
 document.title=(s.seo||s.plain)+' | Newsora';
 const intro=s.description||s.summary||s.plain;
 $('meta[name=description]').content=intro.slice(0,320);
 const data={'@context':'https://schema.org','@type':s.kind==='news'?'NewsArticle':'Article',headline:s.plain,description:intro.slice(0,320),mainEntityOfPage:url,url,inLanguage:'bn-BD',
  author:{'@type':s.reporter?'Person':'Organization',name:s.reporter||'Newsora'},publisher:{'@type':'Organization',name:'Newsora',logo:{'@type':'ImageObject',url:location.origin+'/assets/newsora.png'}},
  datePublished:new Date(s.timestamp).toISOString(),dateModified:new Date(s.edited||s.timestamp).toISOString()};
 const pic=s.picture?previews[s.picture]:s.originalPhoto!=='news-cover'?'/assets/'+s.originalPhoto+'.webp':'';
 if(pic)data.image=location.origin+pic;
 const tag=document.createElement('script');tag.id='articleJSON';tag.type='application/ld+json';tag.textContent=JSON.stringify(data).replaceAll('<','\\u003c');document.head.append(tag);
}
function storyRoute(){return location.pathname.match(/^\/(news|lesson|info)\/([a-z0-9-]+)\/?$/)}
function article(id){
 const s=stories[id];
 if(!s||!all.includes(id))return;

 const external='target="_blank" rel="noopener noreferrer"';
 const caption=photos[id]?'<a class="caption" '+external+' href="'+photos[id]+'">'+(s.caption||'ছবির উৎস')+'</a>':s.caption?'<span class="caption">'+s.caption+'</span>':'';
 const src=s.url?'<a class="link" '+external+' href="'+s.url+'">সূত্র · '+(s.source||'মূল পোস্ট')+(s.url.endsWith('.pdf')?' (PDF)':'')+'</a>':s.source?'সূত্র · '+s.source:'';
 const fb=s.facebook?'<a class="link" '+external+' href="'+s.facebook+'">ফেসবুকে দেখুন</a>':'';
 const link=s.apply?'<a '+external+' class="primary" href="'+s.apply+'">'+(s.closed||(s.end&&Date.now()>Date.parse(s.end))?'আবেদন শেষ · পোর্টাল দেখুন':'আবেদন পোর্টাল')+'</a>':'';
 const related=all.filter(k=>k!==id&&stories[k].kind===s.kind).sort((a,b)=>Number(stories[b].category===s.category)-Number(stories[a].category===s.category)||sortByDate(a,b)).slice(0,4);
 const author=strip(s.reporter||'নিউজোরা ডেস্ক');
 const who='<div class="byline"><img alt="" src="/assets/favicon-48.png"><strong>'+author+'</strong><span>·</span>'+meta(s)+'</div>';
 const when='<div class="dateline"><span>প্রকাশ '+stamp(s.timestamp)+'</span>'+(s.edited&&s.edited>s.timestamp+60000?'<span>আপডেট '+stamp(s.edited)+'</span>':'')+'</div>';
 const bar='<div class="storybar"><button id="smaller" aria-label="লেখা ছোট করুন">অ−</button><button id="larger" aria-label="লেখা বড় করুন">অ+</button><button data-save="'+id+'" class="mark">'+icon('bookmark')+'<span></span></button><button id="copy" aria-label="লিংক কপি করুন" title="লিংক কপি করুন">'+icon('link')+'</button></div>';
 let body=s.body.join('\n');
 if(s.excerpt&&body.startsWith(s.excerpt))body=body.slice(s.excerpt.length).trim();
 const description=(s.excerpt?'<p class="standfirst">'+s.excerpt+'</p>':'')+(s.organization?'<p><strong>প্রতিষ্ঠান</strong> · '+s.organization+'</p>':'')+(s.eligibility?'<p><strong>যোগ্যতা</strong> · '+s.eligibility+'</p>':'')+body.split('\n').filter(Boolean).map(p=>'<p>'+p+'</p>').join('');
 const deadline=s.category==='চাকরি'&&s.end?'<p class="topic">'+status(s)+'<br>আবেদনের শেষ সময় (ঢাকা) · '+stamp(Date.parse(s.end))+'</p>':'';
 const photo=s.picture||s.originalPhoto!=='news-cover'?image(id,'detail',false)+caption:'';
 const main='<article id="storyBody"><h1>'+s.title+'</h1>'+who+when+bar+photo+description+deadline+((src||fb||link)?'<div class="tools">'+src+fb+link+'</div>':'')+'</article>';
 const rail=related.length?'<aside class="related"><h2>আরও পড়ুন</h2>'+related.map(mini).join('')+'</aside>':'';
 show(s.category,'<div class="storylayout">'+main+rail+'</div>',!!previous);
 modal.classList.add('reading');metadata(s);
 $('#larger').onclick=()=>scaleText(.1);$('#smaller').onclick=()=>scaleText(-.1);
 shareTools(s.plain);scaleText(0);onRead();
}
function shareTools(title=document.title){
 const b=$('#copy');b.onclick=copyLink;
 const url=$('link[rel=canonical]')?.href||location.href;
 const encoded=encodeURIComponent(url);
 function add(cls,text,href,svg){
  const a=document.createElement('a');a.className=cls;a.title=text;a.setAttribute('aria-label',text);a.href=href;a.target='_blank';a.rel='noopener noreferrer';a.innerHTML=svg;b.parentElement.append(a);
 }
 add('fbshare','ফেসবুকে শেয়ার করুন','https://www.facebook.com/sharer/sharer.php?u='+encoded,icon('fb'));
 add('washare','হোয়াটসঅ্যাপে শেয়ার করুন','https://wa.me/?text='+encodeURIComponent(title+' '+url),'<svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor"><path fill-rule="evenodd" d="M12 2a10 10 0 0 0-8.7 15L2 22l5.1-1.3A10 10 0 1 0 12 2zm0 2a8 8 0 1 1-4.6 14.6l-2.6.7.7-2.5A8 8 0 0 1 12 4z"/><path d="M8 7c-3 2 1 9 6.8 10 1.6 0 2.9-2.3 2-2.8l-2.3-1c-.5-.3-1.2 1.1-1.6 1-1.1-.3-3.2-2.2-3.4-3.4 0-.4 1.3-1 1-1.6L9.6 7C9.4 6.6 8.5 6.6 8 7z"/></svg>');
 if(navigator.share){
  const more=document.createElement('button');more.className='native';more.setAttribute('aria-label','অন্য অ্যাপে শেয়ার করুন');more.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="6" cy="12" r="3"/><circle cx="18" cy="5" r="3"/><circle cx="18" cy="19" r="3"/><path d="m9 10 6-4M9 14l6 4"/></svg>';
  more.onclick=()=>navigator.share({title,url}).catch(e=>{if(e.name!=='AbortError')copyLink()});b.parentElement.append(more);
 }
}
async function copyLink(){
  try{await navigator.clipboard.writeText(location.href);toast('লিংক কপি হয়েছে')}
  catch{const input=document.createElement('input');input.value=location.href;box.append(input);input.select()}
}
const metaBase=$('meta[name=description]').content;
let verified=false;
function route(){
 const path=storyRoute();
 if(path?.[1]==='info'&&Object.hasOwn(info,path[2])){showInfo(path[2]);return}
 if(!all)return;
 const legacy=location.hash.match(/^#(story|lesson)\/([a-z0-9_-]+)$/);
 const ref=legacy?.[2]||path?.[2],kind=legacy?.[1]||path?.[1];
 const id=all.find(k=>stories[k].slug===ref)||ref;
 if(kind==='lesson'){
  const n=lessons.findIndex(l=>l.slug===ref);
  if(n>=0){
   if(legacy)history.replaceState(null,'','/lesson/'+ref);
   openLesson(n);return;
  }
 }
 if(['news','story'].includes(kind)&&all.includes(id)){
  if(legacy)history.replaceState(null,'','/news/'+stories[id].slug);
  article(id);return;
 }
 if(kind){
  if(!verified)return;
  show('নিউজোরা','<h1>লেখাটি পাওয়া যায়নি</h1><p>লিংকটি পরীক্ষা করুন অথবা সর্বশেষ খবর দেখুন।</p><a href="/" class="topic">হোমপেজে ফিরুন</a>');return;
 }
 if(modal.open)modal.close();
 cleanSEO();
 document.title='Newsora | খবর, চাকরি ও সাধারণ জ্ঞান';
 if(previous){let {kind,term}=previous;previous=null;list(kind,term)}
}
function go(path){
 if(!storyRoute())origin=location.hash;
 previous=modal.open?lastList:null;lastList=null;
 history.pushState(null,'',path);
 route();
}
document.addEventListener('click',e=>{
 const el=e.target.closest('a,button');if(!el)return;
 const d=el.dataset;
 if(el.tagName==='A'&&el.origin===location.origin&&/^\/(news|lesson|info)\//.test(el.pathname)){
  if(e.metaKey||e.ctrlKey||e.shiftKey||e.altKey||e.button>0)return;
  e.preventDefault();go(el.pathname);return;
 }
 if(d.action||d.list)list(d.action||d.list);
 if(d.save){
  const id=d.save;
  if(saved.has(id))saved.delete(id);else saved.add(id);
  try{localStorage.setItem('newsora-saved',JSON.stringify([...saved]))}catch{persist=false}
  syncSaved();toast(saved.has(id)?(persist?'লেখাটি সংরক্ষিত হয়েছে':'শুধু এই সেশনে সংরক্ষিত'):'সংরক্ষণ থেকে সরানো হয়েছে')
 }
});
function dismiss(back=false){
 if(!back)previous=null;
 if(storyRoute()||/^#(story|lesson)\//.test(location.hash)){
  history.replaceState(null,'','/'+origin);origin='';if(!all){modal.close();cleanSEO();document.title='Newsora | খবর, চাকরি ও সাধারণ জ্ঞান'}else route();
 }else modal.close()
}
$('#close').onclick=()=>dismiss();$('#back').onclick=()=>dismiss(true);
modal.oncancel=e=>{e.preventDefault();dismiss()};
modal.onclick=e=>{if(e.target===modal){let r=modal.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dismiss()}};
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&navPanel.classList.contains('open')){
  toggleMenu(false);menu.focus({preventScroll:true});
 }if(e.key==='/'&&!modal.open&&!e.ctrlKey&&!e.altKey){e.preventDefault();list('search')}});
window.addEventListener('popstate',route);
const tickerDate=$('.datebox'),tickerSlot=$('.ticker');
const smallScreen=matchMedia('(max-width:800px)');
function datePosition(){(smallScreen.matches?navPanel:tickerSlot).append(tickerDate)}
smallScreen.addEventListener('change',datePosition);datePosition();

function escapeHTML(value){
 return String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
}

const answersHTML=q=>'<details class="exercise"><summary>'+q.prompt+'</summary><p>'+q.options[0]+'। '+q.why+'</p></details>';
const topic=(id,tag)=>'<button class="lesson" data-lesson="'+id+'"><small>'+(tag||subjects[lessons[id].cat])+'</small><strong>'+lessons[id].title+'</strong>'+icon('right')+'</button>';
async function extendLesson(lesson,slot){
 let text=lesson.supplement;
 if(typeof text!=='string'){
  try{
   const [title,note]=(await import('/exam-notes.js')).default[lesson.key]||[];
   if(title===lesson.rawTitle)text=note;
  }catch{return}
 }
 if(!slot?.isConnected||typeof text!=='string'||!text.trim())return;
 const lines=text.trim().split(/\n+/);
 if(lines.length>1){
  const h=document.createElement('h3');h.textContent=lines.shift();slot.append(h);
 }
 for(const line of lines){const p=document.createElement('p');p.textContent=line;slot.append(p)}
}
function openLesson(id){
 const l=lessons[id];
 const extraLinks={'lesson-01':['https://en.banglapedia.org/index.php/University_of_Dhaka'],'lesson-04':['https://en.banglapedia.org/index.php/Jatiya_Sangsad_Bhaban'],'lesson-09':['https://www.icj-cij.org/court','https://www.icc-cpi.int/about/the-court'],'lesson-15':['https://science.nasa.gov/venus/venus-facts/']};
 const links=[...new Set([...l.urls,...(extraLinks[l.key]||[])])];
 const cites=links.map(k=>'<a target="_blank" rel="noopener" href="'+strip(k)+'">'+new URL(k).hostname.replace('www.','')+'</a>').join('');
 document.title=l.title+' | Newsora';show(subjects[l.cat]+' · প্রস্তুতি','<article class="lessonBody"><h1>'+l.title+'</h1>'+l.paragraphs.map(p=>'<p>'+p+'</p>').join('')+'<section id="extraText"></section>'+(l.questions.length?'<h3>নিজে চেষ্টা করুন</h3>'+l.questions.map(answersHTML).join(''):'')+'<div class="tools">'+(cites?'<strong>তথ্যসূত্র</strong>'+cites:'নিউজোরা · সমাধানসহ অনুশীলন')+'</div><div class="toolrow"><button data-save="'+l.key+'">'+icon('bookmark')+'<span></span></button><button id="copy">'+icon('link')+'লিংক কপি</button></div></article>',!!previous);setCanonical('/lesson/'+l.slug);shareTools();extendLesson(l,$('#extraText'))
}
let choice=-1,full=true;
function library(){
 $('#subjects').innerHTML=['সব',...subjects].map((name,i)=>i&&!lessons.some(l=>l.cat===i-1)?'':'<button data-subject="'+(i-1)+'" class="'+(choice===i-1?'on':'')+'" aria-pressed="'+(choice===i-1)+'">'+name+'</button>').join('');
 const ids=bank.filter(id=>choice<0||lessons[id].cat===choice);
 $('#lessonList').innerHTML=ids.slice(0,full?ids.length:6).map(id=>topic(id)).join('');
 $('#allLessons').hidden=ids.length<=6;
 $('#allLessons').textContent=full?'কম দেখুন':'সব '+bn(ids.length)+'টি লেখা দেখুন';
}
$('#subjects').onclick=e=>{const b=e.target.closest('button');if(!b)return;choice=Number(b.dataset.subject);full=true;library()};
$('#allLessons').onclick=()=>{full=!full;library();if(!full)$('#lessons').scrollIntoView()};
$('a[href="#lessons"]').onclick=()=>{choice=-1;full=true;if(bank)library()};
document.addEventListener('click',e=>{let b=e.target.closest('[data-lesson]');if(b){go('/lesson/'+lessons[+b.dataset.lesson].slug)}});
let dateId,qs,step,answers,clockOffset=0,dayTimer;
const progressKey='newsora-quiz-v3';
function remember(){try{localStorage.setItem(progressKey,JSON.stringify({dateId,step,answers,items:qs.map(q=>q.prompt)}))}catch{}}
function drawStudy(){
 const order=shuffled(bank,Math.imul(Math.floor(dateId/Math.max(1,bank.length)),123457));
 const start=(dateId*3)%Math.max(1,order.length);
 const chosen=order.slice(start).concat(order.slice(0,start)).slice(0,3);
 $('#reading').innerHTML='<h3>আজকের পড়া</h3>'+chosen.map((id,i)=>topic(id,i?'':'আজকের অনুশীলন')).join('');
}
function reasoning(q,answer){
 const user=q.options[answer],right=answer===q.correct;
 return '<div class="reason">'+(right?'<b class="good">সঠিক উত্তর!</b>':'<b class="bad">আপনার উত্তর — '+user+'</b><div><strong>কেন ভুল?</strong> '+q.errors[user]+'</div>')+'<div><b class="good">সঠিক উত্তর — '+q.options[q.correct]+'</b><br>'+q.why+'</div></div>'
}
function followUp(q){
 const alt=lessons[q.id].questions.find(item=>item.prompt!==q.prompt);if(!alt)return;
 const options=shuffled(alt.options,dateId*377+q.id),practice={...alt,options,correct:options.indexOf(alt.options[0])};
 const root=$('#practice');
 root.innerHTML='<strong>একই বিষয়ে আরেকবার চেষ্টা করুন</strong><p>'+alt.prompt+'</p><div class="practice-options">'+options.map(v=>'<button>'+v+'</button>').join('')+'</div><div id="followReason" aria-live="polite"></div>';
 const buttons=Array.from(root.querySelectorAll('button'));
 buttons.forEach((b,k)=>b.onclick=()=>{
  buttons.forEach(a=>a.disabled=true);buttons[practice.correct].className='correct';
  if(k!==practice.correct)b.className='wrong';
  $('#followReason').innerHTML=reasoning(practice,k);
 });
}

function showQuestion(){
 const el=$('#quiz'),q=qs[step],score=answers.filter((a,i)=>a===qs[i].correct).length;
 const day=new Date(dateId*DAY).toLocaleDateString('bn-BD',{day:'numeric',month:'long',timeZone:'UTC'});
 if(!q){
  el.innerHTML='<span class="topic">দৈনিক কুইজ · '+day+'</span><h3>আপনার স্কোর '+bn(score)+' / ১০</h3><p>সঠিক '+bn(score)+'টি · ভুল '+bn(qs.length-score)+'টি</p><div class="toolrow"><button id="review">উত্তর ও ব্যাখ্যা</button><button id="retry">আবার দিন</button></div><p class="nextday">পরের সেট আসবে বাংলাদেশ সময় রাত ১২টায়।</p>';
  $('#retry').onclick=()=>{step=0;answers=[];remember();showQuestion()};
  $('#review').onclick=()=>show('উত্তর ও ব্যাখ্যা',qs.map((item,i)=>'<div class="review"><b>'+bn(i+1)+'. '+item.prompt+'</b>'+reasoning(item,answers[i])+'</div>').join(''));return
 }
 const done=answers.length>step;
 el.innerHTML='<div class="qtop"><span class="topic">দৈনিক কুইজ · '+day+'</span><span>'+bn(step+1)+' / ১০</span></div><progress value="'+answers.length+'" max="10" aria-label="উত্তর দিয়েছেন"></progress><small>'+subjects[lessons[q.id].cat]+'</small><h3 tabindex="-1">'+q.prompt+'</h3><div class="options">'+q.options.map((ans,i)=>'<button '+(done?'disabled':'')+' class="'+(!done?'':q.correct===i?'correct':i===answers[step]?'wrong':'')+'">'+ans+'</button>').join('')+'</div><div class="quiz-actions" aria-live="polite"></div>';
 if(done){

  $('.quiz-actions').innerHTML='<div class="response">'+reasoning(q,answers[step])+'<div class="qButtons"><button class="explain" data-lesson="'+q.id+'">বিস্তারিত পড়ুন</button><button id="nextQ">'+(step===9?'ফলাফল':'পরের প্রশ্ন')+'</button></div>'+(lessons[q.id].questions.length>1?'<details id="practiceWrap"><summary>আরেকটি অনুশীলন · স্কোর বদলাবে না</summary><div id="practice"></div></details>':'')+'</div>';
  if($('#practice'))followUp(q);
  $('#nextQ').onclick=()=>{step++;remember();showQuestion();if(el.getBoundingClientRect().top<65)el.scrollIntoView({block:'start'});el.querySelector('h3')?.focus({preventScroll:true})}
 }else{
  $('.quiz-actions').textContent='একটি উত্তর বেছে নিন।';
  $$('.options button').forEach((b,i)=>b.onclick=()=>{if(answers.length!==step)return;answers.push(i);remember();showQuestion()});
 }
}
function rollover(){
 const time=Date.now()+clockOffset,day=dayAt(time);
 clearTimeout(dayTimer);dayTimer=setTimeout(rollover,(day+1)*DAY-offset-time+100);
 if(day===dateId)return;
 dateId=day;qs=dailySet(day,lessons);answers=[];step=0;
 try{const progress=JSON.parse(localStorage.getItem(progressKey));if(progress?.dateId===day&&JSON.stringify(progress.items)===JSON.stringify(qs.map(q=>q.prompt))&&Number.isInteger(progress.step)&&progress.step>=0&&progress.step<=10&&Array.isArray(progress.answers)&&progress.answers.every(a=>Number.isInteger(a)&&a>=0&&a<4)&&progress.answers.length<=10&&[progress.step,progress.step+1].includes(progress.answers.length)){step=progress.step;answers=progress.answers}}catch{}
 drawStudy();if(qs.length===10)showQuestion();else $('#quiz').innerHTML='<h3>দৈনিক কুইজ</h3><p>পরবর্তী সেট প্রস্তুত হচ্ছে। এর মধ্যে বিষয়ভিত্তিক পড়া অনুশীলন করুন।</p>';
}
window.syncQuizClock=now=>{clockOffset=now-Date.now();rollover()};
document.addEventListener('visibilitychange',()=>{if(bank&&!document.hidden)rollover()});
// The deploy contains optimized copies of the public above-the-fold images.
// Uploaded images use immutable file names. New ones are resolved from Storage.
const previews={"51642b54-48c8-4615-a6aa-7c9f109a33b2.webp": "/assets/front/51642b54-48c8-4615-a6aa-7c9f109a33b2.webp", "30dd4770-46b7-4bb1-be2c-98695629fcd8.webp": "/assets/front/30dd4770-46b7-4bb1-be2c-98695629fcd8.webp", "5f74b4d5-cb9b-41cd-bc95-80343a5c8ca4.webp": "/assets/front/5f74b4d5-cb9b-41cd-bc95-80343a5c8ca4.webp", "0b764823-157d-4239-9d8b-ac067f9ce072.webp": "/assets/front/0b764823-157d-4239-9d8b-ac067f9ce072.webp"};
const cover='/assets/news-cover.webp';
let links={},photoTime=0,photoRequest=0,rowsOnScreen,checking=false,lastCheck=0;
const notice=$('#feedStatus');
const linkKey=feedCacheKey+'.pictures';
try{
 const recent=JSON.parse(sessionStorage.getItem(linkKey));
 if(recent&&Date.now()>=recent.time&&Date.now()-recent.time<2700000){
  for(const [path,url] of Object.entries(recent.links)){
   if(/^[a-f0-9-]{36}\.webp$/.test(path)&&typeof url==='string'&&url.startsWith(window.NEWSORA.url+'/storage/v1/object/sign/newsora-images/'+path+'?'))links[path]=url;
  }
  photoTime=recent.time;
 }
}catch{}
function photoAttrs(path,detail=false){
 const src=(detail&&links[path])||previews[path]||links[path];
 return 'data-photo="'+path+'"'+(src?' src="'+strip(src)+'"':'');
}
function replacePhotos(){
 $$('img[data-photo]').forEach(img=>{
  const path=img.dataset.photo;
  const url=(img.classList.contains('detail')&&links[path])||previews[path]||links[path];
  if(url&&img.getAttribute('src')!==url)img.src=url;
 });
}
document.addEventListener('error',e=>{
 const img=e.target;
 if(!img.matches?.('img[data-photo]'))return;
 const path=img.dataset.photo;
 if(img.getAttribute('src')===previews[path])delete previews[path];
 else delete links[path];
 const fallback=previews[path]||links[path];
 if(fallback)img.src=fallback;else img.removeAttribute('src');
 photoTime=0;
 try{sessionStorage.removeItem(linkKey)}catch{}
},true);
async function updatePhotos(rows){
 const token=++photoRequest;
 const now=Date.now();
 try{
  const fresh=await Cloud.pictures(rows);
  if(token!==photoRequest)return;
  links=fresh;photoTime=now;
  try{sessionStorage.setItem(linkKey,JSON.stringify({time:now,links}))}catch{}
  replacePhotos();
 }catch{if(token===photoRequest)photoTime=0}
}
// Match the streamed markup. Retain actual DOM nodes, focus and decoded images
// on initial activation and when unrelated stories are published.
function setContent(node,markup){
 const tpl=document.createElement('template');
 tpl.innerHTML=markup;
 const old=[...node.children];
 const count=tpl.content.children.length;
 for(const [i,child] of [...tpl.content.children].entries()){
  const existing=old[i];
  if(node.id==='tape'&&existing?.innerHTML===child.innerHTML)continue;
  if(!existing){node.append(child);continue}
  if(!child.isEqualNode(existing))existing.replaceWith(child);
 }
 while(node.children.length>count)node.lastElementChild.remove();
}
function renderRows(rows){
 const first=!rowsOnScreen;
 const selectedSlide=group?.[pos];
 const previousLessons=lessons;
 const oldChoice=subjects?.[choice];
 const next=parseFeed(rows);
 ({stories,photos,clips,lessons,subjects,version}=next);
 rowsOnScreen=rows;
 all=Object.keys(stories);
 posted=all.filter(id=>!core.includes(id)||stories[id].updated);
ticker=ordered(['bank','acc','metro','gst','survey','ruet'],posted).slice(0,9);
 group=ordered(['parliament','metro','sundarbans','cricket','moon'],posted,all).filter(k=>stories[k].featured).slice(0,5);
if(!group.length)group.push(...all.slice(0,5));
 trends=ordered(['acc','metro','gst','cricket','ruet','ai','sundarbans','moon'],[...all.filter(k=>stories[k].picked),...posted]);
 picks=ordered(['curzon','ai','sundarbans','moon','metro','ruet','cricket','parliament','gst'],posted).filter(k=>stories[k].kind==='news');
filterNames=[...new Set(['সব',...(picks.some(id=>stories[id].picked)?['সম্পাদকের পছন্দ']:[]),...['বাংলাদেশ','শিক্ষা','প্রযুক্তি','খেলা','বিজ্ঞান','আন্তর্জাতিক','সাম্প্রতিক'].filter(c=>picks.some(k=>stories[k].category===c)),...posted.filter(k=>picks.includes(k)).map(k=>stories[k].category)])];
 jobs=ordered(['acc','survey','ccb'],posted).filter(k=>stories[k].kind==='job');
 bank=lessons.map(l=>l.id);
 if(first)restoreSaved();
 if(!filterNames.includes(selected))selected='সব';
 choice=subjects.indexOf(oldChoice);
 slide(!first&&pos>0&&group.includes(selectedSlide)?group.indexOf(selectedSlide):group.includes('metro')&&!posted.some(k=>group.includes(k))?group.indexOf('metro'):0);
 renderRail();
 $('#news').hidden=!picks.length;
 setContent($('#guideGrid'),ordered(['form','apply'],posted).filter(k=>stories[k].kind==='guide').map(mini).join(''));
 setContent($('#reels'),clips.map(v=>reel(v)).join(''));
$('#video').hidden=!clips.length;$('#guides').hidden=!$('#guideGrid').children.length;
 $('#lessons').hidden=!lessons.length;
 $('#trends').removeAttribute('aria-hidden');
 
 $('#home').setAttribute('aria-busy','false');
 loadLatest();
 refresh();jobCards();library();
 if(first||JSON.stringify(previousLessons)!==JSON.stringify(lessons)){
  dateId=undefined;rollover();
 }
 if(first||storyRoute()||/^#(story|lesson)\//.test(location.hash)){
  route();
  if(first&&sections.some(s=>'#'+s.id===location.hash)&&location.hash!=='#home'){
   $(location.hash)?.scrollIntoView({behavior:'instant'});
  }
 }
 scheduleHighlight();
}
// No page reload: the public HTML remains usable while the live feed is checked.
let pendingAction=null;
function queueAction(e){
 if(all)return;
 const target=e.target.closest('button');
 if(!target||target.closest('dialog')||target.id==='menu'||target.id==='pause'||target.closest('#feedStatus'))return;
 e.preventDefault();e.stopImmediatePropagation();
 const key=['save','lesson','subject','action','slide','list'].find(k=>target.dataset[k]!==undefined);
 const title=target.textContent,wasFilter=!!target.closest('#filters');
 pendingAction=()=>{
  let current=target.isConnected?target:target.id?document.getElementById(target.id):null;
  if(!current&&key)current=$$('[data-'+key+']').find(el=>el.dataset[key]===target.dataset[key]);
  if(!current&&wasFilter)current=$$('#filters button').find(el=>el.textContent===title);
  current?.click();
 };
}
document.addEventListener('click',queueAction,true);
function retryNotice(){
 notice.hidden=false;
 notice.textContent='সর্বশেষ খবর আনা যায়নি। আগের সংস্করণ দেখানো হচ্ছে।';
 const button=document.createElement('button');
 button.textContent='আবার চেষ্টা করুন';button.className='primary';
 button.onclick=()=>sync(true);
 notice.append(button);
}
async function sync(force=false){
 if(checking||(!force&&(document.hidden||modal.open||Date.now()-lastCheck<30000)))return;
 checking=true;lastCheck=Date.now();
 if(notice.firstElementChild)notice.firstElementChild.disabled=true;
 try{
  const rows=await (force==='initial'?firstQuery:Cloud.list());
  if(!Array.isArray(rows))throw Error('Feed unavailable');
  notice.hidden=true;verified=true;
  const changed=!rowsOnScreen||fingerprint(rows)!==version;
  const needsImages=Date.now()-photoTime>2700000||rows.some(r=>/^[a-f0-9-]{36}\.webp$/.test(r.data.picture)&&!links[r.data.picture]);
  const photosReady=needsImages?updatePhotos(rows):Promise.resolve();
  if(changed){
   // Only stage a changed lead. Ordinary updates never wait on photo signing.
   const order=rows.filter(r=>!['study','video'].includes(r.kind));
   const next=order.find(r=>r.data.featured&&(!core.includes(r.id)||r.version>1))||order.find(r=>r.data.featured)||order[0];
   const path=next?.data.picture;
   if(path?.endsWith('.webp')&&!previews[path]&&!location.hash&&$('#lead img.cover')?.dataset.photo!==path){
    const decode=async()=>{
     await photosReady;
     if(!links[path])return;
     const img=new Image();img.fetchPriority='high';img.src=links[path];
     await img.decode().catch(()=>{});
    };
    await Promise.race([decode(),new Promise(resolve=>setTimeout(resolve,1200))]);
   }
   renderRows(rows);
  }
  if(!changed&&storyRoute()&&!modal.open)route();
  storeFeed(rows);
  const run=pendingAction;pendingAction=null;run?.();
 }catch(err){retryNotice()}
 finally{checking=false}
}
if(storyRoute()?.[1]==='info')route();
const recent=cachedFeed();
if(recent){
 try{renderRows(recent.rows)}catch{rowsOnScreen=null}
}
sync('initial');
setInterval(()=>sync(),60000);
document.addEventListener('visibilitychange',()=>sync());
window.addEventListener('pageshow',e=>{if(e.persisted)sync()});
window.addEventListener('online',()=>sync(true));

})();
