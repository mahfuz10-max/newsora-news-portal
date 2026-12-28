'use strict';
const get=id=>document.getElementById(id),form=get('edit'),f=form.elements;
const fields=['author','credit','caption','title','source','facebook','excerpt','url','body','apply','tags','seo','description','organization','eligibility'];
const groups={job:['চাকরি'],video:['ভিডিও'],guide:['আবেদন গাইড'],news:['বাংলাদেশ','আন্তর্জাতিক','শিক্ষা','প্রযুক্তি','খেলা','বিজ্ঞান','সাধারণ জ্ঞান','সাম্প্রতিক','অন্যান্য'],study:school};
const labels={trash:'ট্র্যাশ',published:'প্রকাশিত',draft:'খসড়া',archived:'সরানো হয়েছে',scheduled:'নির্ধারিত'};
const state=r=>r.data.trashedAt?'trash':r.state==='published'&&Date.parse(r.publish_at)>Date.now()?'scheduled':r.state;
const formatTime=iso=>iso?new Date(Date.parse(iso)+21600000).toISOString().slice(0,16):'';
const toISO=value=>value?new Date(value+':00+06:00').toISOString():'';
const message=txt=>get('msg').textContent=txt;
const fail=txt=>{throw Error(txt)};
let current=null,items=[],dirty=false,busy=false,upload=null,picture='',pictureURLs={},temp='';
const login=get('login');
if(!Cloud.enabled){
 get('status').textContent='ডেটাবেস সংযুক্ত হয়নি। সেটআপ ফাইল দিয়ে Supabase যুক্ত করার পর এখানে লগইন করতে পারবেন।';
 for(const el of login.elements)el.disabled=true;
}
function rows(){
 const q=get('lookup').value.trim().toLowerCase().normalize(),filter=get('filter').value;
 stats(filter);get('rows').replaceChildren();
 for(const row of items.slice().sort((a,b)=>Date.parse(b.publish_at)-Date.parse(a.publish_at))){
  const d=row.data;
  if(!(d.title+' '+d.category+' '+row.slug).toLowerCase().normalize().includes(q)||!matches(row,filter))continue;
  const b=document.createElement('button'),small=document.createElement('small');
  small.textContent=(d.picked?'★ ':'')+(Date.parse(d.breakingUntil)>Date.now()?'ব্রেকিং · ':'')+d.category+' · '+labels[state(row)]+(state(row)==='scheduled'?' · '+formatTime(row.publish_at).replace('T',' '):'');
  b.append(small,d.title);b.classList.toggle('active',current?.id===row.id);
  b.onclick=()=>openPost(row);get('rows').append(b);
 }
 if(!get('rows').children.length)get('rows').textContent='এই তালিকায় কোনো পোস্ট নেই।';
}
function layout(){
 const kind=f.kind.value;
 layoutFlags();
 f.category.replaceChildren(...groups[kind].map(c=>new Option(c,c)));
 get('jobFields').hidden=!['job','guide'].includes(kind);
 get('studyFields').hidden=kind!=='study';
 get('coverField').hidden=kind==='study';
 get('facebookField').hidden=kind==='study';
 get('excerptField').hidden=['video','study'].includes(kind);
 get('bodyField').hidden=kind==='video';
 f.featured.parentElement.hidden=kind==='video';
}
function addQuestion(q={}){
 const field=document.createElement('fieldset');
 field.innerHTML='<legend>প্রশ্ন</legend><label>প্রশ্নের লেখা<input data-part="prompt" maxlength="450"></label><label>সঠিক উত্তর<input data-part="answer" maxlength="180"></label><label>কেন সঠিক<textarea data-part="why" maxlength="1200" rows="2"></textarea></label>'+
 [1,2,3].map(i=>'<label>ভুল বিকল্প '+i+'<input data-part="a'+i+'" maxlength="180"></label><label>কেন ভুল<textarea data-part="e'+i+'" maxlength="800" rows="2"></textarea></label>').join('')+
 '<button type="button" class="topic">প্রশ্ন বাদ দিন</button>';
 const put=(name,v)=>field.querySelector('[data-part="'+name+'"]').value=v||'';
 put('prompt',q.prompt);put('answer',q.options?.[0]);put('why',q.why);
 for(let i=1;i<=3;i++){const opt=q.options?.[i];put('a'+i,opt);put('e'+i,q.explanations?.[i-1]||q.errors?.[opt])}
 field.querySelector('button').onclick=()=>{if(confirm('প্রশ্নটি বাদ দেবেন?')){field.remove();changed()}};
 get('questions').append(field);
}
function readQuestions(publish){
 const result=[...form.querySelectorAll('fieldset')].map(field=>{
  const val=v=>field.querySelector('[data-part="'+v+'"]').value.trim();
  const prompt=val('prompt'),options=['answer','a1','a2','a3'].map(val),why=val('why'),explanations=['e1','e2','e3'].map(val);
  if(publish&&(![prompt,...options,why,...explanations].every(Boolean)||new Set(options).size!==4))fail('প্রতিটি প্রশ্নে চারটি ভিন্ন উত্তর এবং প্রত্যেকটির ব্যাখ্যা দিন।');
  return {prompt,options,why,explanations,errors:Object.fromEntries(options.slice(1).map((v,i)=>[v,explanations[i]]))};
 });
 if(publish&&(result.length===1||new Set(result.map(q=>q.prompt)).size!==result.length))fail('কুইজের জন্য অন্তত দুটি আলাদা প্রশ্ন দিন।');
 return result;
}
function paintPhoto(){
 if(temp)URL.revokeObjectURL(temp);
 temp=upload?URL.createObjectURL(upload):'';
 const src=temp||pictureURLs[picture]||(builtImage(picture)?'/assets/'+picture+'.webp':'');
 get('photo').hidden=!src;get('clearPhoto').hidden=!picture&&!upload;
 if(src)get('photo').src=src;else get('photo').removeAttribute('src');
}
function updatePublish(){get('publish').textContent=Date.parse(toISO(f.publish_at.value))>Date.now()?'সময় নির্ধারণ করুন':'প্রকাশ করুন'}
function openPost(row=null,force=false){
 if(!force&&(busy||dirty&&!confirm('সংরক্ষণ না করা পরিবর্তন বাদ দেবেন?')))return;
 if(!force&&dirty)forgetLocal();
 clearTimeout(draftTimer);draftSerial++;draftBlob='';get('autosaved').textContent='';form.reset();current=row;dirty=false;upload=null;
 const d=row?.data||{};
 f.kind.value=row?.kind||'news';layout();
 for(const k of fields)f[k].value=d[k]||'';
 f.slug.value=row?.slug||'';if(groups[f.kind.value].includes(d.category))f.category.value=d.category;
 for(const k of ['featured','closed'])f[k].checked=!!d[k];
 for(const k of ['start','end'])f[k].value=formatTime(d[k]);
 f.publish_at.value=row?.state==='published'?formatTime(row.publish_at):'';
 get('questions').replaceChildren();(d.questions||[]).forEach(addQuestion);
 f.picked.checked=!!d.picked;
 f.breaking.checked=Date.parse(d.breakingUntil)>Date.now();
 f.hours.querySelector('[value=keep]').hidden=!f.breaking.checked;
 f.hours.value=f.breaking.checked?'keep':'3';
 layoutFlags();noteReady=defaultNote(row);trashMode(row);
 picture=d.picture||'';paintPhoto();
 get('label').textContent=row?'পোস্ট সম্পাদনা':'নতুন পোস্ট';
 get('delete').hidden=!row;get('archive').hidden=!row||row.state==='archived';
 updatePublish();rows();message('');
 if(!force)form.scrollIntoView({block:'start'});
}
login.onsubmit=async e=>{
 e.preventDefault();if(busy||!Cloud.enabled)return;
 busy=true;get('status').textContent='অনুমতি যাচাই হচ্ছে…';
 try{
  items=await Cloud.login(get('email').value.trim(),get('secret').value);
  pictureURLs=await Cloud.pictures(items,true).catch(()=>({}));
  draftKey='newsora.work:'+window.NEWSORA.url+':'+get('email').value.trim().toLowerCase();
  login.hidden=true;get('desk').hidden=false;openPost(null,true);offerRecovery();get('status').textContent='';
 }catch(err){get('status').textContent=err.message}finally{busy=false;get('secret').value=''}
};
get('logout').onclick=async()=>{
 if(busy||dirty&&!confirm('অসংরক্ষিত লেখা বাদ দিয়ে লগআউট করবেন?'))return;
 forgetLocal();dirty=false;busy=true;get('desk').hidden=true;await Cloud.logout();location.replace('/admin.html');
};
get('file').onchange=async e=>{
 const input=e.target,file=input.files[0];if(!file)return;
 busy=true;message('ছবি তৈরি হচ্ছে…');
 try{
  if(file.size>15000000)fail('১৫ এমবির ছোট ছবি ব্যবহার করুন।');
  const img=await createImageBitmap(file),c=document.createElement('canvas');
  const scale=Math.min(1,1500/Math.max(img.width,img.height));
  c.width=Math.round(img.width*scale);c.height=Math.round(img.height*scale);
  c.getContext('2d').drawImage(img,0,0,c.width,c.height);img.close();
  let blob;
  for(const quality of [.82,.75,.67,.59]){
   blob=await new Promise(done=>c.toBlob(done,'image/webp',quality));
   if(!blob||blob.size<=290000)break;
  }
  if(blob?.type!=='image/webp'||blob.size>1500000)fail('ছোট ছবি বেছে নিন।');
  upload=blob;holdPhoto();paintPhoto();message('অপ্টিমাইজ করা WebP · '+num(Math.ceil(blob.size/1024))+' কেবি');changed();
 }catch(err){message(err.message);input.value=''}finally{busy=false}
};
get('clearPhoto').onclick=()=>{if(busy)return;changed();get('file').value='';picture='';upload=null;holdPhoto();paintPhoto()};
get('lookup').oninput=rows;get('filter').onchange=rows;get('new').onclick=()=>openPost();
f.breaking.onchange=layoutFlags;f.kind.onchange=layout;f.publish_at.oninput=updatePublish;
form.oninput=()=>changed();
get('addQ').onclick=()=>{addQuestion();changed()};
get('delete').onclick=async()=>{
 if(current&&!current.data.trashedAt)return changeTrash(true);
 if(!current||busy||!confirm('“'+current.data.title+'” স্থায়ীভাবে মুছবেন? এটি ফিরিয়ে আনা যাবে না।'))return;
 busy=true;
 try{
  await Cloud.write(current,true);items=items.filter(r=>r.id!==current.id);
  forgetLocal();openPost(null,true);message('মুছে দেওয়া হয়েছে।');
 }catch(err){message(err.message)}finally{busy=false}
};
form.onsubmit=async e=>{
 e.preventDefault();if(busy||current?.data.trashedAt)return;
 const target=e.submitter?.value||'draft',publish=target==='published';
 if(!publish&&current?.state==='published'&&!confirm('এই লেখা প্রকাশিত তালিকা থেকে সরাবেন?'))return;
 busy=true;
 try{
  const kind=f.kind.value, id=current?.id||'n'+crypto.randomUUID();
  const slug=f.slug.value.trim()||id;
  if(!/^[a-z0-9][a-z0-9-]{0,99}$/.test(slug))fail('স্লাগে ছোট হাতের ইংরেজি অক্ষর, সংখ্যা ও হাইফেন ব্যবহার করুন।');
  const d=Object.fromEntries(fields.map(k=>[k,f[k].value.trim()]));
  d.category=f.category.value;d.featured=f.featured.checked&&!['study','video'].includes(kind);
  if(!d.title)fail('শিরোনাম দিন।');
  if(kind==='study'){await noteReady;d.examNotes=f.examNotes.value.trim();d.questions=readQuestions(publish);d.extra=current?.data.extra||[];d.facebook=''}
  if(kind==='job'||kind==='guide'){
   d.closed=f.closed.checked;d.start=toISO(f.start.value);d.end=toISO(f.end.value);
   if(d.start&&d.end&&d.start>=d.end)fail('আবেদন শেষের সময় ঠিক করুন।');
   if(kind==='job'&&publish&&(!d.end||!d.apply||!d.organization))fail('প্রতিষ্ঠান, আবেদনের লিংক ও শেষ সময় দিন।');
  }else d.apply='';
  if(kind==='video'&&publish&&!d.facebook)fail('ফেসবুক রিল বা ভিডিওর লিংক দিন।');
  if(publish&&(!d.body&&(!d.facebook&&!d.url||kind==='study')))fail('মূল লেখা অথবা পোস্টের লিংক দিন।');
  for(const k of ['url','facebook','apply','credit'])if(d[k]&&!webURL(d[k],k==='facebook'))fail('লিংকের শুরুতে https:// দিন। ফেসবুকের ঘরে শুধু ফেসবুক লিংক দিন।');
  const publish_at=toISO(f.publish_at.value)||new Date().toISOString();
  if(kind==='news'){
   d.picked=f.picked.checked;
   if(f.breaking.checked){
    d.breakingUntil=f.hours.value==='keep'?current?.data.breakingUntil:new Date(Math.max(Date.parse(publish_at),Date.now())+Number(f.hours.value)*3600000).toISOString();
   }
  }
  if(kind==='study'||kind==='video')d.author='';
  message('সংরক্ষণ হচ্ছে…');
  if(upload){picture=await Cloud.upload(upload);upload=null}
  d.picture=kind==='study'?'':picture;
  if(!d.picture){d.credit='';d.caption=''}
  const saved=await Cloud.write({id,slug,kind,state:target,publish_at,version:current?.version,data:d});
  items=[saved,...items.filter(r=>r.id!==id)];
  if(picture.endsWith('.webp'))Object.assign(pictureURLs,await Cloud.pictures([saved],true).catch(()=>({})));
  forgetLocal();openPost(saved,true);message(labels[state(saved)]+' · সংরক্ষণ হয়েছে।');
  if(state(saved)==='published'){
   const a=document.createElement('a');a.className='topic';a.href=kind==='video'?'/#video':'/'+(kind==='study'?'lesson':'news')+'/'+slug;a.target='_blank';a.rel='noopener';a.textContent='প্রকাশিত পোস্ট দেখুন';get('msg').append(a);
  }
 }catch(err){message(err.message)}finally{busy=false}
};
window.onbeforeunload=e=>{if(dirty){e.preventDefault();e.returnValue=''}};

