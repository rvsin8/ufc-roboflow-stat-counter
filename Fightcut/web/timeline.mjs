import {segmentAt} from './review.mjs'
// All three lanes share a media-time axis. Only thumbnail decoding is asynchronous.
const clamp = (n,lo,hi) => Math.min(hi,Math.max(lo,n))
const pct = ratio => 100*ratio+'%'
const phases = {standing:'Standing',clinch:'Clinch',cage:'Cage clinch',ground:'Ground',
  back:'Back control',scramble:'Scramble',inactive:'Non-action',unknown:'Unlabeled'}

// A separate muted, local video element allows scrubbing without moving the player.
// Seek serially on a single decoder and skip thumbnails that have scrolled away.
function sampler(url,strip,placeholder) {
  const video=document.createElement('video')
  let pending=null, timeout, failed=false
  video.muted=true
  video.playsInline=true
  video.preload='auto'
  function finish(success) {
    clearTimeout(timeout)
    if(pending?.isConnected) {
      try {
        if(!success || !video.videoWidth || video.readyState<2) throw Error()
        pending.width=320
        pending.height=clamp(Math.round(320*video.videoHeight/video.videoWidth),1,640)
        pending.getContext('2d').drawImage(video,0,0,pending.width,pending.height)
      } catch {
        placeholder(pending)
      }
    }
    pending=null
    next()
  }
  function next() {
    if(pending || (!failed && !video.readyState)) return
    for(const tile of strip.querySelectorAll('[data-decode]')) {
      tile.removeAttribute('data-decode')
      if(failed) {placeholder(tile);continue}
      pending=tile
      timeout=setTimeout(()=>finish(false),4500)
      try { video.currentTime=Number(tile.dataset.time) }
      catch { finish(false) }
      return
    }
  }
  video.onloadedmetadata=next
  video.onseeked=()=>{if(!video.seeking)finish(true)}
  video.onerror=()=>{failed=true;finish(false)}
  video.src=url
  return {next,dispose(){
    clearTimeout(timeout)
    video.onloadedmetadata=video.onseeked=video.onerror=null
    video.removeAttribute('src')
    video.load()
    pending=null
  }}
}

