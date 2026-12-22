import {parseTimeline,toCSV,clipsCSV} from './io.mjs'
import {compare} from './metrics.mjs'
import {icon} from './icons.mjs'
import {setupDashboard} from './dashboard.mjs'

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
const rounds=[
 [[0,1,96],[26,6,92],[42,3,95],[68,4,74],[77,8,98],[115,2,91],[139,7,88],[169,4,78],[177,5,97],[216,6,93],[235,3,90],[278,1,97]],
 [[0,5,97],[53,2,91],[71,7,90],[107,4,74],[114,1,97],[150,6,94],[183,3,89],[206,4,72],[216,8,99],[275,2,91]],
 [[0,8,98],[42,6,94],[58,3,93],[98,4,78],[115,5,95],[156,2,94],[191,7,87],[230,4,79],[242,1,96]]
]
function demo(n){
 const data=rounds[n-1]
 const segments=data.map(([start,pic,score],i)=>{
   const state=['','standing','clinch','ground','scramble','standing','clinch','ground','standing'][pic]
   return {start,end:data[i+1]?.[0]??300,state,pic,confidence:score/100,control:pic===7?'blue':pic===3||pic===2?'red':undefined}
 })
 return {id:'demo'+n,title:'Rivers vs Kovac',duration:300,kind:'demo',round:n,segments}
}
const projects=rounds.map((_,i)=>demo(i+1))
const urls=new Map(), thumbnails=new Map(), histories=new Map()
let project=projects[0], t=0, current=-1, filter='', condition='', playing=false,rate=1,last=0,raf,stopAt=null,toastTimer,storageOK=true,frames=[],server=null
const key='fightcut.projects.1'
const seg=()=>project.segments[current]
const totalSaved=()=>projects.reduce((count,p)=>count+p.segments.filter(s=>s.saved).length,0)
const isVideo=()=>urls.has(project.id)
const status=()=>{$('saveInfo').textContent=storageOK?'Edits saved in this browser':'Session only · Export your edits before closing'}
function message(s){
 clearTimeout(toastTimer);$('toast').textContent=s;$('toast').hidden=false
 toastTimer=setTimeout(()=>$('toast').hidden=true,3100)
}
function store(){
 try{localStorage.setItem(key,JSON.stringify(projects));storageOK=true}
 catch{if(storageOK)message('Storage unavailable. Export your edits before closing.');storageOK=false}
 status()
}
function restore(onlySample=false){
 try{
  const saved=JSON.parse(localStorage.getItem(key)||'[]')
  for(const record of saved){
    if((record.id==='sample')!==onlySample)continue
    const p=parseTimeline(JSON.stringify(record))
    if(!/^(demo[123]|sample|local-[a-z0-9-]+)$/.test(record.id))continue
    const original=projects.find(x=>x.id===record.id)
    if(original){
      if(original.kind==='demo')p.segments.forEach((s,i)=>s.pic=Number(record.segments[i].pic)||1)
      original.segments=p.segments
    }else if(record.id.startsWith('local-'))projects.push({...p,id:record.id,kind:'local',filename:record.filename||'',source:record.source||'Timeline'})
  }
 }catch{storageOK=false}
 status()
}
async function loadSample(){
 const response=await fetch('./sample.csv')
 if(!response.ok)throw Error('Could not load the tracking example.')
 const raw=await response.text()
 const data=parseTimeline(raw,30)
 frames=raw.trim().split(/\r?\n/).slice(1).map(row=>{
   const a=JSON.parse(row.slice(1,row.lastIndexOf('",')).replaceAll('""','"'))
   return a.predictions.map(d=>({name:d.class,score:d.confidence,x:(d.x-d.width/2)/a.image.width,y:(d.y-d.height/2)/a.image.height,w:d.width/a.image.width,h:d.height/a.image.height}))
 })
 projects.push({...data,title:'Test video switch',id:'sample',kind:'sample'})
}
function dialog(title,html){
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
 if(p.kind!=='sample'){
   const s=p.segments.find(a=>a.start<=time&&time<a.end)||p.segments.at(-1)
   ctx.textAlign='center';ctx.fillStyle=colors[s.state];ctx.font='italic 700 64px Barlow,sans-serif';ctx.fillText(names[s.state].toUpperCase(),w/2,h*.47)
   ctx.font='26px DM,sans-serif';ctx.fillStyle='#b3bdcb';ctx.fillText('Timeline only  ·  Attach footage in Library',w/2,h*.57);return
 }
 const i=Math.min(frames.length-1,Math.floor(time*30))
 const width=h*3024/1892,labels=[]
 ctx.textAlign='left'
 for(const d of frames[i]||[]){
   const c=d.name.includes('Standing')?colors.standing:d.name.includes('Ground')?colors.ground:d.name.includes('Clinch')?colors.clinch:'#abb4c0'
   const x=(w-width)/2+d.x*width,y=d.y*h
   ctx.fillStyle=c+'1c';ctx.fillRect(x,y,d.w*width,d.h*h)
   ctx.lineWidth=thumb?7:3;ctx.strokeStyle=c;ctx.strokeRect(x,y,d.w*width,d.h*h)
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
 if(src||s.pic)return `<span class="thumb"><img alt="" src="${src||'stills/'+s.pic+'.jpg'}"></span>`
 if(p.kind==='sample')return `<canvas class="thumb" width="330" height="186" data-frame="${s.start}"></canvas>`
 return `<span class="thumb" style="--c:${colors[s.state]}">${icon('film')}</span>`
}
function paintThumbs(container,p){container.querySelectorAll('canvas[data-frame]').forEach(el=>draw(el,Number(el.dataset.frame),p,true))}
function row(p,s,i){
 const short=p.duration<60||s.end-s.start<1||!Number.isInteger(s.start)||!Number.isInteger(s.end)
 const note=[s.control? (s.control==='red'?'Red':'Blue')+' control':'',s.notes||''].filter(Boolean).join(' · ')
 return `<div role="listitem" class="row ${project===p&&i===current?'current':''}" data-idx="${i}">
   <button class="jump" title="Jump to ${clock(s.start,true)}">${thumb(s,p)}
   <span class="meta"><span class="label">${dot(s.state)}${names[s.state]}</span><small>${clock(s.start,short)} – ${clock(s.end,short)}</small>
   ${note&&p.kind!=='demo'?`<span class="note" title="${esc(note)}">${esc(note)}</span>`:''}</span></button>
   <span class="score ${s.confidence!=null&&s.confidence<.8?'warn':''}" title="${s.reviewed?'Reviewed':p.kind==='demo'?'Illustrative confidence':'Model confidence'}">${s.reviewed?icon('check'):pct(s.confidence)}</span>
   <button class="bookmark ${s.saved?'on':''}" aria-pressed="${!!s.saved}" aria-label="${s.saved?'Unsave':'Save'} clip at ${clock(s.start,true)}" title="${s.saved?'Remove from saved clips':'Save clip'}">${icon('bookmark')}</button>
 </div>`
}
function matches(s,i){
 if(filter&&s.state!==filter)return false
 if(condition==='saved'&&!s.saved||condition==='uncertain'&&(s.reviewed||s.confidence>=.8)||condition==='reviewed'&&!s.reviewed)return false
 const prev=project.segments[i-1]
 const phrase=prev?names[prev.state]+' to '+names[s.state]:''
 const corpus=[names[s.state],s.state,phrase,s.control?s.control+' control':'',s.notes,clock(s.start,true),clock(s.end,true)].join(' ').toLowerCase()
 return corpus.includes($('search').value.trim().toLowerCase())
}
const conditions={saved:'Saved clips',uncertain:'Needs review',reviewed:'Reviewed'}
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
function renderTimeline(){
 const {duration,segments}=project
 const steps=duration===300?10:4
 $('ticks').innerHTML=Array.from({length:steps+1},(_,i)=>`<span style="left:${100*i/steps}%">${clock(duration*i/steps,duration<60)}</span>`).join('')
 const totals={}
 $('track').innerHTML=segments.map((s,i)=>{
   const n=s.end-s.start
   totals[s.state]=(totals[s.state]||0)+n
   return `<button data-n="${i}" style="--c:${colors[s.state]};width:${n/duration*100}%" title="${names[s.state]} · ${clock(s.start,true)} – ${clock(s.end,true)}" aria-label="Seek to ${names[s.state]} at ${clock(s.start,true)}"></button>`
 }).join('')
 $('legend').innerHTML=Object.keys(names).filter(k=>totals[k]).map(k=>`<button data-key="${k}" title="Filter ${names[k]} · ${pct(totals[k]/duration)}">${dot(k)}${names[k]} <b>${clock(totals[k],duration<60)}</b></button>`).join('')
}
function count(){
 $('nSaved').textContent=totalSaved();$('nSaved').hidden=!totalSaved()
 $('mark').className='overIcon bookmark'+(seg().saved?' on':'')
 $('mark').ariaPressed=String(!!seg().saved)
 $('mark').ariaLabel=$('mark').title=seg().saved?'Remove from saved clips':'Save clip'
}
function update(x,force=false){
 t=clamp(x,0,project.duration)
 const pos=(t/project.duration*100)+'%'
 $('elapsed').textContent=clock(t,project.duration<60||(!playing&&!Number.isInteger(t)))
 $('seek').value=t;$('seek').style.setProperty('--p',pos);$('pointer').style.left=pos
 const next=project.segments.findIndex(s=>s.end>t)
 const idx=next<0?project.segments.length-1:next
 if(idx!==current||force){
   current=idx
   const s=seg()
   if(s.pic)$('still').src='stills/'+s.pic+'.jpg'
   const extra=s.reviewed?'Reviewed':pct(s.confidence)
   $('state').innerHTML=dot(s.state)+names[s.state]+(extra?'<small>'+extra+'</small>':'')
   count()
   list.querySelector('.current')?.classList.remove('current')
   list.querySelector(`[data-idx="${idx}"]`)?.classList.add('current')
   if(!force)showRow()
 }
 if(!$('visual').hidden)draw($('visual'),t,project)
}
function segmentCount(p){
 const n=p.segments.length
 return n+' segment'+(n===1?'':'s')
}
function redraw(){
 const p=project
 const info=p.kind==='demo'?['Lightweight','3 rounds','5 min each']
   :p.kind==='sample'?['Roboflow','675 frames','30 fps assumed']
   :[p.source,clock(p.duration,true),segmentCount(p)]
 $('subtitle').innerHTML=info.map(esc).join('<i></i>')
 renderList();renderTimeline();update(t,true)
 $('undo').disabled=!histories.get(project.id)?.length
}
let hub
function openProject(p,start=0,enter=true){
 if(enter)hub?.review()
 pause();project=p;current=-1;t=start;resetSearch()
 const demoMode=p.kind==='demo'
 $('title').innerHTML=demoMode?'Rivers <span>vs</span> Kovac':esc(p.title)
 $('source').innerHTML=icon('info')+(demoMode?'Illustrated demo':p.kind==='sample'?'Model output':isVideo()?'Local video':'Timeline only')
 $('roundBox').hidden=!demoMode
 if(demoMode)$('round').value=p.round
 $('seek').max=p.duration;$('length').textContent=clock(p.duration,p.duration<60)
 $('still').hidden=!demoMode;$('visual').hidden=isVideo()||demoMode
 v.hidden=$('sound').hidden=!isVideo()
 if(isVideo()){
   if(v.src!==urls.get(p.id))v.src=urls.get(p.id)
   v.currentTime=start;v.playbackRate=rate
 }else{v.removeAttribute('src');v.load()}
 redraw();showRow()
}
function pause(){
 playing=false;cancelAnimationFrame(raf);v.pause();stopAt=null
 $('play').innerHTML=icon('play');$('play').ariaLabel='Play'
}
function seek(x){
 const dest=clamp(x,0,project.duration)
 if(isVideo())v.currentTime=dest
 update(dest);last=performance.now()
}
function tick(now){
 if(!playing)return
 const time=isVideo()?v.currentTime:t+Math.max(0,now-last)/1000*rate
 last=now
 if(time>=(stopAt??project.duration)||isVideo()&&v.ended){
   const end=stopAt?Math.max(0,stopAt-.001):project.duration
   pause();seek(end);return
 }
 update(time);raf=requestAnimationFrame(tick)
}
function play(end=null){
 if(t>=project.duration-.001)seek(0)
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
 stack.push(structuredClone(p.segments));if(stack.length>30)stack.shift()
 histories.set(p.id,stack)
}
function changed(){store();redraw()}
function undo(){
 const stack=histories.get(project.id)
 if(!stack?.length)return
 project.segments=stack.pop();changed();message('Last change undone')
}
function bookmark(p=project,i=current){
 before(p);const s=p.segments[i];s.saved=!s.saved;changed()
 message(s.saved?'Clip saved':'Clip removed')
}
function split(){
 pause()
 const s=seg(),cut=Number(t.toFixed(6))
 if(cut-s.start<.01||s.end-cut<.01){message('Move the playhead inside a segment to split it.');return}
 before()
 project.segments.splice(current,1,{...s,end:cut},{...s,start:cut,saved:false,reviewed:false})
 t=cut;changed();showRow();message('Segment split at '+clock(cut,true))
}
function edit(){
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
 <div class="controls">${prev?'<button id="merge">Merge left</button>':''}<button id="previewClip" class="secondary">Play clip</button><button id="apply" class="primary">Save</button></div>`)
 $('previewClip').onclick=()=>{close();seek(s.start);play(s.end)}
 if(prev)$('merge').onclick=()=>{
   before()
   prev.end=s.end;prev.confidence=null;prev.reviewed=false;prev.saved=prev.saved||!!s.saved
   prev.notes=[prev.notes,s.notes].filter(Boolean).join(' · ')
   project.segments.splice(current,1);close();changed();message('Merged with previous segment. Kept its position.')
 }
 $('apply').onclick=()=>{
   const a=$('start').valueAsNumber,b=$('end').valueAsNumber,k=$('stateEdit').value
   if(!(b>a&&(!prev||a>prev.start)&&(!next||b<next.end)))return error('Keep the cuts inside the two neighboring segments and the end after the start.')
   before()
   if(a!==s.start){prev.end=a;prev.reviewed=false;prev.confidence=null}
   if(b!==s.end){next.start=b;next.reviewed=false;next.confidence=null}
   if(a!==s.start||b!==s.end||k!==s.state)s.confidence=null
   Object.assign(s,{start:a,end:b,state:k,notes:$('notes').value.trim(),control:$('control').value||undefined,reviewed:$('verified').checked})
   close();seek(clamp(t,a,Math.max(a,b-.001)));changed();message('Segment updated')
 }
}
function error(s){$('error').textContent=s;$('error').hidden=false}
function filters(){
 dialog('Filter segments',`<label>Position ${select('byState',{'':'All positions',...names},filter)}</label>
 <label>Status ${select('byStatus',{'':'All segments',...conditions},condition)}</label>
 <p>Needs review includes unreviewed segments below 80% confidence or without a score.</p>
 <div class="controls"><button id="reset">Clear all</button><button id="apply" class="primary">Apply filters</button></div>`)
 $('reset').onclick=()=>{resetSearch();renderList();close()}
 $('apply').onclick=()=>{filter=$('byState').value;condition=$('byStatus').value;renderList();list.scrollTop=0;close()}
}
function saved(){
 const items=projects.filter(p=>p.segments.some(s=>s.saved))
 dialog('Saved clips',items.length?items.map(p=>`<div data-project="${p.id}"><h3>${esc(titleOf(p))}</h3>${p.segments.map((s,i)=>s.saved?row(p,s,i):'').join('')}</div>`).join('')+option('saveCuts','download','Export clip list','CSV with timecodes and notes from all projects'):'<div class="empty">Use the bookmark on a segment to add it here.<button id="backToReview" class="secondary">Back to review</button></div>')
 if(!items.length){$('backToReview').onclick=close;return}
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
 const others=projects.filter(p=>p.kind==='local')
 const sample=projects.find(p=>p.id==='sample')
 dialog('Library',`<h3>Included projects</h3>
 ${option('demo','film','Rivers vs Kovac','Three illustrated rounds · Fictional example')}
 ${sample?option('sample','wave','Test video switch','675 saved Roboflow frames · Detection replay · 22.5s'):'<p>The example CSV is unavailable.</p>'}
 ${others.length?'<h3>My projects</h3>':''}
 ${others.map(p=>option(p.id,'doc',p.title,clock(p.duration,true)+' · '+segmentCount(p)+' · '+(urls.has(p.id)?'Video attached':'Timeline only'))).join('')}
 ${project.kind!=='demo'?`<h3>Current project</h3><p>${esc(project.title)}</p><button id="attach" class="secondary">${icon('film')} ${isVideo()?'Replace':'Attach'} matching video</button>`:''}
 ${project.kind==='local'?'<button class="danger" id="remove">Remove current project</button>':'<button id="restore">Reset current example</button>'}
 <button id="add" class="primary">${icon('upload')} Import footage or timeline</button>
 <p>Timelines stay in this browser. Reattach the same video after reloading. Export a copy to keep your edits.</p>`)
 $('demo').onclick=()=>{close();openProject(projects[0])}
 if(sample)$('sample').onclick=()=>{close();openProject(sample)}
 for(const p of others)$(p.id).onclick=()=>{close();openProject(p)}
 if($('attach'))$('attach').onclick=()=>importData(project)
 $('add').onclick=()=>importData()
 if($('remove'))$('remove').onclick=()=>{
   dialog('Remove project?',`<p>This removes the timeline and bookmarks for <strong>${esc(project.title)}</strong> from this browser. Your original video file stays on your device.</p><div class="controls"><button id="cancel">Cancel</button><button id="confirm" class="secondary danger">Remove</button></div>`)
   $('cancel').onclick=library
   $('confirm').onclick=()=>{
      const target=project
      projects.splice(projects.indexOf(target),1);histories.delete(target.id);close();openProject(projects[0])
      if(urls.has(target.id))URL.revokeObjectURL(urls.get(target.id))
      urls.delete(target.id);thumbnails.delete(target.id);store()
   }
 }
 if($('restore'))$('restore').onclick=async()=>{
   const fresh=project.kind==='sample'?parseTimeline(await (await fetch('./sample.csv')).text(),30):demo(project.round)
   before();project.segments=fresh.segments;close();resetSearch();changed();message('Example restored. Use Undo to reverse.')
 }
}
function download(file,type,content){
 const a=document.createElement('a'),href=URL.createObjectURL(new Blob([content],{type}))
 a.href=href;a.download=file;document.body.append(a);a.click();a.remove()
 setTimeout(()=>URL.revokeObjectURL(href),60000);close()
}
function exportData(){
 const data={title:titleOf(project),duration:project.duration,source:project.kind==='demo'?'Fictional illustrated example':project.kind==='sample'?'testVideoSwitch.csv at assumed 30 fps':project.source,
   segments:project.segments.map(({pic,...s})=>s)}
 const filename=(data.title.replace(/[^a-z0-9_-]+/gi,'-').slice(0,80)||'fightcut')
 const prefix=project.kind==='demo'?'example-':''
 dialog('Export timeline',`<p><strong>${esc(data.title)}</strong><br>${segmentCount(data)} · ${clock(data.duration,true)}</p>
 ${option('json','doc','Timeline JSON','Reopen in Fightcut or evaluate against human labels')}
 ${option('csv','grid','Timeline CSV','Timecodes, positions, notes and review status')}
 ${option('edl','cut','Edit decision list','CMX 3600 · Video only · 30 fps, non-drop frame')}
 ${project.kind!=='demo'?option('command','film','Cut this segment to MP4','Get the local FFmpeg command for the selected clip'):''}
 <p>${project.kind==='demo'?'This is a fictional example with illustrated stills and simulated scores.':'Timeline exports contain metadata. Source video remains on your device.'}</p>`)
 $('json').onclick=()=>download(prefix+filename+'.json','application/json',JSON.stringify(data,null,2))
 $('csv').onclick=()=>download(prefix+filename+'.csv','text/csv',toCSV(data))
 $('edl').onclick=()=>{
   function tc(x){const f=Math.round(x*30);return [Math.floor(f/108000),Math.floor(f/1800)%60,Math.floor(f/30)%60,f%30].map(pad).join(':')}
   const text=['TITLE: '+prefix+filename,'FCM: NON-DROP FRAME','']
   for(const [i,s] of data.segments.entries()){
    if(tc(s.end)===tc(s.start)||i>=999){message('Choose JSON for subframe cuts or lists over 999 segments.');close();return}
    text.push(`${String(i+1).padStart(3,'0')}  AX       V     C        ${tc(s.start)} ${tc(s.end)} ${tc(s.start+3600)} ${tc(s.end+3600)}`,'* LOC: '+names[s.state].toUpperCase(),'')
   }
   download(prefix+filename+'.edl','text/plain',text.join('\r\n'))
 }
 if($('command'))$('command').onclick=()=>{
   dialog('Cut this segment',`<p>Use FFmpeg on your computer with the matching video named <strong>source.mp4</strong>. This exports segment ${current+1} with audio if present.</p>
   <code>ffmpeg -n -i source.mp4 -ss ${seg().start} -t ${+(seg().end-seg().start).toFixed(6)} -map 0:v:0 -map '0:a:0?' -c:v libx264 -c:a aac clip-${current+1}.mp4</code><button class="primary" id="copy">Copy command</button>`)
   $('copy').onclick=async()=>{try{await navigator.clipboard.writeText(document.querySelector('#inner code').textContent);$('copy').textContent='Copied'}catch{$('copy').textContent='Select the command to copy it'}}
 }
}
function metadata(url){
 return new Promise((resolve,reject)=>{
   const probe=document.createElement('video')
   probe.preload='metadata';probe.muted=true;probe.playsInline=true
   const fail=()=>reject(Error('Unreadable duration or codec. Try a browser-compatible H.264 MP4.'))
   probe.onloadedmetadata=()=>Number.isFinite(probe.duration)&&probe.duration>0?resolve(probe):fail()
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
   }
 }
 probe.removeAttribute('src');probe.load()
}
function importData(attach=null){
 const allow=!!server?.enabled&&!attach
 dialog(attach?'Attach matching footage':'Import footage',`<p>${attach?'Select the video for '+esc(attach.title)+'. Expected duration '+attach.duration.toFixed(2)+' seconds.':'Choose a video, a timeline, or both. With video alone you can label positions by hand.'}</p>
 <label>Video<input type="file" id="footage" accept="video/*,.mp4,.mov,.webm"></label>
 ${!attach?`<label>Timeline<input type="file" id="dataFile" accept=".json,.csv"><span class="hint">Roboflow predictions CSV, Fightcut JSON, or CSV with start, end and state.</span></label>
 <label id="fpsBox" hidden>Prediction rows per second<input id="fps" type="number" min=".001" step="any" value="30"><span class="hint">Used only for Roboflow CSV without timestamps.</span></label>
 <label>Project name<input type="text" placeholder="Use file name" maxlength="100" id="name"></label>
 ${allow?'<label class="check"><input id="cloud" type="checkbox">Analyze with Roboflow</label><p class="hint">Cloud analysis sends every sixth frame to Roboflow and may cost money. A 5-minute 30 fps video uses 1,500 requests. Use authorized MP4 or MOV up to 256 MiB and 5 minutes.</p>':'<p class="hint">Files stay on this device. Automatic labeling of new footage requires the local Python app and your own Roboflow key.</p>'}`:''}
 <p class="err" hidden id="error"></p>
 <div class="controls"><button id="cancel">Cancel</button><button id="load" class="primary">${attach?'Attach video':'Open in review'}</button></div>`)
 const ctrl=new AbortController()
 modal.addEventListener('close',()=>ctrl.abort(),{once:true})
 $('cancel').onclick=close
 if(!attach)$('dataFile').onchange=()=>{$('fpsBox').hidden=!$('dataFile').files[0]?.name.match(/\.csv$/i)}
 if(allow)$('cloud').onchange=()=>{$('load').textContent=$('cloud').checked?'Send samples and analyze':'Open in review'}
 $('load').onclick=async()=>{
  const media=$('footage').files[0], file=$('dataFile')?.files[0], cloud=!!$('cloud')?.checked
  const btn=$('load'),label=btn.textContent
  const title=$('name')?.value.trim()||''
  if(!media&&!file)return error('Choose a file to continue.')
  if(cloud&&(!media||file||!/\.(mp4|mov)$/i.test(media.name)||media.size>256*1024*1024))return error('Cloud analysis requires a single MP4 or MOV up to 256 MiB without a timeline.')
  if(file?.size>60*1024*1024)return error('Convert CSVs larger than 60 MiB with the Python converter first.')
  btn.disabled=true;btn.textContent='Opening…'
  let url,probe,data
  try{
    if(media){url=URL.createObjectURL(media);probe=await metadata(url)}
    if(attach)data=attach
    else if(file)data=parseTimeline(await file.text(),Number($('fps').value))
    else if(cloud){
      if(probe.duration>300.05)throw Error('Choose up to five minutes of video.')
      btn.textContent='Analyzing…'
      const response=await fetch('/api/analyze',{method:'POST',headers:{'Content-Type':'application/octet-stream','X-Fightcut-Token':server.token},body:media,signal:ctrl.signal})
      const res=await response.json()
      if(!response.ok)throw Error(res.error||'Analysis failed.')
      data=parseTimeline(JSON.stringify(res))
    }else{
      const duration=+probe.duration.toFixed(6)
      data={duration,segments:[{start:0,end:duration,state:'unknown',confidence:null}]}
    }
    if(ctrl.signal.aborted)throw Error('Canceled.')
    if(probe&&Math.abs(data.duration-probe.duration)>.05)throw Error(`The timeline lasts ${data.duration.toFixed(2)}s and the video lasts ${probe.duration.toFixed(2)}s. Check the frame rate or the source edit.`)
    const p=attach||{...data,id:'local-'+crypto.randomUUID(),kind:'local',title:title||data.title||media.name.replace(/\.[^.]+$/,''),source:cloud?'Roboflow':file?'Imported timeline':'Manual labels'}
    if(!attach)projects.push(p)
    if(media){
      if(urls.has(p.id))URL.revokeObjectURL(urls.get(p.id))
      urls.set(p.id,url);p.filename=media.name
    }
    close();openProject(p);store()
    if(media)makeThumbs(p,probe)
    if(!file&&!cloud&&!attach)message('Use Split and Edit segment to label the video.')
  }catch(e){
    if(url)URL.revokeObjectURL(url)
    if(!ctrl.signal.aborted){error(e.message);btn.disabled=false;btn.textContent=label}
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
 ${p.kind==='demo'?option('example','wave','Try a sample comparison','See how simulated timing errors affect the scores'):''}`)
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
 if($('example'))$('example').onclick=()=>{
    const data=demo(p.round)
    for(const [i,shift] of [[1,.3],[2,-1.2],[3,.4],[5,-2.5],[7,1.9]]){
       data.segments[i].start+=shift
       data.segments[i-1].end=data.segments[i].start
    }
    report({data,label:'Simulated reference for the illustrated example'})
 }
}
function report(ref){
 const result=compare(project,ref.data),tr=result.transitions
 refs.set(project.id,ref)
 const demoMode=project.kind==='demo'
 const seconds=x=>x.toFixed(2)+'s'
 const score=x=>(x*100).toFixed(1)+'%'
 dialog('Timeline agreement',`<p>${esc(ref.label)}${demoMode?'<br><strong>Illustrative scores only</strong>':''}</p>
 <div class="stats">${[[score(result.time_accuracy),'Time matched'],[score(result.weighted_f1),'Weighted F1'],[tr.matched+'/'+(tr.matched+tr.missed),'Cuts matched']].map(([n,l])=>`<span class="hint"><strong>${n}</strong>${l}</span>`).join('')}</div>
 <table class="metrics"><thead><tr><th>Position</th><th>Current</th><th>Reference</th><th>F1</th></tr></thead><tbody>${Object.entries(result.states).map(([k,o])=>`<tr><td>${dot(k)}${names[k]}</td><td>${seconds(o.predicted_s)}</td><td>${seconds(o.reference_s)}</td><td>${score(o.f1)}</td></tr>`).join('')}</tbody></table>
 <p class="compareNote">${seconds(result.unknown_s)} unlabeled. Position changes count as a match within ±0.5s for the same transition. ${tr.missed} missed, ${tr.extra} extra. ${tr.matched?'Mean absolute timing error of matched cuts is '+seconds(tr.mean_absolute_error_s)+'.':''}</p>
 <h3>Disagreements · ${result.differences.length}</h3>
 ${result.differences.length?`<div class="diff">${result.differences.map(d=>`<button data-jump="${d.start}"><span>${clock(d.start,true)}</span> ${names[d.predicted]} vs ${names[d.reference]} · ${seconds(d.end-d.start)}</button>`).join('')}</div>`:''}
 <button class="primary" id="saveReport">Export comparison JSON</button>`)
 $('inner').querySelectorAll('button[data-jump]').forEach(b=>b.onclick=()=>{close();hub.review();resetSearch();renderList();seek(Number(b.dataset.jump));showRow()})
 $('saveReport').onclick=()=>download('fightcut-comparison.json','application/json',JSON.stringify({title:titleOf(project),reference:ref.label,illustration:demoMode,...result},null,2))
}
function about(){
 dialog('Using Fightcut',`<p><strong>Choose your footage.</strong> Explore the illustrated example, replay Roboflow detections from Library, or import your own local video and optional predictions.</p>
 <p><strong>Find a moment.</strong> Select a segment, click the timeline, or search by position, note, start time, controlling corner or transition such as “clinch to ground”. Tap a colored legend item to filter.</p>
 <p><strong>Review a cut.</strong> Pause on a transition and select Split. Edit the label, controlling fighter, notes or boundaries. A check mark records your review.</p>
 <p><strong>Build a clip list.</strong> Bookmark moments across rounds. Saved clips plays each selection up to its end and exports timecodes. Video files stay on your device during local review.</p>
 <p><strong>Check the result.</strong> Export JSON and compare it to an independent human timeline with the Python evaluator. Confidence scores are model estimates. This tool measures media time, including any replays, and does not score fights.</p>
 <button class="secondary" id="hotkeys">Keyboard shortcuts</button>`)
 $('hotkeys').onclick=keys
}
function source(){
 const p=project
 const rows=p.kind==='demo'?
 '<p>The athletes, stills, cuts, control assignments and confidence scores in these three rounds are illustrative. Playback advances through a storyboard. The example contains no UFC video.</p>':
 p.kind==='sample'?'<p>This project replays 675 saved predictions from testVideoSwitch.csv as tracking boxes. The source video was absent, so timing assumes 30 prediction rows per second.</p><p>Only standing, clinch and ground appear as position detections. The timer ignores referees and counts only one position at a time. Brief conflicts are smoothed and lower the segment score.</p>':
 '<p>'+esc(p.source)+' · '+esc(p.filename||'No video file specified')+'</p><p>Confidence comes from the imported timeline or model. Video-only imports start unlabeled. Projects save your cuts and notes in this browser. Use Library to reattach video after reloading.</p>'
 dialog('About this project',rows+`<p>${p.segments.filter(s=>s.reviewed).length} of ${segmentCount(p)} reviewed.</p>
 ${p.kind==='demo'&&frames.length?option('real','wave','See original predictions','Open the 22.5-second detection replay'):''}
 <button class="secondary" id="how">How to use Fightcut</button>`)
 if($('real'))$('real').onclick=()=>{close();openProject(projects.find(p=>p.id==='sample'))}
 $('how').onclick=about
}
function keys(){
 dialog('Keyboard shortcuts',[['Play or pause','Space'],['Seek five seconds','← / →'],['Previous or next segment','[ / ]'],['Save or remove clip','B'],['Split at playhead','S'],['Edit segment','E'],['Undo last change','Ctrl / ⌘ Z'],['Fullscreen','F'],['Mute video','M'],['Search','/'],['Keyboard shortcuts','?']].map(([a,b])=>`<div class="helpLine">${a}<kbd>${b}</kbd></div>`).join(''))
}
document.querySelectorAll('[data-icon]').forEach(el=>el.insertAdjacentHTML('afterbegin',icon(el.dataset.icon)))
for(const [id,action] of Object.entries({
 close,review:()=>{window.scrollTo({top:0,behavior:'smooth'});resetSearch();renderList();showRow()},
 about,library,saved,keys,filters,source,split,edit,undo,compare:compareDialog,
 import:()=>importData(),export:exportData,mark:()=>bookmark(),
 media:toggle,play:toggle,prev:()=>jump(current-1),next:()=>jump(current+1),sound:mute,full,
 activeFilter:()=>{filter='';condition='';renderList()},
 speed:()=>{const rates=[.5,.75,1,1.25,1.5,2];rate=rates[(rates.indexOf(rate)+1)%rates.length];v.playbackRate=rate;$('speed').textContent=rate+'×'}
}))$(id).onclick=action
modal.onclick=e=>{if(e.target===modal){
 const r=modal.getBoundingClientRect()
 if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)close()
}}
$('search').oninput=()=>{renderList();list.scrollTop=0}
$('round').onchange=()=>openProject(projects[Number($('round').value)-1])
$('seek').oninput=()=>{stopAt=null;seek(Number($('seek').value))}
$('legend').onclick=e=>{
 const k=e.target.closest('[data-key]')?.dataset.key
 if(k){filter=filter===k?'':k;renderList();list.scrollTop=0}
}
list.onclick=e=>{
 const item=e.target.closest('.row')
 if(!item)return
 const i=Number(item.dataset.idx)
 if(e.target.closest('.bookmark'))bookmark(project,i)
 else{jump(i);if(innerWidth<=800)stage.scrollIntoView({behavior:'smooth',block:'nearest'})}
}
$('scale').onclick=e=>{
 const btn=e.target.closest('[data-n]')
 if(btn&&e.detail===0){jump(Number(btn.dataset.n));return}
 const box=$('scale').getBoundingClientRect()
 stopAt=null;seek((e.clientX-box.left)/box.width*project.duration)
}
window.addEventListener('keydown',e=>{
 if(modal.open||hub?.home())return
 if(e.key==='Escape'){stage.classList.remove('big');return}
 if(['INPUT','SELECT','TEXTAREA'].includes(e.target.tagName)||e.altKey)return
 if(e.ctrlKey||e.metaKey){
  if(e.key.toLowerCase()==='z'){e.preventDefault();undo()}
  return
 }
 if(e.key===' '&&e.target.tagName==='BUTTON'&&e.target.matches(':focus-visible'))return
 const action={' ':toggle,arrowleft:()=>seek(t-5),arrowright:()=>seek(t+5),'[':()=>jump(current-1),']':()=>jump(current+1),b:()=>bookmark(),e:edit,s:split,f:full,m:mute,'/':()=>$('search').focus(),'?':keys}[e.key.toLowerCase()]
 if(action){e.preventDefault();action()}
})
let failed=false
hub=setupDashboard({
 read:()=>({project,totalSaved:totalSaved(),sample:projects.some(p=>p.kind==='sample'),failed}),
 clock,names,
 actions:{
  pause,library,saved,keys,about,compare:compareDialog,export:exportData,
  import:()=>importData(),
  reveal:()=>{redraw();showRow()},
  watch:()=>{hub.review();resetSearch();renderList();showRow()},
  sample:()=>{const p=projects.find(item=>item.kind==='sample');if(p)openProject(p)},
  position:state=>{
   hub.review();resetSearch();filter=state;renderList()
   jump(project.segments.findIndex(s=>s.state===state));showRow()
  },
  nextRound:()=>{if(project.round)openProject(projects[project.round%3],0,false)}
 }
})
restore()
openProject(projects[0],0,false)
hub.show()
function startProject(){
 const sample=location.hash==='#sample'&&projects.find(p=>p.kind==='sample')
 if(sample)openProject(sample)
 else if(location.hash==='#review')hub.review()
 else hub.show()
}
window.addEventListener('hashchange',startProject)
if(location.origin==='http://127.0.0.1:8765'){
 try{server=await (await fetch('/api/status')).json()}catch{}
}
try{await loadSample();restore(true)}catch{failed=true;message('Detection replay unavailable. You can still import predictions.')}
hub.panel()
if(location.hash==='#sample'||location.hash==='#review')startProject()