const num=v=>v.toLocaleString('bn-BD');
const localDay=stamp=>formatTime(stamp).slice(0,10);
const today=()=>localDay(new Date().toISOString());
const tabStatus={all:'মোট পোস্ট',published:'প্রকাশিত',today:'আজ প্রকাশিত',draft:'খসড়া',scheduled:'নির্ধারিত',trash:'ট্র্যাশ'};
const matches=(item,filter)=>!filter||filter==='all'||(filter==='today'?state(item)==='published'&&localDay(item.publish_at)===today():state(item)===filter);
function stats(active){
 get('stats').replaceChildren();
 for(const [key,title] of Object.entries(tabStatus)){
  const b=document.createElement('button'),count=items.filter(r=>matches(r,key)).length;
  b.innerHTML='<span>'+title+'</span><strong>'+num(count)+'</strong>';
  b.dataset.bucket=key;b.setAttribute('aria-pressed',String((active||'all')===key));
  b.onclick=()=>{get('filter').value=key==='all'?'':key;get('lookup').value='';rows()};
  get('stats').append(b);
 }
}
let draftKey='',draftTimer,draftBlob='',draftSerial=0;
function getLocal(){
 try{return JSON.parse(sessionStorage.getItem(draftKey))}catch{return null}
}
function forgetLocal(){
 clearTimeout(draftTimer);draftSerial++;
 if(draftKey)try{sessionStorage.removeItem(draftKey)}catch{}
 get('recover').hidden=true;get('autosaved').textContent='';
}
function snapshot(){
 if(!dirty||!draftKey||current?.data.trashedAt)return;
 clearTimeout(draftTimer);
 const values={};
 for(const el of form.querySelectorAll('[name]'))values[el.name]=el.type==='checkbox'?el.checked:el.value;
 const stash={values,id:current?.id,version:current?.version,questions:readQuestions(false),picture,blob:draftBlob,at:Date.now()};
 let result='এই ট্যাবে অটোসেভ হয়েছে';
 try{
  try{sessionStorage.setItem(draftKey,JSON.stringify(stash))}
  catch{stash.blob='';sessionStorage.setItem(draftKey,JSON.stringify(stash));result='লেখা সেভ হয়েছে, ছবি আবার বাছুন'}
  get('autosaved').textContent=result;
 }catch{get('autosaved').textContent='অটোসেভ হয়নি। খসড়া রাখুন।'}
}
function changed(){
 dirty=true;clearTimeout(draftTimer);
 get('autosaved').textContent='লেখা সেভ হচ্ছে…';
 draftTimer=setTimeout(snapshot,450);
}
function holdPhoto(){
 draftBlob='';
 const id=++draftSerial;
 if(upload){
  const reader=new FileReader();
  reader.onload=()=>{if(id===draftSerial){draftBlob=reader.result;snapshot()}};
  reader.readAsDataURL(upload);
 }
}
function offerRecovery(){
 const draft=getLocal();
 if(!draft)return;
 if(Date.now()-draft.at>86400000){forgetLocal();return}
 get('recover').hidden=false;
 get('recoverTitle').textContent='অসমাপ্ত লেখা · '+(draft.values.title||'নতুন পোস্ট');
}
get('discard').onclick=forgetLocal;
get('resume').onclick=()=>{
 const cached=getLocal();if(!cached||busy)return;
 const old=items.find(r=>r.id===cached.id);
 const conflict=cached.id&&(!old||old.version!==cached.version||old.data.trashedAt);
 if(conflict&&!confirm('মূল পোস্টটি বদলে গেছে। নতুন খসড়া হিসেবে খুলবেন?'))return;
 openPost(conflict?null:old||null,true);
 const data=cached.values;
 f.kind.value=data.kind;layout();
 for(const [key,value] of Object.entries(data)){
  const el=f.namedItem(key);if(!el)continue;
  if(el.type==='checkbox')el.checked=value;else el.value=value;
 }
 if(conflict){f.slug.value='';f.publish_at.value=''}
 get('questions').replaceChildren();cached.questions.forEach(addQuestion);
 picture=cached.picture||'';
 if(cached.blob?.startsWith('data:image/webp;base64,')){
  const bytes=Uint8Array.from(atob(cached.blob.split(',')[1]),c=>c.charCodeAt(0));
  upload=new Blob([bytes],{type:'image/webp'});draftBlob=cached.blob;
 }
 paintPhoto();layoutFlags();updatePublish();changed();get('recover').hidden=true;
};
window.addEventListener('pagehide',snapshot);
document.addEventListener('visibilitychange',()=>{if(document.hidden)snapshot()});
function layoutFlags(){
 get('newsFlags').hidden=f.kind.value!=='news';
 get('byline').hidden=['video','study'].includes(f.kind.value);
 get('duration').hidden=!f.breaking.checked;
}
let noteReady;
async function defaultNote(row){
 const input=f.examNotes;
 input.value=row?.data.examNotes||'';
 if(row?.kind!=='study'||typeof row?.data.examNotes==='string')return;
 try{
  const [title,note]=(await import('/exam-notes.js')).default[row.id]||[];
  if(current===row&&row.data.title===title&&!input.value)input.value=note;
 }catch{}
}
function trashMode(row){
 const trashed=!!row?.data.trashedAt;
 for(const el of form.querySelectorAll('input,select,textarea,button'))el.disabled=trashed&&!['restore','delete','seePreview'].includes(el.id);
 get('restore').hidden=!trashed;get('delete').textContent=trashed?'স্থায়ীভাবে মুছুন':'ট্র্যাশে পাঠান';
 get('publish').hidden=trashed;get('saveDraft').hidden=trashed;
}
async function changeTrash(remove){
 if(!current||busy)return;
 const op=remove?'ট্র্যাশে পাঠাবেন':'খসড়া হিসেবে ফেরাবেন';
 if(!confirm('“'+current.data.title+'” '+op+'?'+(dirty?' অসংরক্ষিত পরিবর্তন বাদ যাবে।':'')))return;
 busy=true;
 try{
  const data={...current.data};
  if(remove)data.trashedAt=new Date().toISOString();else delete data.trashedAt;
  const saved=await Cloud.write({...current,state:remove?'archived':'draft',data});
  forgetLocal();items=items.map(r=>r.id===saved.id?saved:r);
  openPost(remove?null:saved,true);
  message(remove?'ট্র্যাশে রাখা হয়েছে। ট্র্যাশ থেকে ফেরাতে পারবেন।':'খসড়া হিসেবে ফেরানো হয়েছে।');
 }catch(e){message(e.message)}finally{busy=false}
}
get('restore').onclick=()=>changeTrash(false);
function preview(){
 const type=f.kind.value,title=f.title.value.trim()||'শিরোনাম লিখুন',display=f.seo.value.trim()||title;
 const raw=f.body.value.trim(),desc=f.description.value.trim()||f.excerpt.value.trim()||raw.slice(0,160);
 const photo=get('photo').hidden||type==='study'?'':get('photo').src;
 const by=f.author.value.trim()||'নিউজোরা ডেস্ক',date=toISO(f.publish_at.value)||new Date().toISOString();
 const when=new Date(date).toLocaleString('bn-BD',{dateStyle:'long',timeStyle:'short',timeZone:'Asia/Dhaka'});
 const image=photo?'<img src="'+strip(photo)+'" alt="">':'';
 const article='<div class="pvcategory">'+strip(f.category.value)+'</div><h1>'+strip(title)+'</h1><small>'+strip(by)+' · '+strip(when)+'</small>'+image+(image&&f.caption.value?'<small>'+strip(f.caption.value)+'</small>':'')+
 (!get('excerptField').hidden?'<p><strong>'+strip(f.excerpt.value)+'</strong></p>':'')+(type==='video'?'':snippet(raw).map(x=>'<p>'+x+'</p>').join(''))+
 (type==='study'?snippet(f.examNotes.value).map((x,i)=>i?'<p>'+x+'</p>':'<h3>'+x+'</h3>').join('')+readQuestions(false).map(q=>'<details><summary>'+strip(q.prompt)+'</summary><p>'+strip(q.options[0])+' · '+strip(q.why)+'</p></details>').join(''):'')+
 (type==='job'?'<p>'+strip(f.organization.value)+'</p><p>'+strip(f.eligibility.value)+'</p>':'')+
 (f.source.value?'<p>সূত্র · '+strip(f.source.value)+'</p>':'');
 const slug=f.slug.value||'…';
 const search='<div class="pvsearch"><small>'+strip(location.hostname)+' / '+(type==='study'?'lesson':'news')+'/'+strip(slug)+'</small><h2>'+strip(display)+' | Newsora</h2><p>'+strip(desc)+'</p></div><div class="pvcard">'+image+'<strong>'+strip(title)+'</strong><p>'+strip(desc)+'</p></div><p>এটি একটি নমুনা। সার্চ ইঞ্জিন ও সামাজিক মাধ্যম ভিন্ন তথ্য দেখাতে পারে।</p>';
 get('pvBody').innerHTML=get('seoView').getAttribute('aria-pressed')==='true'?search:article;
}
get('seePreview').onclick=()=>{preview();get('previewBox').showModal()};
get('endPreview').onclick=()=>get('previewBox').close();
for(const btn of [get('readView'),get('seoView')])btn.onclick=()=>{
 for(const v of [get('readView'),get('seoView')])v.setAttribute('aria-pressed',String(v===btn));
 preview();
};
get('previewBox').addEventListener('close',()=>get('pvBody').replaceChildren());
setInterval(()=>{if(!get('desk').hidden&&!document.hidden&&!busy)rows()},60000);
