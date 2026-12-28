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
const fingerprint=rows=>rows.map(r=>r.id+':'+r.version).join('|');
async function getData(){
 let rows,images={};
 try{
  if(Cloud.enabled){
   rows=await Cloud.list(false);
   images=await Cloud.pictures(rows).catch(()=>({}));
  }else rows=await (await fetch('catalog.json')).json();
 }catch{
  const el=document.createElement('p');el.className='wrap outage';
  el.textContent='এই মুহূর্তে তথ্য আনা যায়নি। সংযোগ পরীক্ষা করে পেজটি আবার খুলুন।';
  const retry=document.createElement('button');retry.className='primary';retry.textContent='আবার চেষ্টা করুন';retry.onclick=()=>location.reload();el.append(retry);
  document.querySelector('main').replaceWith(el);document.querySelector('.ribbon').hidden=true;
  throw Error('Newsora connection unavailable');
 }
 const stories=Object.create(null),photos=Object.create(null),lessons=[],clips=[],subjects=school.slice(0,5);
 for(const r of rows){
  const d=r.data,id=r.id;
  if(!/^[a-z][a-z0-9_-]{0,85}$/.test(id)||!d?.title)continue;
  const image=builtImage(d.picture)?d.picture:'news-cover';
  const customPhoto=images[d.picture]?strip(images[d.picture]):'';
  const fb=strip(webURL(d.facebook,true));
  if(r.kind==='video'){
   if(fb)clips.push({id,title:strip(d.title),photo:customPhoto||'assets/'+image+'.webp',url:fb});continue;
  }
  if(r.kind==='study'){
   const subject=school.includes(d.category)?d.category:'অন্যান্য';
   if(!subjects.includes(subject))subjects.push(subject);
   const n=lessons.length;
   const questions=(d.questions||[]).filter(q=>q.prompt&&Array.isArray(q.options)&&q.options.length===4&&new Set(q.options).size===4&&q.why&&q.options.slice(1).every(a=>q.errors?.[a])).map(q=>({
     id:n,prompt:strip(q.prompt),options:q.options.map(strip),why:strip(q.why),errors:Object.fromEntries(q.options.slice(1).map(a=>[strip(a),strip(q.errors[a])]))
   }));
   lessons.push({id:n,key:id,slug:r.slug,cat:subjects.indexOf(subject),title:strip(d.title),paragraphs:snippet(d.body),urls:[d.url,...(d.extra||[])].map(x=>webURL(x)).filter(Boolean),questions});
   continue;
  }
  const s={id,slug:r.slug,kind:r.kind,plain:d.title,title:strip(d.title),category:strip(d.category),body:snippet(d.body),tags:strip(d.tags),url:strip(webURL(d.url)),source:strip(d.source),apply:strip(webURL(d.apply)),facebook:fb,customPhoto,originalPhoto:image,featured:!!d.featured,caption:strip(d.caption),date:officialDate(r.publish_at),timestamp:Date.parse(r.publish_at),updated:r.version>1?officialDate(r.updated_at):'',start:d.start,end:d.end,closed:d.closed===true,description:d.description,seo:d.seo,organization:strip(d.organization),eligibility:strip(d.eligibility),excerpt:strip(d.excerpt)};
  stories[id]=s;
  if(webURL(d.credit))photos[id]=strip(webURL(d.credit));
 }
 return {stories,photos,lessons,clips,subjects,version:fingerprint(rows)};
}
