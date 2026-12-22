// Lucide icon data, see icons-license.txt
const glyphs = {"Timer":[["line",{"x1":"10","x2":"14","y1":"2","y2":"2"}],["line",{"x1":"12","x2":"15","y1":"14","y2":"11"}],["circle",{"cx":"12","cy":"14","r":"8"}]],"Menu":[["path",{"d":"M4 5h16"}],["path",{"d":"M4 12h16"}],["path",{"d":"M4 19h16"}]],"GalleryHorizontalEnd":[["path",{"d":"M2 7v10"}],["path",{"d":"M6 5v14"}],["rect",{"width":"12","height":"18","x":"10","y":"3","rx":"2"}]],"CornerDownLeft":[["path",{"d":"M20 4v7a4 4 0 0 1-4 4H4"}],["path",{"d":"m9 10-5 5 5 5"}]],"Keyboard":[["path",{"d":"M10 8h.01"}],["path",{"d":"M12 12h.01"}],["path",{"d":"M14 8h.01"}],["path",{"d":"M16 12h.01"}],["path",{"d":"M18 8h.01"}],["path",{"d":"M6 8h.01"}],["path",{"d":"M7 16h10"}],["path",{"d":"M8 12h.01"}],["rect",{"width":"20","height":"16","x":"2","y":"4","rx":"2"}]],"AudioLines":[["path",{"d":"M2 10v3"}],["path",{"d":"M6 6v11"}],["path",{"d":"M10 3v18"}],["path",{"d":"M14 8v7"}],["path",{"d":"M18 5v13"}],["path",{"d":"M22 10v3"}]],"ChartNoAxesCombined":[["path",{"d":"M12 16v5"}],["path",{"d":"M16 14v7"}],["path",{"d":"M20 10v11"}],["path",{"d":"m22 3-8.646 8.646a.5.5 0 0 1-.708 0L9.354 8.354a.5.5 0 0 0-.707 0L2 15"}],["path",{"d":"M4 18v3"}],["path",{"d":"M8 14v7"}]],"Play":[["path",{"d":"M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z"}]]}