export function setupTimeline({read,seek,pause,select,clock,paint,still=pic=>'stills/'+pic+'.jpg'}) {
  const $=id=>document.getElementById(id)
  const film=$('film'), zoom=$('zoom'), plus=$('zoomIn'), minus=$('zoomOut')
  film.innerHTML=`
    <div class="fc-lane">
      <div class="fc-scrub" role="slider" tabindex="0" aria-label="Seek on timeline"
           aria-valuemin="0" aria-orientation="horizontal">
        <div class="fc-ruler" aria-hidden="true"></div>
        <div class="fc-strip" aria-hidden="true"></div>
      </div>
      <div class="fc-cuts" role="group" aria-label="Jump to segment"></div>
      <div class="fc-playhead" aria-hidden="true"></div>
    </div>`
  const [lane,scrub,ruler,strip,cuts,head]=['lane','scrub','ruler','strip','cuts','playhead'].map(c=>film.querySelector('.fc-'+c))
  let project, url, decoder, scale=1, tileCount=0, active=-1, previous=-1, drag=null, scrollFrame
  const tiles=new Map(), buttons=new Map()
  const label=(time,precision=1)=>{
    if(precision>=1) return clock(time)
    if(precision>=.1) return clock(time,true)
    return clock(time)+'.'+String(Math.floor(time*1000+.0001)%1000).padStart(3,'0')
  }
  function drawRuler() {
    const duration=project.duration
    const aim=duration/(scale*clamp(Math.floor(film.clientWidth/90),2,6))
    const step=[.001,.002,.005,.01,.02,.05,.1,.2,.5,1,2,3,5,10,15,20,30,45,60,90,120,180,300,600,900,1800,3600]
      .find(t=>t>=aim) || Math.ceil(aim/3600)*3600
    ruler.style.setProperty('--division',pct(Math.min(1,step/duration)))
    ruler.replaceChildren()
    const ticks=Math.floor(duration/step)
    for(let i=0;i<=ticks;i++) {
      if(i===0 || duration-i*step>=step*.79) addLabel(i*step)
    }
    addLabel(duration)
    function addLabel(t) {
      const mark=document.createElement('span')
      mark.style.left=pct(t/duration)
      mark.textContent=label(t,Math.min(step,Number.isInteger(t)?1:.1))
      ruler.append(mark)
    }
  }

  function thumbnail(tile) {
    tile.width=project.kind==='sample'?360:720
    tile.height=tile.width*9/16
    paint(tile, Number(tile.dataset.time), project, true)
  }
  function drawFrames(left,right) {
    const start=Math.max(0,Math.floor(left*tileCount)-1)
    const end=Math.min(tileCount,Math.ceil(right*tileCount)+1)
    for(const [index,tile] of tiles) {
      if(index<start||index>=end) {tile.remove();tiles.delete(index)}
    }
    for(let i=start;i<end;i++) {
      if(tiles.has(i))continue
      const time=(i+.5)/tileCount*project.duration
      const row=project.segments[segmentAt(project.segments,time)]
      const picture=project.kind==='demo' && row.pic
      const tile=document.createElement(picture?'img':'canvas')
      tile.style.left=pct(i/tileCount)
      tile.style.width=pct(1/tileCount)
      tile.dataset.time=time
      if(picture) {
        tile.alt=''
        tile.decoding='async'
        tile.src=still(row.pic)
      } else if(decoder) tile.dataset.decode=''
      else thumbnail(tile)
      strip.append(tile)
      tiles.set(i,tile)
    }
    decoder?.next()
  }

  function highlight(button,index) {
    if(!button)return
    button.tabIndex=active===index?0:-1
    button.setAttribute('aria-current',String(index===active))
  }
  function addCut(i) {
    if(buttons.has(i))return
    const s=project.segments[i]
    const b=document.createElement('button')
    b.type='button'
    b.dataset.index=i
    b.style.left=pct(s.start/project.duration)
    b.style.width=pct((s.end-s.start)/project.duration)
    b.classList.toggle('is-saved',!!s.saved)
    const range=[s.start,s.end].map(x=>label(x,Number.isInteger(x)?1:.001)).join(' – ')
    b.title=phases[s.state]+' · '+range+(s.saved?' · Saved':'')
    b.setAttribute('aria-label','Seek to '+b.title)
    highlight(b,i)
    buttons.set(i,b)
    cuts.append(b)
  }
  function drawWindow() {
    if(!project || !lane.clientWidth)return
    const left=film.scrollLeft/lane.clientWidth
    const right=left+film.clientWidth/lane.clientWidth
    drawFrames(left,right)
    const rows=project.segments
    const start=segmentAt(rows,Math.max(0,left-.1/scale)*project.duration)
    const end=segmentAt(rows,Math.min(1,right+.1/scale)*project.duration)
    for(const [i,b] of buttons) {
      if(i!==active&&(i<start||i>end)&&b!==document.activeElement){b.remove();buttons.delete(i)}
    }
    // Sub-pixel cuts stay seekable by exact time or keyboard even in huge imports.
    const threshold=.7*project.duration/lane.clientWidth
    for(let i=start;i<=end;i++) {
      if(i===active || rows[i].end-rows[i].start>=threshold)addCut(i)
    }
  }
  film.addEventListener('scroll',()=>{
    if(scrollFrame)return
    scrollFrame=requestAnimationFrame(()=>{scrollFrame=0;drawWindow()})
  },{passive:true})

  function update() {
    const {project:p,t}=read()
    if(!p||p!==project||!tileCount||previous===t)return
    const ratio=clamp(t/p.duration,0,1)
    head.style.left=pct(ratio)
    scrub.setAttribute('aria-valuenow',String(+t.toFixed(3)))
    scrub.setAttribute('aria-valuetext',label(t,.1))
    const index=segmentAt(p.segments,t)
    if(index!==active) {
      const old=active
      active=index
      highlight(buttons.get(old),old)
      const row=p.segments[old]
      if(row && row.end-row.start<.7*p.duration/lane.clientWidth && buttons.get(old)!==document.activeElement) {
        buttons.get(old)?.remove()
        buttons.delete(old)
      }
      addCut(index)
      highlight(buttons.get(index),index)
    }
    if(scale>1&&!drag) {
      const x=ratio*lane.clientWidth-film.scrollLeft
      const w=film.clientWidth
      if(x<0 || x>w-1) film.scrollLeft+=x-.15*w
    }
    previous=t
  }

  function render() {
    const state=read()
    if(!state.project)return
    if(project!==state.project || state.url!==url || !film.clientWidth) {
      decoder?.dispose()
      decoder=null
      tiles.clear()
      strip.replaceChildren()
    }
    project=state.project
    url=state.url
    if(!film.clientWidth) {tileCount=0;return}
    if(url&&!decoder) decoder=sampler(url,strip,thumbnail)
    const count=Math.round(scale*clamp(Math.round(film.clientWidth/clamp(strip.clientHeight*1.5,95,190)),3,18))
    if(count!==tileCount||!decoder) {
      tiles.clear()
      strip.replaceChildren()
    }
    tileCount=count
    buttons.clear()
    cuts.replaceChildren()
    active=previous=-1
    scrub.setAttribute('aria-valuemax',String(project.duration))
    drawRuler()
    drawWindow()
    update()
  }
  function setScale(value) {
    const {t,project:p}=read()
    const fraction=p?t/p.duration:0
    const anchor=clamp(fraction*lane.clientWidth-film.scrollLeft,0,film.clientWidth)
    zoom.value=String(clamp(value,0,16))
    scale=2**(Number(zoom.value)/4)
    lane.style.width=pct(scale)
    film.classList.toggle('fc-zoomed',scale>1)
    zoom.style.setProperty('--p',pct(Number(zoom.value)/16))
    zoom.title='Zoom '+Number(scale.toFixed(2))+'×'
    zoom.setAttribute('aria-valuetext',zoom.title)
    minus.disabled=scale===1
    plus.disabled=scale===16
    film.scrollLeft=fraction*lane.clientWidth-anchor
    render()
  }
  zoom.min='0';zoom.max='16';zoom.step='1';zoom.value='0'
  zoom.style.setProperty('--p','0%')
  minus.disabled=true
  zoom.setAttribute('aria-label','Timeline zoom')
  zoom.oninput=()=>setScale(Number(zoom.value))
  minus.onclick=()=>setScale(Number(zoom.value)-4)
  plus.onclick=()=>setScale(Number(zoom.value)+4)
  zoom.ondblclick=()=>setScale(0)

  function mediaTime(event) {
    const box=lane.getBoundingClientRect()
    return project.duration*clamp((event.clientX-box.left)/box.width,0,1)
  }
  function point(event) {
    const time=mediaTime(event)
    if(scale>1 && drag!==null) {
      const offset=time/project.duration*lane.clientWidth-film.scrollLeft
      if(offset<0 || offset>film.clientWidth)film.scrollLeft+=offset-clamp(offset,0,film.clientWidth)
    }
    seek(time)
  }
  function scrubStart(event) {
    if(event.button!==0 || !event.isPrimary)return
    if(event.pointerType==='touch'&&scale>1&&strip.contains(event.target))return
    pause()
    drag=event.pointerId
    scrub.setPointerCapture(drag)
    point(event)
  }
  head.onpointerdown=scrub.onpointerdown=scrubStart
  scrub.onpointermove=e=>{if(e.pointerId===drag)point(e)}
  scrub.onpointerup=e=>{if(e.pointerId===drag){point(e);drag=null}}
  scrub.onlostpointercapture=scrub.onpointercancel=()=>{drag=null}
  strip.onclick=e=>{
    if(scale>1&&e.pointerType==='touch') {pause();point(e)}
  }
  cuts.onclick=e=>{
    const index=e.detail||!e.target.dataset.index ? segmentAt(project.segments,mediaTime(e)) : Number(e.target.dataset.index)
    pause()
    select(index)
  }
  scrub.onkeydown=e=>{
    const {t}=read()
    const step=e.shiftKey?1:.1
    const keys={ArrowRight:t+step,ArrowUp:t+step,ArrowLeft:t-step,ArrowDown:t-step,
      PageUp:t+5,PageDown:t-5,Home:0,End:project.duration}
    if(!Object.hasOwn(keys,e.key))return
    e.preventDefault();e.stopPropagation()
    pause();seek(clamp(+keys[e.key].toFixed(6),0,project.duration))
  }
  cuts.onkeydown=e=>{
    if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return
    e.preventDefault();e.stopPropagation()
    const count=project.segments.length
    const i=Number(e.target.dataset.index)
    const next=e.key==='Home'?0:e.key==='End'?count-1:clamp(i+(e.key==='ArrowLeft'?-1:1),0,count-1)
    pause();select(next)
    buttons.get(next)?.focus({preventScroll:true})
  }
  function reset() {drag=null;setScale(0)}
  new ResizeObserver(render).observe(film)
  return {render,update,reset}
}
