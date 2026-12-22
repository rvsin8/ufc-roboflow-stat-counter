import {canRender,renderClips} from './clip.mjs'
import {scanVideo,eligible,reviewed} from './scan.mjs'
import {cacheMedia,recallMedia,forgetMedia} from './storage.mjs'
import {segmentAt,splitAt,editAt} from './review.mjs'
import {parseTimeline,toCSV,clipsCSV} from './io.mjs?v=data1'
import {compare} from './metrics.mjs'
import {icon} from './icons.mjs?v=data1'
import {initials,setupDashboard} from './dashboard.mjs?v=data1'
import {setupTimeline} from './timeline.mjs?v=data1'

const $=id=>document.getElementById(id)
const v=$('video'), modal=$('modal'), stage=$('viewport'), list=$('list')
const esc=value=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'","&#39;")
const names={standing:'Standing',clinch:'Clinch',cage:'Cage clinch',ground:'Ground',back:'Back control',scramble:'Scramble',inactive:'Non-action',unknown:'Unlabeled'}
const colors={standing:'#c1fa55',clinch:'#5fbbff',cage:'#59d4ce',ground:'#ff8e62',back:'#efa3ce',scramble:'#b399ff',inactive:'#949ca9',unknown:'#7a8491'}
const dot=s=>`<i class="dot" style="--c:${colors[s]}"></i>`
const pct=x=>x==null?'':Math.round(x*100)+'%'
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x))
const pad=n=>String(n).padStart(2,'0')
function clock(x,decimal=false){
 const units=Math.floor(x*10+.000001)
 return pad(Math.floor(units/600))+':'+pad(Math.floor(units/10)%60)+(decimal?'.'+units%10:'')
}
const option=(id,img,title,desc)=>`<button id="${id}" class="option">${icon(img)}<span>${esc(title)}<span class="hint">${esc(desc)}</span></span></button>`
const select=(id,opts,value)=>`<div class="select"><select id="${id}">${Object.entries(opts).map(([key,name])=>`<option value="${key}" ${key===value?'selected':''}>${name}</option>`).join('')}</select></div>`
const projects=[],urls=new Map(),thumbnails=new Map(),histories=new Map(),replays=new Map()
let project=null,t=0,current=-1,filter='',condition='',playing=false,rate=1,last=0,raf,stopAt=null,toastTimer,storageOK=true,server=null
const key='fightcut.projects.2'
const seg=()=>project?.segments[current]
const totalSaved=()=>projects.reduce((count,p)=>count+p.segments.filter(s=>s.saved).length,0)
const isVideo=()=>!!project&&urls.has(project.id)
const group=p=>p?.group?projects.filter(item=>item.group===p.group).sort((a,b)=>a.round-b.round):[]
const storageMessage=()=>storageOK?'Edits saved in this browser':'Session only · Export your edits before closing'
const status=()=>{$('settings').title='Settings · '+storageMessage()}
const readPref=k=>{try{return localStorage.getItem('fightcut.'+k)}catch{return null}}
function setPref(k,value){
 try{localStorage.setItem('fightcut.'+k,value)}catch{storageOK=false;status()}
}
function remember(){
 if(current>=0)setPref('current',JSON.stringify({id:project.id,time:t}))
}
function message(s){
 clearTimeout(toastTimer);$('toast').textContent=s;$('toast').hidden=false
 toastTimer=setTimeout(()=>$('toast').hidden=true,3100)
}
function store(){
 try{localStorage.setItem(key,JSON.stringify(projects));storageOK=true}
 catch{if(storageOK)message('Storage unavailable. Export your edits before closing.');storageOK=false}
 status()
}
function restore(){
 const old=readPref('projects.1')
 let saved
 try{saved=JSON.parse(localStorage.getItem(key)??old??'[]')}catch{storageOK=false;return}
 if(!Array.isArray(saved))return
 for(const record of saved){
   if(!/^local-[a-z0-9-]+$/.test(record?.id)||projects.some(p=>p.id===record.id))continue
   try{
     const data=parseTimeline(JSON.stringify(record))
     const p={...data,id:record.id,kind:'local',cached:!!record.cached}
     for(const k of ['red','blue','division','filename','source','group','method']){
       if(typeof record[k]==='string')p[k]=record[k]
     }
     if(Number.isSafeInteger(record.round)&&record.round>0)p.round=record.round
     if(Number.isFinite(record.fps)&&record.fps>0){
       p.fps=record.fps
       if(record.recorded)p.recorded=true
     }
     projects.push(p)
   }catch{message('A damaged project could not be restored. Your other projects are intact.')}
 }
 status()
}
async function restoreMedia(p){
 if(!p.cached&&!p.recorded)return
 try{
   const stored=p.cached?await recallMedia(p.id):null
   if(!projects.includes(p))return
   if(stored?.file&&!urls.has(p.id)){
     const url=URL.createObjectURL(stored.file)
     urls.set(p.id,url)
     metadata(url).then(probe=>makeThumbs(p,probe)).catch(()=>{})
   }
   if(p.fps&&stored?.frames?.length)replays.set(p.id,stored.frames)
   if(p.recorded&&!replays.has(p.id)){
     const frames=[]
     const raw=await recordedCSV()
     const source=parseTimeline(raw,p.fps,frame=>frames.push(frame))
     if(source.duration===p.duration)replays.set(p.id,frames)
   }
   if(p.cached&&!urls.has(p.id)&&!replays.has(p.id))throw Error()
 }catch{message('Reattach the source in Fight library. Your timeline is still available.')}
}
async function recordedCSV(){
 const response=await fetch('./sample.csv')
 if(!response.ok)throw Error('Recorded predictions are unavailable. Import a CSV from your device.')
 return response.text()
}
function recorded(){
 dialog('Recorded detections','<p>Replay the repository’s saved Roboflow boxes. This file has no timestamps or video. Enter the number of prediction rows per second to set the time scale.</p><label>Rows per second<input type="number" min="0.001" step="any" id="recordRate" required></label><p class="err" id="error"></p><button class="primary" id="openRecorded">Open replay</button>')
 $('recordRate').value=readPref('recordRate')||''
 $('openRecorded').onclick=async e=>{
   const btn=e.currentTarget, fps=$('recordRate').valueAsNumber
   if(!(fps>0))return error('Enter a positive rate for these recorded predictions.')
   btn.disabled=true
   try{
     const previous=projects.find(p=>p.recorded&&p.fps===fps)
     if(previous&&replays.has(previous.id)){close();openProject(previous);return}
     const frames=[]
     const data=parseTimeline(await recordedCSV(),fps,frame=>frames.push(frame))
     if(!btn.isConnected||!modal.open)return
     const p=previous||{...data,id:'local-'+crypto.randomUUID(),kind:'local',recorded:true,fps,source:'Recorded predictions',title:'Detection replay · '+fps+' rows/s'}
     if(!previous)projects.push(p)
     replays.set(p.id,frames)
     setPref('recordRate',fps);store();close();openProject(p)
   }catch(err){if(btn.isConnected){btn.disabled=false;error(err.message)}}
 }
}
function blank(){
 pause();project=null;current=-1;t=0
 v.removeAttribute('src');v.load()
 stage.classList.remove('big')
 document.body.classList.add('empty-studio')
 setPref('current','')
 hub.show()
}
function dialog(title,html){
 hub.results(false)
 pause()
 $('dialogTitle').textContent=title
 $('inner').innerHTML=html
 if(!modal.open)modal.showModal()
 modal.scrollTop=0
}
function close(){modal.close()}
function draw(canvas,time,p,thumb=false){
 const ctx=canvas.getContext('2d'), w=canvas.width,h=canvas.height
 ctx.fillStyle='#0c121a';ctx.fillRect(0,0,w,h);ctx.lineWidth=1;ctx.strokeStyle='#ffffff0e'
 for(let x=0;x<w;x+=w/22)ctx.strokeRect(x,0,w/22,h)
 for(let y=0;y<h;y+=h/12)ctx.strokeRect(0,y,w,h/12)
 const frames=replays.get(p.id)
 if(!frames?.length||!(p.fps>0)){
   const s=p.segments.find(a=>a.start<=time&&time<a.end)||p.segments.at(-1)
   ctx.textAlign='center';ctx.fillStyle=colors[s.state];ctx.font='700 '+(w*.05)+'px DM,sans-serif';ctx.fillText(names[s.state].toUpperCase(),w/2,h*.47)
   if(!thumb){ctx.font='26px DM,sans-serif';ctx.fillStyle='#b3bdcb';ctx.fillText('Timeline only  ·  Attach footage in Library',w/2,h*.57)}return
 }
 const i=Math.min(frames.length-1,Math.floor(time*p.fps))
 const aspect=frames[i].aspect||w/h,width=Math.min(w,h*aspect),height=width/aspect,labels=[]
 ctx.textAlign='left'
 for(const d of frames[i].boxes){
   const c=colors[d.state]||'#abb4c0'
   const x=(w-width)/2+d.x*width,y=(h-height)/2+d.y*height
   ctx.fillStyle=c+'1c';ctx.fillRect(x,y,d.w*width,d.h*height)
   ctx.lineWidth=thumb?7:3;ctx.strokeStyle=c;ctx.strokeRect(x,y,d.w*width,d.h*height)
   if(!thumb){
     ctx.font='700 19px DM,sans-serif'
     const label=d.name.split(' ')[0]+'  '+pct(d.score)
     const size=ctx.measureText(label).width+22
     const lx=clamp(x,4,w-size-4)
     let ly=clamp(y,70,h-165)
     while(labels.some(r=>lx<r.x+r.size+3&&lx+size+3>r.x&&Math.abs(r.y-ly)<37))ly+=37
     labels.push({x:lx,y:ly,c,label,size})
   }
 }
 if(!thumb){
   for(const {x,y,c,label,size} of labels){
     ctx.fillStyle=c;ctx.fillRect(x,y,size,33)
     ctx.fillStyle='#081016';ctx.fillText(label,x+11,y+23)
   }
   ctx.textAlign='center';ctx.fillStyle='#c7d4e7';ctx.font='21px monospace'
   ctx.fillText('DETECTION REPLAY  /  FRAME '+(i+1)+' OF '+frames.length,w/2,h-104)
 }
}
function thumb(s,p){
 const src=thumbnails.get(p.id)?.get(s.start)
 if(src)return `<span class="thumb"><img alt="" src="${src}"></span>`
 if(replays.has(p.id))return `<canvas class="thumb" width="330" height="186" data-frame="${s.start}"></canvas>`
 return `<span class="thumb" style="--c:${colors[s.state]}">${icon('film')}</span>`
}
function paintThumbs(container,p){container.querySelectorAll('canvas[data-frame]').forEach(el=>draw(el,Number(el.dataset.frame),p,true))}
function row(p,s,i){
 const short=p.duration<60||s.end-s.start<1||!Number.isInteger(s.start)||!Number.isInteger(s.end)
 const note=[s.control? (s.control==='red'?'Red':'Blue')+' control':'',s.notes||''].filter(Boolean).join(' · ')
 return `<div role="listitem" class="row ${project===p&&i===current?'current':''}" data-idx="${i}">
   <button class="jump" title="Jump to ${clock(s.start,true)}">${thumb(s,p)}
   <span class="meta"><span class="label">${dot(s.state)}${names[s.state]}</span><small>${clock(s.start,short)} – ${clock(s.end,short)}</small>
   ${note?`<span class="note" title="${esc(note)}">${esc(note)}</span>`:''}</span></button>
   <span class="score ${s.confidence!=null&&s.confidence<.8?'warn':''}" title="${s.reviewed?'Reviewed':p.method==='local'?'Similarity score':'Model confidence'}">${s.reviewed?icon('check'):pct(s.confidence)}</span>
   <button class="bookmark ${s.saved?'on':''}" aria-pressed="${!!s.saved}" aria-label="${s.saved?'Unsave':'Save'} clip at ${clock(s.start,true)}" title="${s.saved?'Remove from saved clips':'Save clip'}">${icon('bookmark')}</button>
 </div>`
}
function matches(s,i){
 if(filter&&s.state!==filter||condition==='pending'&&s.reviewed)return false
 if(condition==='saved'&&!s.saved||condition==='uncertain'&&(s.reviewed||s.confidence>=.8)||condition==='reviewed'&&!s.reviewed)return false
 const prev=project.segments[i-1]
 const phrase=prev?names[prev.state]+' to '+names[s.state]:''
 const corpus=[names[s.state],s.state,phrase,s.control?s.control+' control':'',s.notes,clock(s.start,true),clock(s.end,true)].join(' ').toLowerCase()
 return corpus.includes($('search').value.trim().toLowerCase())
}
const conditions={pending:'Unreviewed',saved:'Saved clips',uncertain:'Needs review',reviewed:'Reviewed'}
function renderList(){
 let rows=[]
 project.segments.forEach((s,i)=>{if(matches(s,i))rows.push(row(project,s,i))})
 $('num').textContent=rows.length
 $('activeFilter').hidden=!filter&&!condition
 $('activeFilter').innerHTML=`<button>${[names[filter],conditions[condition]].filter(Boolean).join(' · ')} ${icon('x')}</button>`
 $('filters').classList.toggle('on',!!(condition||filter))
 list.innerHTML=rows.join('')||'<div class="empty">No matching segments.<button id="clearAll" class="secondary">Clear search and filters</button></div>'
 paintThumbs(list,project)
 if($('clearAll'))$('clearAll').onclick=()=>{resetSearch();renderList()}
}
function resetSearch(){filter='';condition='';$('search').value='';list.scrollTop=0}
function showRow(){
 const el=list.querySelector('.current')
 if(!el)return
 const a=el.getBoundingClientRect(),b=list.getBoundingClientRect()
 if(a.bottom>b.bottom||a.top<b.top)list.scrollTop+=a.top-b.top-(b.height-a.height)/2
}
let hub,timeline
function update(x,force=false){
 t=clamp(x,0,project.duration)
 $('elapsed').textContent=clock(t,project.duration<60||(!playing&&!Number.isInteger(t)))
 $('seek').value=t
 $('seek').style.setProperty('--p',(100*t/project.duration)+'%')
 const lo=segmentAt(project.segments,t)
 if(lo!==current||force){
   current=lo
   const s=seg()
   hub.selection()
   list.querySelector('.current')?.classList.remove('current')
   list.querySelector('[data-idx="'+lo+'"]')?.classList.add('current')
   if(!force&&!$('results').hidden)showRow()
 }
 if(!$('visual').hidden)draw($('visual'),t,project)
 if(!hub.home())timeline.update()
}
function segmentCount(p){
 const n=p.segments.length
 return n+' segment'+(n===1?'':'s')
}
function redraw(){
 if(!project)return
 renderList()
 update(t,true)
 hub.panel()
 if(!hub.home())timeline.render()
 $('undo').disabled=!histories.get(project.id)?.length
}
function openProject(p,start=0,enter=true){
 pause()
 project=p;current=-1;t=clamp(start,0,p.duration);resetSearch()
 cover(p)
 document.body.classList.remove('empty-studio')
 $('roundBox').hidden=true
 $('seek').max=p.duration;$('length').textContent=clock(p.duration,p.duration<60)
 $('visual').hidden=isVideo()
 v.hidden=$('sound').hidden=!isVideo()
 if(isVideo()){
   if(v.src!==urls.get(p.id))v.src=urls.get(p.id)
   v.currentTime=t;v.playbackRate=rate
 }else{v.removeAttribute('src');v.load()}
 timeline.reset()
 if(enter&&hub.home())hub.review()
 else redraw()
 remember()
}
function pause(){
 playing=false;cancelAnimationFrame(raf);v.pause();stopAt=null;remember()
 $('play').innerHTML=icon('play');$('play').ariaLabel='Play'
}
function seek(x){
 stopAt=null
 const dest=clamp(x,0,project.duration)
 if(isVideo())v.currentTime=dest
 update(dest);last=performance.now()
}
function tick(now){
 if(!playing)return
 const time=isVideo()?v.currentTime:t+Math.max(0,now-last)/1000*rate
 last=now
 if(time>=(stopAt??project.duration)||isVideo()&&v.ended){
   const end=stopAt?Math.max(0,stopAt-.000001):project.duration
   pause();seek(end);remember();return
 }
 update(time);raf=requestAnimationFrame(tick)
}
function play(end=null){
 if(t>=project.duration-.000001&&!end)seek(0)
 playing=true;stopAt=end
 $('play').innerHTML=icon('pause');$('play').ariaLabel='Pause'
 if(isVideo()){
   v.playbackRate=rate
   v.play().catch(e=>{if(e.name!=='AbortError'){pause();message('This video cannot be played in your browser. Try H.264 MP4.')}})
 }
 last=performance.now();cancelAnimationFrame(raf);raf=requestAnimationFrame(tick)
}
function toggle(){playing?pause():play()}
function jump(i){
 stopAt=null;seek(project.segments[clamp(i,0,project.segments.length-1)].start)
}
function mute(){
 if(!isVideo())return
 v.muted=!v.muted
 $('sound').innerHTML=icon(v.muted?'muted':'volume')
 $('sound').ariaLabel=$('sound').title=v.muted?'Unmute':'Mute'
}
async function full(){
 if(document.fullscreenElement)return document.exitFullscreen()
 if(stage.classList.contains('big'))return stage.classList.remove('big')
 try{await stage.requestFullscreen()}catch{stage.classList.add('big')}
}
function before(p=project){
 const stack=histories.get(p.id)||[]
 stack.push({segments:structuredClone(p.segments),method:p.method});if(stack.length>30)stack.shift()
 histories.set(p.id,stack)
}
function changed(){store();redraw();remember()}
function undo(){
 const stack=histories.get(project.id)
 if(!stack?.length)return
 Object.assign(project,stack.pop());changed();message('Last change undone')
}
function bookmark(p=project,i=current){
 before(p);const s=p.segments[i];s.saved=!s.saved;changed()
 message(s.saved?'Clip saved':'Clip removed')
}
function split(){
 pause()
 const s=seg(),cut=Number(t.toFixed(6))
 const pieces=splitAt(s,cut)
 if(!pieces){message('Move the playhead inside a segment to split it.');return}
 before()
 project.segments.splice(current,1,...pieces)
 t=cut;changed();showRow();message('Segment split at '+clock(cut,true))
}
function edit(focus){
 const s=seg(),prev=project.segments[current-1],next=project.segments[current+1]
 dialog('Edit segment',`<p>${clock(s.start,true)} – ${clock(s.end,true)} · ${(s.end-s.start).toFixed(2)} seconds</p>
 <label>Position ${select('stateEdit',names,s.state)}</label>
 <label>Fighter in control ${select('control',{'':'Unassigned',red:'Red corner',blue:'Blue corner'},s.control||'')}</label>
 <div class="controls"><label>Start (seconds)<input type="number" id="start" step="any" value="${s.start}" ${!prev?'disabled':''}></label>
 <label>End (seconds)<input type="number" id="end" step="any" value="${s.end}" ${!next?'disabled':''}></label></div>
 <label>Notes<textarea rows="2" id="notes" placeholder="Add a production note">${esc(s.notes)}</textarea></label>
 <label class="check"><input type="checkbox" id="verified" checked> Mark as reviewed</label>
 <span class="hint">Adjusting a cut also moves the adjacent boundary. Changed positions and cuts clear model confidence.</span>
 <p hidden id="error" class="err"></p>
 <div class="controls">${prev?'<button id="merge">Merge left</button>':''}<button id="previewClip" class="secondary">Save &amp; play</button><button id="apply" class="primary">Save</button></div>`)
 if(focus&&$(focus)&&!$(focus).disabled)$(focus).focus()
 $('previewClip').onclick=()=>applyEdit(true)
 $('apply').onclick=()=>applyEdit(false)
 if(prev)$('merge').onclick=()=>{
   before()
   prev.end=s.end;prev.confidence=null;prev.reviewed=false;prev.saved=prev.saved||!!s.saved
   prev.notes=[prev.notes,s.notes].filter(Boolean).join(' · ')
   project.segments.splice(current,1);close();changed();message('Merged with previous segment. Kept its position.')
 }
 function applyEdit(preview){
   const a=$('start').valueAsNumber,b=$('end').valueAsNumber
   const edited=editAt(project.segments,current,{
     start:a,end:b,state:$('stateEdit').value,notes:$('notes').value.trim(),
     control:$('control').value||undefined,reviewed:$('verified').checked
   })
   if(!edited)return error('Keep the cuts inside the two neighboring segments and the end after the start.')
   before()
   project.segments=edited
   close();seek(preview?a:clamp(t,a,Math.max(a,b-.001)));changed();message('Segment updated')
   if(preview)play(b)
 }
}
function error(s){$('error').textContent=s;$('error').hidden=false}
function filters(){
 dialog('Filter segments',`<label>Position ${select('byState',{'':'All positions',...names},filter)}</label>
 <label>Status ${select('byStatus',{'':'All segments',...conditions},condition)}</label>
 <p>Needs review includes unreviewed segments below 80% confidence or without a score.</p>
 <div class="controls"><button id="reset">Clear all</button><button id="apply" class="primary">Apply filters</button></div>`)
 $('reset').onclick=()=>{resetSearch();renderList();close();hub.results()}
 $('apply').onclick=()=>{filter=$('byState').value;condition=$('byStatus').value;renderList();list.scrollTop=0;close();hub.results()}
}
function saved(){
 const items=projects.filter(p=>p.segments.some(s=>s.saved))
 dialog('Saved clips',items.length?items.map(p=>`<div data-project="${p.id}"><h3>${esc(titleOf(p))}</h3>${p.segments.map((s,i)=>s.saved?row(p,s,i):'').join('')}</div>`).join('')+option('saveCuts','download','Export clip list','CSV with timecodes and notes from all projects'):'<div class="empty">Use the bookmark on a segment to add it here.<button id="backToReview" class="secondary">Back to review</button></div>')
 if(!items.length){$('backToReview').onclick=()=>{close();hub.review()};return}
 $('inner').querySelectorAll('[data-project]').forEach(el=>{
   const p=projects.find(x=>x.id===el.dataset.project)
   paintThumbs(el,p)
   el.onclick=e=>{
     const item=e.target.closest('.row');if(!item)return
     const i=Number(item.dataset.idx)
     if(e.target.closest('.bookmark')){bookmark(p,i);saved();return}
     close();openProject(p,p.segments[i].start);play(p.segments[i].end)
   }
 })
 $('saveCuts').onclick=()=>{
   download('fightcut-clips.csv','text/csv',clipsCSV(items.map(p=>({...p,title:titleOf(p)}))))
 }
}
function titleOf(p){return p.title+(p.round?' · Round '+p.round:'')}
function library(){
 dialog('Fight library','<button id="add" class="primary">'+icon('upload')+' Import footage or timeline</button>'+
   (projects.length?'<h3>My projects</h3>':'')+
   projects.map(p=>option(p.id,urls.has(p.id)?'film':'doc',titleOf(p),clock(p.duration,true)+' · '+segmentCount(p)+' · '+(urls.has(p.id)?'Video attached':replays.has(p.id)?'Detection replay':'Timeline only'))).join('')+
   (project?'<h3>Current project</h3><p>'+esc(titleOf(project))+'</p><button id="details" class="secondary">Edit fight details</button>'+
   '<button id="attach" class="secondary">'+icon('film')+(isVideo()?'Replace':'Attach')+' matching video</button>'+
   '<button class="danger" id="remove">Remove current project</button>':'')+
   option('replay','wave','Open recorded detections','Replay saved predictions from the source CSV')+
   '<p>Edits are stored in this browser. Export a copy before clearing browser data.</p>')
 for(const p of projects)$(p.id).onclick=()=>{close();openProject(p,p===project?t:0)}
 $('replay').onclick=recorded
 $('add').onclick=()=>importData()
 if(!project)return
 $('details').onclick=fightDetails
 $('attach').onclick=()=>importData(project)
 $('remove').onclick=()=>{
   const target=project
   dialog('Remove project?','<p>Remove the edits, bookmarks and any cached copy of '+esc(titleOf(target))+' from this browser? Your original file stays on your device.</p><div class="controls"><button id="cancel">Cancel</button><button id="confirm" class="secondary danger">Remove</button></div><p class="err" id="error"></p>')
   $('cancel').onclick=library
   $('confirm').onclick=async e=>{
      e.currentTarget.disabled=true
      if(target.cached)try{await forgetMedia(target.id)}catch{return error('Browser storage is unavailable. Try again.')}
      projects.splice(projects.indexOf(target),1);histories.delete(target.id);refs.delete(target.id)
      if(target===project){
        close()
        if(projects.length)openProject(projects[0],0,false)
        else blank()
      }
      if(urls.has(target.id))URL.revokeObjectURL(urls.get(target.id))
      urls.delete(target.id);thumbnails.delete(target.id);replays.delete(target.id);store()
   }
 }
}
function fightDetails(){
 const p=project
 dialog('Fight details','<label>Project name<input id="projectName" maxlength="100" value="'+esc(p.title)+'"></label>'+
   '<div class="compact">'+['red','blue'].map(k=>'<label>'+(k==='red'?'Red':'Blue')+' corner<input id="'+k+'" maxlength="48" value="'+esc(p[k])+'"></label>').join('')+'</div>'+
   '<label>Weight class<input id="division" maxlength="48" value="'+esc(p.division)+'"></label>'+
   '<p>Fighter details apply to all linked rounds. Each round keeps its own video, timeline and bookmarks.</p>'+
   '<div class="controls"><button id="addRound" class="secondary">Add round</button><button id="detailsSave" class="primary">Save details</button></div><p class="err" id="error"></p>')
 function save(){
   const title=$('projectName').value.trim()
   if(!title){error('Enter a project name.');return false}
   for(const r of [p,...group(p)]){
     r.title=title
     for(const field of ['red','blue','division'])r[field]=$(field).value.trim()
   }
   store();redraw();return true
 }
 $('detailsSave').onclick=()=>{if(save())close()}
 $('addRound').onclick=()=>{if(save())importData(null,p)}
}
function download(file,type,content){
 const a=document.createElement('a'),href=URL.createObjectURL(content instanceof Blob?content:new Blob([content],{type}))
 a.href=href;a.download=file;document.body.append(a);a.click();a.remove()
 setTimeout(()=>URL.revokeObjectURL(href),60000);close()
}
function exportData(){
 const data={title:titleOf(project),duration:project.duration,source:project.source,red:project.red,blue:project.blue,division:project.division,round:project.round,
   method:project.method,segments:project.segments}
 const filename=data.title.replace(/[^a-z0-9_-]+/gi,'-').slice(0,80)||'fightcut'
 const bookmarked=project.segments.filter(s=>s.saved)
 const local=isVideo()&&canRender()
 dialog('Export timeline','<p><strong>'+esc(data.title)+'</strong><br>'+segmentCount(data)+' · '+clock(data.duration,true)+'</p>'+
 (local?option('render','film','Download current clip',clock(seg().start,true)+' – '+clock(seg().end,true))+
   (bookmarked.length?option('reel','library','Download highlight reel',bookmarked.length+' saved from this video in timeline order'):'')+
   '<p class="hint">Browser recording runs in real time. Keep this tab open. For frame-accurate cuts use FFmpeg.</p>':'')+
 option('json','doc','Timeline JSON','Reopen in Fightcut or compare against a reference')+
 option('csv','grid','Timeline CSV','Timecodes, positions, notes and review status')+
 option('edl','cut','Edit decision list','CMX 3600 · Choose a non-drop frame rate')+
 option('command','film','Cut this segment to MP4','Get a local FFmpeg command for the matching video'))
 if(local){
   $('render').onclick=()=>render([seg()],filename+'-clip')
   if(bookmarked.length)$('reel').onclick=()=>render(bookmarked,filename+'-reel')
 }
 $('json').onclick=()=>download(filename+'.json','application/json',JSON.stringify({...data,title:project.title},null,2))
 $('csv').onclick=()=>download(filename+'.csv','text/csv',toCSV(data))
 $('edl').onclick=()=>{
   dialog('Edit decision list','<label>Project frame rate (non-drop)'+select('exportRate',{'24':'24 fps','25':'25 fps','30':'30 fps','50':'50 fps','60':'60 fps'},readPref('exportRate'))+'</label><p>Use the integer time base of your editing sequence. Record time starts at one hour.</p><button id="getEdl" class="primary">Download EDL</button>')
   $('getEdl').onclick=()=>{
   const fps=Number($('exportRate').value)
   setPref('exportRate',fps)
   function tc(x){const f=Math.round(x*fps);return [Math.floor(f/(3600*fps)),Math.floor(f/(60*fps))%60,Math.floor(f/fps)%60,f%fps].map(pad).join(':')}
   const text=['TITLE: '+filename,'FCM: NON-DROP FRAME','']
   for(const [i,s] of data.segments.entries()){
    if(tc(s.end)===tc(s.start)||i>=999){message('Choose JSON for subframe cuts or lists over 999 segments.');close();return}
    text.push(`${String(i+1).padStart(3,'0')}  AX       V     C        ${tc(s.start)} ${tc(s.end)} ${tc(s.start+3600)} ${tc(s.end+3600)}`,'* LOC: '+names[s.state].toUpperCase(),'')
   }
   download(filename+'.edl','text/plain',text.join('\r\n'))
   }
 }
 if($('command'))$('command').onclick=()=>{
   dialog('Cut this segment',`<p>Use FFmpeg on your computer with the matching video named <strong>source.mp4</strong>. This exports segment ${current+1} with audio if present.</p>
   <code>ffmpeg -n -i source.mp4 -ss ${seg().start} -t ${+(seg().end-seg().start).toFixed(6)} -map 0:v:0 -map '0:a:0?' -c:v libx264 -c:a aac clip-${current+1}.mp4</code><button class="primary" id="copy">Copy command</button>`)
   $('copy').onclick=async()=>{try{await navigator.clipboard.writeText(document.querySelector('#inner code').textContent);$('copy').textContent='Copied'}catch{$('copy').textContent='Select the command to copy it'}}
 }
}
function job(title,description){
 const ctrl=new AbortController()
 dialog(title,'<p>'+esc(description)+'</p><progress max="1" value="0" id="completion"></progress><p id="jobInfo" aria-live="polite"></p><button class="secondary" id="cancel">Cancel</button>')
 const box=$('completion'),info=$('jobInfo')
 modal.addEventListener('close',()=>ctrl.abort(),{once:true})
 $('cancel').onclick=()=>{ctrl.abort();close()}
 return {
   signal:ctrl.signal,
   active:()=>!ctrl.signal.aborted&&box.isConnected&&modal.open,
   progress:value=>{box.value=value;info.textContent=pct(value)}
 }
}
async function render(segments,filename){
 const task=job('Rendering video','Keep this tab in the foreground until the download starts.')
 try{
   const {blob,extension}=await renderClips({url:urls.get(project.id),segments,signal:task.signal,progress:task.progress})
   if(task.active())download(filename+'.'+extension,blob.type,blob)
 }catch(err){
   if(task.active())dialog('Could not export video','<p>'+esc(err.message)+'</p><p>Use the FFmpeg export for this source.</p>')
 }
}
function analyze(){
 if(!isVideo())return importData(project)
 const training=projects.filter(p=>urls.has(p.id)&&new Set(p.segments.filter(reviewed).map(s=>s.state)).size>=2)
 const available=project.segments.filter(eligible)
 const options=training.map(p=>'<option value="'+p.id+'" '+(p===project?'selected':'')+'>'+esc(titleOf(p))+'</option>').join('')
 dialog('Analyze video','<p>Find visual changes in unlabeled footage. Cuts, notes, bookmarks and existing labels are protected.</p>'+
   (options?'<label>Use reviewed positions from<div class="select"><select id="training">'+options+'</select></div></label>':'')+
   '<p class="hint">Position suggestions need two or more different reviewed positions from a video. Match the camera angle. Similarity scores measure resemblance to your examples. Uncertain frames stay unlabeled.</p>'+
   '<label>Frames per second to scan<input type="number" id="scanRate" min="0.1" max="30" step="any" value="'+esc(readPref('scanRate')||5)+'"></label>'+
   (available.length?'<div class="controls"><button id="cuts" class="secondary">Find visual cuts</button>'+(options?'<button id="suggest" class="primary">Suggest positions</button>':'')+'</div>':'<p>There are no unreviewed, unlabeled intervals without notes or bookmarks.</p>')+
   '<p class="err" id="error"></p>')
 async function run(labels){
   const rate=$('scanRate').valueAsNumber
   if(!(rate>=.1&&rate<=30))return error('Use a sampling rate from 0.1 to 30.')
   const source=labels&&training.find(p=>p.id===$('training').value)
   const target=project
   const task=job(labels?'Comparing frames':'Looking for cuts','Scanning the video on this device.')
   try{
     const segments=await scanVideo({url:urls.get(target.id),rows:target.segments,rate,training:source?{url:urls.get(source.id),rows:source.segments}:null,signal:task.signal,progress:task.progress})
     if(!task.active()||target!==project)return
     setPref('scanRate',rate)
     const cuts=segments.length-project.segments.length
     const matches=segments.filter(s=>!project.segments.includes(s)&&s.state!=='unknown')
     if(!cuts&&!matches.length){dialog('Scan complete','<p>'+(labels?'No close visual matches. Try more reviewed examples from this camera.':'No abrupt visual cuts detected at this sampling rate.')+'</p>');return}
     before()
     if(labels)target.method='local'
     target.segments=segments
     changed();close()
     if(matches.length){seek(matches[0].start);message(matches.length+' suggestions ready to review')}
     else message(cuts+' visual cuts added')
   }catch(err){if(task.active())dialog('Scan stopped','<p>'+esc(err.message)+'</p>')}
 }
 if($('cuts'))$('cuts').onclick=()=>run(false)
 if($('suggest'))$('suggest').onclick=()=>run(true)
}
function metadata(url){
 return new Promise((resolve,reject)=>{
   const probe=document.createElement('video')
   probe.preload='metadata';probe.muted=true;probe.playsInline=true
   const fail=()=>reject(Error('Unreadable duration or codec. Try a browser-compatible H.264 MP4.'))
   probe.onloadedmetadata=()=>Number.isFinite(probe.duration)&&probe.duration>0&&probe.videoWidth&&probe.videoHeight?resolve(probe):fail()
   probe.onerror=fail;probe.src=url
 })
}
async function makeThumbs(p,probe){
 const map=new Map();thumbnails.set(p.id,map)
 const canvas=document.createElement('canvas');canvas.width=208;canvas.height=117
 for(const s of p.segments.slice(0,100)){
   if(!urls.has(p.id)||thumbnails.get(p.id)!==map)break
   const success=await new Promise(resolve=>{
     const timer=setTimeout(()=>resolve(false),4000)
     probe.onseeked=()=>{clearTimeout(timer);resolve(true)}
     probe.currentTime=s.start+Math.min(.2,(s.end-s.start)*.5)
   })
   if(!success)break
   canvas.getContext('2d').drawImage(probe,0,0,208,117)
   map.set(s.start,canvas.toDataURL('image/jpeg',.78))
   if(project===p){
    const i=p.segments.indexOf(s)
    const el=list.querySelector(`[data-idx="${i}"] .thumb`)
    if(el)el.outerHTML=thumb(s,p)
    if(!i)cover(p)
   }
 }
 probe.removeAttribute('src');probe.load()
}
function cover(p){
 const first=thumbnails.get(p.id)?.get(0)
 const card=$('projectCard')
 card.querySelector('i').hidden=!!first
 card.querySelector('img')?.remove()
 if(first){
   const still=new Image()
   still.src=first;still.alt=''
   card.prepend(still)
 }
}
function importData(attach=null,parent=null,dropped=[]){
 const allow=!!server?.enabled&&!attach
 const cloudLabel=allow?'<label class="check"><input id="cloud" type="checkbox">Analyze with Roboflow</label><p class="hint">Cloud analysis sends one image per '+server.every+' decoded frames to Roboflow and may cost money. Limit '+Math.floor(server.max_bytes/1048576)+' MiB, '+server.max_seconds+' seconds, '+server.max_frames+' frames.</p>':'<p class="hint">Analyze footage on this device from the timeline. Files stay local.</p>'
 const title=attach?'Attach matching footage':parent?'Add round':'Import footage'
 const round=parent?(Math.max(parent.round||1,...group(parent).map(p=>p.round))+1):null
 dialog(title,'<p>'+(attach?'Select the video for '+esc(titleOf(attach))+'. Expected duration '+attach.duration.toFixed(2)+' seconds.':parent?esc(parent.title)+' · Round '+round:'Choose a video, a timeline, or both.')+'</p>'+
 '<label>Video<input type="file" id="footage" accept="video/*,.mp4,.mov,.webm"></label>'+
 (!attach?'<label>Timeline<input type="file" id="dataFile" accept=".json,.csv"><span class="hint">Roboflow predictions, Fightcut JSON or timeline CSV.</span></label>'+
 '<label id="fpsBox" hidden>Prediction rows per second<input id="fps" type="number" min=".001" step="any"><span class="hint">Required for raw prediction rows. Use the rate at which the model sampled the source.</span></label>'+
 (!parent?'<label>Project name<input type="text" placeholder="Use file name" maxlength="100" id="name"></label>':'')+
 cloudLabel:'')+
 '<label class="check"><input type="checkbox" id="keep" '+(attach?.cached?'checked':'')+'>Keep source in this browser after reload</label>'+
 '<p class="err" hidden id="error"></p>'+
 '<div class="controls"><button id="cancel">Cancel</button><button id="load" class="primary">'+(attach?'Attach video':'Open in review')+'</button></div>')
 const ctrl=new AbortController()
 modal.addEventListener('close',()=>ctrl.abort(),{once:true})
 $('cancel').onclick=()=>{ctrl.abort();close()}
 if(!attach)$('dataFile').onchange=async()=>{
   const file=$('dataFile').files[0]
   $('fpsBox').hidden=true
   if(file){
     const header=(await file.slice(0,1024).text()).trimStart().split(/[\r\n]/)[0]
     if($('dataFile')?.files[0]===file)$('fpsBox').hidden=!/(^|,)\s*"?predictions"?\s*(,|$)/i.test(header)
   }
 }
 if(allow)$('cloud').onchange=()=>{$('load').textContent=$('cloud').checked?'Send samples and analyze':'Open in review'}
 for(const file of dropped){
   const target=/\.(json|csv)$/i.test(file.name)?$('dataFile'):$('footage')
   const transfer=new DataTransfer()
   transfer.items.add(file);target.files=transfer.files;target.dispatchEvent(new Event('change'))
 }
 $('load').onclick=async()=>{
  const media=$('footage').files[0], file=$('dataFile')?.files[0], cloud=!!$('cloud')?.checked
  const keep=$('keep').checked
  const btn=$('load'),label=btn.textContent
  const name=$('name')?.value.trim()||''
  if(!media&&!file)return error('Choose a file to continue.')
  if(cloud&&(!media||file||!/\.(mp4|mov)$/i.test(media.name)||media.size>server.max_bytes))return error('Cloud analysis requires one supported MP4 or MOV within the size limit and no timeline.')
  if(file?.size>60*1024*1024)return error('Convert CSVs larger than 60 MiB with the Python converter first.')
  btn.disabled=true;btn.textContent='Opening…'
  let url,probe,data,info={},frames=[]
  const fps=$('fps')?.valueAsNumber
  try{
    if(media){url=URL.createObjectURL(media);probe=await metadata(url)}
    if(attach)data=attach
    else if(file){
      const text=await file.text()
      data=parseTimeline(text,fps,frame=>frames.push(frame))
      if(text.trimStart().startsWith('{'))info=JSON.parse(text)
    }else if(cloud){
      if(probe.duration>server.max_seconds||probe.videoWidth*probe.videoHeight>server.max_pixels)throw Error('Source duration or resolution exceeds the server limits.')
      btn.textContent='Analyzing…'
      const response=await fetch('/api/analyze',{method:'POST',headers:{'Content-Type':'application/octet-stream','X-Fightcut-Token':server.token},body:media,signal:ctrl.signal})
      const res=await response.json()
      if(!response.ok)throw Error(res.error||'Analysis failed.')
      data=parseTimeline(JSON.stringify(res))
    }else{
      const duration=+probe.duration.toFixed(6)
      if(!(duration>0))throw Error('The video is empty.')
      data={duration,segments:[{start:0,end:duration,state:'unknown',confidence:null}]}
    }
    ctrl.signal.throwIfAborted()
    if(probe&&Math.abs(data.duration-probe.duration)>.05)throw Error('The timeline lasts '+data.duration.toFixed(2)+'s and the video lasts '+probe.duration.toFixed(2)+'s. Check the frame rate or source edit.')
    const original=(media||file).name.replace(/\.[^.]+$/,'')
    const importedTitle=info.title?.trim()||(!frames.length&&file&&data.title!=='Imported timeline'?data.title:'')
    const p=attach||{...data,id:'local-'+crypto.randomUUID(),kind:'local',title:parent?.title||name||importedTitle||original,source:cloud?'Roboflow':frames.length?'Imported predictions':file?'Imported timeline':'Manual labels'}
    if(!attach){
      for(const k of ['red','blue','division'])if(typeof info[k]==='string')p[k]=info[k].slice(0,48)
      if(info.method==='local')p.method='local'
      if(!parent&&Number.isSafeInteger(info.round)&&info.round>0&&info.round<Number.MAX_SAFE_INTEGER){
        p.round=info.round
        p.group=p.id
        const suffix=' · Round '+info.round
        if(!name&&p.title.endsWith(suffix)&&p.title.length>suffix.length)p.title=p.title.slice(0,-suffix.length)
      }
      if(frames.length)p.fps=fps
      if(parent){
        parent.group=parent.group||parent.id;parent.round=parent.round||1
        Object.assign(p,{group:parent.group,round,red:parent.red,blue:parent.blue,division:parent.division})
      }
      projects.push(p)
    }
    if(frames.some(f=>f.boxes.length))replays.set(p.id,frames)
    if(media){
      if(urls.has(p.id))URL.revokeObjectURL(urls.get(p.id))
      urls.set(p.id,url);p.filename=media.name;thumbnails.delete(p.id)
    }else if(file)p.filename=file.name
    const wasCached=p.cached
    p.cached=false
    close();openProject(p,attach?Math.min(t,p.duration):0);store()
    if(media)makeThumbs(p,probe).catch(()=>{})
    if(!file&&!cloud&&!attach)message('Split the video to label positions or choose Analyze.')
    try{
      if(keep&&(media||replays.has(p.id))){
        await cacheMedia(p.id,{file:media,frames:replays.get(p.id)})
        if(!projects.includes(p)){await forgetMedia(p.id);return}
        p.cached=true;store()
      }else if(wasCached)await forgetMedia(p.id)
    }catch{message('Could not save media in this browser. Keep the original to reattach later.')}
  }catch(e){
    if(url&&!Array.from(urls.values()).includes(url))URL.revokeObjectURL(url)
    if(!ctrl.signal.aborted&&btn.isConnected){error(e.message);btn.disabled=false;btn.textContent=label}
  }
 }
}
const refs=new Map()
function compareDialog(){
 const p=project
 dialog('Compare timelines',`<p>Measure agreement between the current timeline and a fully labeled reference for the same ${p.duration.toFixed(2)} seconds. For an accuracy test, use independent human annotations and unedited predictions.</p>
 <label>Reference labels<input type="file" id="refFile" accept=".json,.csv"><span class="hint">JSON or timeline CSV with start, end and state. Use elapsed seconds and cover the full video.</span></label>
 <p class="err" id="error" hidden></p>
 <button class="primary" id="compareNow">Compare labels</button>
 ${refs.has(p.id)?'<button class="secondary" id="again">Reuse last reference</button>':''}
 `)
 if($('again'))$('again').onclick=()=>report(refs.get(p.id))
 $('compareNow').onclick=async()=>{
    const file=$('refFile').files[0]
    if(!file)return error('Select your reference labels first.')
    try{
      const raw=await file.text()
      if(/^"?predictions"?[,\r\n]/i.test(raw.trim()))throw Error('Choose reviewed labels instead of raw prediction rows.')
      if(modal.open&&$('refFile'))report({data:parseTimeline(raw),label:file.name})
    }catch(e){if($('error'))error(e.message)}
 }
}
function report(ref){
 const result=compare(project,ref.data),tr=result.transitions
 refs.set(project.id,ref)
 const seconds=x=>x.toFixed(2)+'s'
 const score=x=>(x*100).toFixed(1)+'%'
 dialog('Timeline agreement',`<p>${esc(ref.label)}</p>
 <div class="stats">${[[score(result.time_accuracy),'Time matched'],[score(result.weighted_f1),'Weighted F1'],[tr.matched+'/'+(tr.matched+tr.missed),'Cuts matched']].map(([n,l])=>`<span class="hint"><strong>${n}</strong>${l}</span>`).join('')}</div>
 <table class="metrics"><thead><tr><th>Position</th><th>Current</th><th>Reference</th><th>F1</th></tr></thead><tbody>${Object.entries(result.states).map(([k,o])=>`<tr><td>${dot(k)}${names[k]}</td><td>${seconds(o.predicted_s)}</td><td>${seconds(o.reference_s)}</td><td>${score(o.f1)}</td></tr>`).join('')}</tbody></table>
 <p class="compareNote">${seconds(result.unknown_s)} unlabeled. Position changes count as a match within ±0.5s for the same transition. ${tr.missed} missed, ${tr.extra} extra. ${tr.matched?'Mean absolute timing error of matched cuts is '+seconds(tr.mean_absolute_error_s)+'.':''}</p>
 <h3>Disagreements · ${result.differences.length}</h3>
 ${result.differences.length?`<div class="diff">${result.differences.map(d=>`<button data-jump="${d.start}"><span>${clock(d.start,true)}</span> ${names[d.predicted]} vs ${names[d.reference]} · ${seconds(d.end-d.start)}</button>`).join('')}</div>`:''}
 <button class="primary" id="saveReport">Export comparison JSON</button>`)
 $('inner').querySelectorAll('button[data-jump]').forEach(b=>b.onclick=()=>{close();hub.review();resetSearch();renderList();seek(Number(b.dataset.jump));showRow()})
 $('saveReport').onclick=()=>download('fightcut-comparison.json','application/json',JSON.stringify({title:titleOf(project),reference:ref.label,...result},null,2))
}
function about(){
 dialog('Using Fightcut',`<p><strong>Choose your footage.</strong> Open local video and optional predictions or choose recorded detections in Fight library. Use Analyze to find visual cuts or suggest positions from reviewed footage.</p>
 <p><strong>Find a moment.</strong> Select a segment, click the timeline, or search by position, note, start time, controlling corner or transition such as “clinch to ground”. Select a position bar to find matching segments.</p>
 <p><strong>Review a cut.</strong> Pause on a transition and select Split. Select the segment heading or its In and Out times to edit the controlling fighter, notes or boundaries. A check mark records your review.</p>
 <p><strong>Build a clip list.</strong> Bookmark moments across rounds. Saved clips plays each selection up to its end and exports timecodes. Video files stay on your device during local review.</p>
 <p><strong>Check the result.</strong> Export JSON and compare it to an independent human timeline with the Python evaluator. Confidence scores are model estimates. This tool measures media time, including any replays, and does not score fights.</p>
 <button class="secondary" id="hotkeys">Keyboard shortcuts</button>`)
 $('hotkeys').onclick=keys
}
function source(){
 const p=project
 const frames=replays.get(p.id)
 dialog('About this project','<p>'+esc(p.source)+' · '+esc(p.filename||p.title)+'</p>'+
   (frames?'<p>'+frames.length+' prediction rows at '+p.fps+' rows per second. Detection boxes follow the dimensions in the source data.</p>':'')+
   (p.method==='local'?'<p>Local suggestions are based on visual similarity to reviewed footage. The scores are uncalibrated and camera dependent.</p>':'')+
   '<p>'+p.segments.filter(s=>s.reviewed).length+' of '+segmentCount(p)+' reviewed.</p>'+
   option('editDetails','edit','Edit fight details','Set fighter names, weight class and rounds')+
   (!isVideo()?option('linkMedia','film','Attach matching footage','Use video with the same duration and time base'):'')+
   '<button class="secondary" id="how">How to use Fightcut</button>')
 $('editDetails').onclick=fightDetails
 if($('linkMedia'))$('linkMedia').onclick=()=>importData(project)
 $('how').onclick=about
}
function keys(){
 dialog('Keyboard shortcuts',[['Play or pause','Space'],['Seek five seconds','← / →'],['Previous or next segment','[ / ]'],['Save or remove clip','B'],['Split at playhead','S'],['Edit segment','E'],['Undo last change','Ctrl / ⌘ Z'],['Fullscreen','F'],['Mute video','M'],['Search','/'],['Keyboard shortcuts','?']].map(([a,b])=>`<div class="helpLine">${a}<kbd>${b}</kbd></div>`).join(''))
}
function projectMenu(){
 dialog(titleOf(project),option('details','info','About this project',segmentCount(project))+
   option('editDetails','edit','Edit fight details','Fighter names, weight class or add round')+
   option('switch','library','Fight library','Change projects or manage footage')+
   option('saveData','download','Export timeline','JSON, CSV or edit decision list'))
 $('details').onclick=source
 $('editDetails').onclick=fightDetails
 $('switch').onclick=library
 $('saveData').onclick=exportData
}
function settings(){
 dialog('Settings','<label>Playback speed '+select('speed',Object.fromEntries([.25,.5,.75,1,1.25,1.5,2].map(n=>[n,n+'×'])),String(rate))+'</label>'+
   option('switch','library','Fight library','Open a project, import video or reattach footage')+
   option('guide','help','Using Fightcut','How to review, compare and export cuts')+
   option('shortcuts','keyboard','Keyboard shortcuts','Playback, editing and search')+
   '<p>'+storageMessage()+'</p>')
 $('speed').onchange=()=>{rate=Number($('speed').value);v.playbackRate=rate;setPref('rate',rate)}
 $('switch').onclick=library
 $('guide').onclick=about
 $('shortcuts').onclick=keys
}
function setReviewer(name){
 $('who').textContent=name||'Reviewer'
 $('avatar').textContent=initials(name)||'•'
}
function profile(){
 dialog('Reviewer profile','<label>Display name<input id="displayName" type="text" maxlength="32" value="'+esc(readPref('name'))+'"></label><p>Your name and settings are stored in this browser.</p><button class="primary" id="updateProfile">Save profile</button>')
 $('updateProfile').onclick=()=>{
   const name=$('displayName').value.trim()
   setReviewer(name);setPref('name',name);close()
 }
}
function findBy(state='',status=''){
 if(modal.open)close()
 pause();resetSearch();filter=state;condition=status;renderList();hub.results()
}
function notifications(){
 const left=project.segments.filter(s=>!s.reviewed)
 const low=left.filter(s=>s.confidence==null||s.confidence<.8)
 dialog('Review updates','<p>'+esc(titleOf(project))+'</p>'+
   (left.length?option('pending','time',left.length+' unreviewed','View outstanding segments'):'<p>All segments reviewed.</p>')+
   (low.length?option('uncertain','wave',low.length+' need a closer look','Unscored or below 80% confidence'):'')+
   option('showSaved','bookmark','Saved clips · '+totalSaved(),'View bookmarks across all projects'))
 if(left.length)$('pending').onclick=()=>findBy('','pending')
 if(low.length)$('uncertain').onclick=()=>findBy('','uncertain')
 $('showSaved').onclick=saved
}
function progress(){
 findBy('',project.segments.every(s=>s.reviewed)?'reviewed':'pending')
}
function showSearch(){renderList();hub.results();list.scrollTop=0}
document.querySelectorAll('[data-icon]').forEach(el=>el.insertAdjacentHTML('afterbegin',icon(el.dataset.icon)))
for(const [key,name] of Object.entries(names))$('position').add(new Option(name,key))
timeline=setupTimeline({
 read:()=>({project,t,url:urls.get(project?.id)||''}),seek,pause,select:jump,clock,
 paint:(canvas,time,p)=>draw(canvas,time,p,true)
})
hub=setupDashboard({
 read:()=>({project,s:seg(),totalSaved:totalSaved(),video:isVideo(),replay:replays.has(project?.id),rounds:group(project)}),clock,names,pause,
 reveal:redraw,
 findPosition:state=>findBy(state)
})
for(const [id,action] of Object.entries({
 close,brand:()=>project?hub.show():about(),home:hub.show,startImport:()=>importData(),firstLibrary:library,firstReplay:recorded,firstHelp:about,analyze,review:hub.review,resume:hub.review,settings,profile,activity:notifications,
 boutMenu:projectMenu,fighters:fightDetails,projectCard:fightDetails,meter:progress,
 library,saved,railSaved:saved,filters,source,split,edit:()=>edit(),undo,compare:compareDialog,
 import:()=>importData(),export:exportData,mark:()=>bookmark(),saveCut:()=>bookmark(),
 inpoint:()=>edit('start'),outpoint:()=>edit('end'),
 media:toggle,play:toggle,prev:()=>jump(current-1),next:()=>jump(current+1),sound:mute,full,
 find:()=>{$('search').focus();showSearch()},hideResults:()=>hub.results(false),
 activeFilter:()=>{filter='';condition='';showSearch()}
}))$(id).onclick=action
modal.onclick=e=>{if(e.target===modal){
 const r=modal.getBoundingClientRect()
 if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)close()
}}
$('search').oninput=showSearch
$('search').onfocus=showSearch
$('search').onclick=()=>{if($('results').hidden)showSearch()}
$('search').onkeydown=e=>{
 if(e.key==='Enter'){e.preventDefault();list.querySelector('.jump')?.click()}
 if(e.key==='ArrowDown'){e.preventDefault();list.querySelector('.jump')?.focus()}
}
document.addEventListener('pointerdown',e=>{if(!$('finder').contains(e.target))hub.results(false)})
document.addEventListener('focusin',e=>{if(!$('finder').contains(e.target))hub.results(false)})
$('roundBox').onclick=e=>{
 const next=group(project).find(p=>p.id===e.target.closest('button')?.dataset.id)
 if(next&&next!==project)openProject(next,0,false)
}
$('position').onchange=()=>{
 pause()
 const s=seg(),value=$('position').value
 if(value===s.state)return
 before();s.state=value;s.confidence=null;s.reviewed=value!=='unknown';changed();message('Position updated')
}
$('seek').oninput=()=>seek(Number($('seek').value))
$('media').onkeydown=e=>{if(e.key==='Enter')toggle()}
list.onclick=e=>{
 const item=e.target.closest('.row')
 if(!item)return
 const i=Number(item.dataset.idx)
 if(e.target.closest('.bookmark'))bookmark(project,i)
 else{pause();jump(i);hub.review();$('media').focus({preventScroll:true})}
}
window.addEventListener('keydown',e=>{
 if(modal.open||e.defaultPrevented||!project)return
 if(e.key==='Escape'){
   if(!$('results').hidden){hub.results(false);$('search').blur();return}
   if(stage.classList.contains('big'))stage.classList.remove('big')
   else if(!document.fullscreenElement&&!hub.home())hub.show()
   return
 }
 if(['INPUT','SELECT','TEXTAREA'].includes(e.target.tagName)||e.altKey)return
 if(e.ctrlKey||e.metaKey){
  if(e.key.toLowerCase()==='z'){e.preventDefault();undo()}
  return
 }
 if(e.key===' '&&e.target.tagName==='BUTTON'&&e.target.matches(':focus-visible'))return
 const editActions=hub.home()?{}:{b:()=>bookmark(),e:()=>edit(),s:split}
 const action={' ':toggle,arrowleft:()=>seek(t-5),arrowright:()=>seek(t+5),'[':()=>jump(current-1),']':()=>jump(current+1),f:full,m:mute,'/':()=>$('search').focus(),'?':keys,...editActions}[e.key.toLowerCase()]
 if(action){e.preventDefault();action()}
})
window.addEventListener('pagehide',remember)
document.addEventListener('visibilitychange',()=>{if(document.hidden)pause()})
$('drop').ondragover=e=>{e.preventDefault();$('drop').classList.add('dragging')}
$('drop').ondragleave=()=>$('drop').classList.remove('dragging')
$('drop').ondrop=e=>{
 e.preventDefault()
 $('drop').classList.remove('dragging')
 importData(null,null,Array.from(e.dataTransfer.files))
}
restore()
setReviewer(readPref('name'))
const savedRate=Number(readPref('rate'))
if([.25,.5,.75,1,1.25,1.5,2].includes(savedRate))rate=savedRate
let recent
try{recent=JSON.parse(readPref('current'))}catch{}
const lastProject=projects.find(p=>p.id===recent?.id)||projects[0]
if(location.protocol==='http:'&&location.hostname==='127.0.0.1'){
 try{
   const res=await fetch('/api/status')
   if(res.ok&&res.headers.get('content-type')?.includes('application/json'))server=await res.json()
 }catch{}
}
if(lastProject){
 await Promise.all(projects.map(restoreMedia))
 openProject(lastProject,lastProject.id===recent?.id&&Number.isFinite(recent.time)?recent.time:0,false)
 if(modal.open&&$('add'))library()
}
function startProject(){
 if(location.hash==='#sample')recorded()
 else if(location.hash==='#review')project?hub.review():importData()
 else if(!location.hash)hub.show()
}
window.addEventListener('hashchange',startProject)
if(location.hash)startProject()
