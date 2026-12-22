export const initials=name=>(name||'').trim().split(/\s+/).filter(Boolean).slice(0,2).map(w=>[...w][0]).join('').toUpperCase()
import {progressOf} from './review.mjs'
// Derive both layouts from the same project and selected cut.
export function setupDashboard({read,names,clock,reveal,pause,findPosition}){
 const $=id=>document.getElementById(id)
 const home=()=>document.body.classList.contains('at-home')
 function switchTo(isHome){
   results(false)
   if(isHome!==home())pause()
   document.body.classList.toggle('at-home',isHome)
   $('home').setAttribute('aria-current',isHome?'page':'false')
   $('review').setAttribute('aria-current',isHome?'false':'page')
   document.title=isHome?'Fightcut · Home':'Fightcut · Review'
   if(location.hash)history.replaceState(null,'',location.pathname+location.search)
   reveal()
   window.scrollTo({top:0})
 }
 const ticks=Array.from({length:55},(_,i)=>'<path d="M120 15v6" transform="rotate('+(-135+270*i/54)+' 120 116)"/>')
 $('graduations').innerHTML=ticks.join('')
 function results(show=true){
   $('results').hidden=!show
   $('search').setAttribute('aria-expanded',String(show))
 }
 function selection(){
   const {project:p,s}=read()
   if(!s)return
   $('position').value=s.state
   const decimals=p.duration<60||s.end-s.start<1
   for(const [id,n] of [['inpoint',s.start],['outpoint',s.end]]){
     $(id).querySelector('b').textContent=clock(n,decimals||!Number.isInteger(n))
   }
   for(const id of ['mark','saveCut']){
     $(id).classList.toggle('on',!!s.saved)
     $(id).setAttribute('aria-pressed',String(!!s.saved))
     $(id).ariaLabel=$(id).title=s.saved?'Remove from saved clips':'Save clip'
   }
   const list=$('positionList')
   for(const b of list.children){
     b.setAttribute('aria-current',String(b.dataset.state===s.state))
     if(b.dataset.state===s.state && list.clientHeight){
       const gap=b.getBoundingClientRect().top-list.getBoundingClientRect().top
       if(gap<0||gap+b.offsetHeight>list.clientHeight)list.scrollTop+=gap
     }
   }
 }
 function panel(){
   const {project:p,video,totalSaved,rounds,replay}=read()
   const hasNames=!!(p.red&&p.blue)
   $('fighters').hidden=!hasNames
   $('projectCard').hidden=hasNames
   for(const corner of ['red','blue']){
     $(corner+'Name').textContent=p[corner]||''
     $(corner+'Badge').textContent=initials(p[corner])
   }
   $('projectCard').querySelector('span').textContent=$('title').textContent=p.title
   const mode=video?'Local video':replay?'Detection replay':'Timeline only'
   $('weight').textContent=p.division||mode
   $('format').textContent=rounds.length>1?rounds.length+' rounds':clock(p.duration,p.duration<60)
   $('subtitle').textContent=(p.round?'Round '+p.round+' · ':'')+mode
   $('source').title='About '+p.title
   $('roundBox').hidden=rounds.length<2
   $('roundBox').replaceChildren(...rounds.map(r=>{
     const b=document.createElement('button')
     b.dataset.id=r.id
     b.textContent='Round '+r.round
     b.setAttribute('aria-pressed',String(r===p))
     return b
   }))
   $('roundBox').classList.toggle('many',rounds.length>3)
   $('analyze').hidden=!video
   const {reviewed,ratio,ranked}=progressOf(p.segments)
   $('percentage').textContent=Math.round(100*ratio)+'%'
   $('reviewed').textContent=reviewed+' of '+p.segments.length+(p.segments.length===1?' segment':' segments')
   $('fillMeter').style.strokeDasharray=(100*ratio)+' 100'
   for(const [i,tick] of [...$('graduations').children].entries())tick.style.opacity=i<=54*ratio&&ratio?1:0
   $('activity').classList.toggle('notify',reviewed<p.segments.length)
   $('railSaved').title='Saved clips ('+totalSaved+')'
   const max=ranked[0][1]
   const byRank=ranked.map(([k,n])=>{
     const time=clock(n,p.duration<60||n<1)
     const label='Find '+names[k]+' segments · '+time+' ('+Math.round(100*n/p.duration)+'%)'
     const btn='<button title="'+label+'" aria-label="'+label+'" data-state="'+k+'">'
     const text=names[k]
     const size=(n/p.duration*100).toFixed(3)
     return {
       bar:btn+'<b>'+time+'</b><i style="height:calc((100% - 3.6em) * '+(n/max)+')"></i><small>'+text+'</small></button>',
       row:btn+'<span>'+text+'</span><i><em style="width:'+size+'%"></em></i><b>'+time+'</b></button>'
     }
   })
   $('bars').innerHTML=byRank.slice(0,3).map(o=>o.bar).join('')
   $('chart').title=ranked.length>3?'Top three positions by duration. Open review for all positions.':'Position time'
   $('positionList').innerHTML=byRank.map(o=>o.row).join('')
   selection()
 }
 for(const id of ['positionList','bars'])$(id).onclick=e=>{
   const btn=e.target.closest('[data-state]')
   if(btn)findPosition(btn.dataset.state)
 }
 return {home,show:()=>switchTo(true),review:()=>switchTo(false),panel,selection,results}
}