const $=id=>document.getElementById(id)
function glyph(name){
 const ns='http://www.w3.org/2000/svg'
 const node=document.createElementNS(ns,'svg')
 for(const [k,v] of Object.entries({viewBox:'0 0 24 24',fill:'none',stroke:'currentColor','stroke-width':'2.4','stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true'}))node.setAttribute(k,v)
 for(const [tag,props] of glyphs[name]){
  const item=document.createElementNS(ns,tag)
  for(const [key,value] of Object.entries(props))item.setAttribute(key,value)
  node.append(item)
 }
 return node
}
export function setupDashboard({read,actions,clock,names}){
 const buttons=[...document.querySelectorAll('.choices button')]
 let selected=0
 const home=() => !$('hub').hidden
 function choose(i,focus=false){
   selected=(i+buttons.length)%buttons.length
   buttons.forEach((btn,k)=>{
     btn.classList.toggle('chosen',selected===k)
     btn.tabIndex=k===selected?0:-1
   })
   if(focus)buttons[selected].focus({preventScroll:true})
 }
 function panel(){
   const {project:p,totalSaved,sample,failed}=read()
   const demo=p.kind==='demo'
   $('hub-title').textContent=p.title
   $('kind').textContent=demo?'Illustrated demo':p.kind==='sample'?'Model output':'Local project'
   $('avatar-photo').src=demo?'stills/'+[1,5,8][p.round-1]+'.jpg':'replay.webp'
   $('avatar-photo').classList.toggle('no-crop',!demo)
   $('round-tag').textContent=demo?p.round:'F'
   const done=p.segments.filter(s=>s.reviewed).length
   const prog=$('completion')
   prog.max=demo?3:p.segments.length
   prog.value=demo?p.round:done
   prog.ariaLabel=demo?'Round '+p.round+' of 3':done+' of '+p.segments.length+' reviewed'
   $('project-card').title='Open library · '+prog.ariaLabel
   $('hub-count').textContent=totalSaved||''
   $('hub-round').textContent=demo?'Round '+p.round:'Full timeline'
   $('hub-round').disabled=!demo
   $('hub-round').title=demo?'Switch round':''
   $('duration').lastElementChild.textContent=clock(p.duration,p.duration<60)
   const durations={}
   for(const s of p.segments)durations[s.state]=(durations[s.state]||0)+s.end-s.start
   const rows=Object.entries(durations).sort((a,b)=>b[1]-a[1]).slice(0,3)
   const holder=$('positionList')
   holder.replaceChildren()
   for(const [state,seconds] of rows){
     const b=document.createElement('button')
     const n=p.segments.filter(s=>s.state===state).length
     const stat=Math.round(100*seconds/p.duration)
     b.className='stat'
     b.title='Show '+n+' '+names[state].toLowerCase()+' segment'+(n===1?'':'s')
     const line=document.createElement('span'),name=document.createElement('span'),right=document.createElement('b')
     name.textContent=names[state]
     right.textContent=stat+'%'
     line.append(name,right)
     const meter=document.createElement('progress')
     meter.value=seconds;meter.max=p.duration;meter.ariaLabel=names[state]
     const time=document.createElement('strong')
     time.append(glyph('AudioLines'),clock(seconds,p.duration<60||seconds%1>.001&&seconds%1<.999))
     b.append(line,meter,time)
     b.onclick=()=>actions.position(state)
     holder.append(b)
   }
   $('replay').disabled=!sample
   $('sample-note').textContent=sample?'675 frames · Roboflow':failed?'Sample unavailable':'Loading sample…'
 }
 function show(){
   actions.pause()
   $('workspace').hidden=true
   $('hub').hidden=false
   document.body.classList.add('at-home')
   document.title='Fightcut · Fight hub'
   panel();choose(0)
   window.scrollTo(0,0)
 }
 function review(){
   if(!home())return
   $('workspace').hidden=false
   $('hub').hidden=true
   document.body.classList.remove('at-home')
   document.title='Fightcut · Review'
   window.scrollTo(0,0)
   actions.reveal()
 }
 $('home-button').onclick=$('menuTab').onclick=show
 $('project-card').onclick=actions.library
 $('hub-round').onclick=()=>{actions.nextRound();panel()}
 $('replay').onclick=actions.sample
 for(const el of document.querySelectorAll('[data-glyph]'))el.append(glyph(el.dataset.glyph))
 for(const el of document.querySelectorAll('[data-go]'))el.onclick=()=>el.dataset.go==='select'?buttons[selected].click():actions[el.dataset.go]()
 buttons.forEach((button,i)=>{
   button.onpointerenter=e=>{if(e.pointerType!=='touch')choose(i)}
   button.onfocus=()=>choose(i)
   button.onclick=()=>{choose(i);actions[button.dataset.action]()}
 })
 choose(0)
 $('modal').addEventListener('close',()=>{if(home())panel()})
 document.addEventListener('keydown',e=>{
   if($('modal').open||e.altKey||e.ctrlKey||e.metaKey)return
   if(!home()){
     if(e.key==='Escape'&&!document.fullscreenElement&&!$('viewport').classList.contains('big')&&!['INPUT','TEXTAREA','SELECT'].includes(e.target.tagName)){
       e.preventDefault();e.stopPropagation();show()
     }
     return
   }
   if(['ArrowDown','ArrowUp'].includes(e.key)){
     e.preventDefault();choose(selected+(e.key==='ArrowDown'?1:-1),true)
   }else if(e.key==='?'||e.key.toLowerCase()==='k'){
     e.preventDefault();actions.keys()
   }else if((e.key==='Enter'||e.key===' ')&&(e.target===document.body||buttons.includes(e.target))){
     e.preventDefault();buttons[selected].click()
   }
 })
 return {home,show,review,panel}
}
