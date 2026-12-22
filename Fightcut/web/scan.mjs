import {descriptor,predict,train} from './local-model.mjs'

// The scanner decodes real frames independently of the playhead. Only previously
// unlabeled intervals without edits are eligible for proposed cuts or labels.
export const eligible=s=>s.state==='unknown'&&!s.reviewed&&!s.saved&&!s.notes&&!s.control
export const reviewed=s=>s.reviewed&&s.state!=='unknown'

function waitFor(video,event,run,signal){
 return new Promise((resolve,reject)=>{
   if(signal.aborted)return reject(signal.reason)
   const timeout=setTimeout(failed,15000)
   function cleanup(){
     clearTimeout(timeout)
     video.removeEventListener('error',failed)
     video.removeEventListener(event,ready)
     signal.removeEventListener('abort',failed)
   }
   function failed(){cleanup();reject(signal.reason||Error('Video decoding failed. Try a compatible MP4.'))}
   function ready(){cleanup();resolve()}
   video.addEventListener('error',failed)
   video.addEventListener(event,ready)
   signal.addEventListener('abort',failed)
   try{run()}catch{failed()}
 })
}
async function decode(url,requests,signal,advance){
 const canvas=document.createElement('canvas'),v=document.createElement('video')
 canvas.width=48;canvas.height=36
 const ctx=canvas.getContext('2d',{willReadFrequently:true})
 v.muted=true;v.playsInline=true;v.preload='auto'
 try{
   await waitFor(v,'loadeddata',()=>v.src=url,signal)
   for(const frame of requests){
     const time=Math.min(frame.time,Math.max(0,v.duration-.001))
     await waitFor(v,'seeked',()=>v.currentTime=time,signal)
     ctx.drawImage(v,0,0,canvas.width,canvas.height)
     frame.features=descriptor(ctx.getImageData(0,0,canvas.width,canvas.height).data,canvas.width,canvas.height)
     advance()
   }
 }finally{v.removeAttribute('src');v.load()}
}
function samples(s,rate){
 const n=Math.max(1,Math.ceil((s.end-s.start)*rate))
 const dt=(s.end-s.start)/n
 return Array.from({length:n},(_,i)=>({
   time:s.start+(i+.5)*dt,start:i?s.start+i*dt:s.start,end:i===n-1?s.end:s.start+(i+1)*dt,state:s.state
 }))
}

function median(values){
 const v=values.slice().sort((a,b)=>a-b)
 return v[Math.floor(v.length/2)]||0
}
// Detect unusual visual discontinuities relative to this particular shot.
// A visual cut alone never asserts a fight position.
export function changes(frames){
 const delta=frames.slice(1).map(({features:f},i)=>{
   let sum=0
   for(let j=0;j<f.length;j++)sum+=Math.abs(f[j]-frames[i].features[j])
   return sum/f.length
 })
 const center=median(delta), deviation=median(delta.map(n=>Math.abs(n-center)))
 const threshold=Math.max(center*2,center+4*deviation)
 return delta.flatMap((d,i)=>d>threshold&&d>(delta[i-1]||0)&&d>=(delta[i+1]||0)?[frames[i+1].start]:[])
}
export function mergeSuggestions(row,frames,model){
 if(!eligible(row))return [row]
 if(!model){
   const cuts=[row.start,...changes(frames),row.end]
   return cuts.slice(1).map((end,i)=>({...row,start:cuts[i],end}))
 }
 const result=[]
 for(const frame of frames){
   const {state,confidence}=predict(model,frame.features)
   const last=result.at(-1)
   if(last?.state===state){
     if(confidence!=null)last.confidence=(last.confidence*(last.end-last.start)+confidence*(frame.end-frame.start))/(frame.end-last.start)
     last.end=frame.end
   }else result.push({...row,start:frame.start,end:frame.end,state,confidence,reviewed:false})
 }
 return result
}

export async function scanVideo({url,rows,rate,training,signal,progress}){
 if(!Number.isFinite(rate)||rate<=0)throw Error('Choose a valid scan frequency.')
 const count=arr=>arr.reduce((total,s)=>total+Math.ceil(rate*(s.end-s.start)),0)
 const trainRows=training?.rows.filter(reviewed)||[]
 const total=count(trainRows)+count(rows.filter(eligible))
 if(total>12000)throw Error('Choose fewer frames per second or a shorter clip for an on-device scan.')
 if(!rows.some(eligible))throw Error('No unreviewed, unlabeled intervals remain. Labeled or bookmarked intervals are protected.')
 let done=0
 const advance=()=>progress(++done/total)
 let model
 if(training){
   const examples=trainRows.flatMap(s=>samples(s,rate))
   await decode(training.url,examples,signal,advance)
   model=train(examples)
 }
 const intervals=rows.map(s=>eligible(s)?samples(s,rate):[])
 await decode(url,intervals.flat(),signal,advance)
 signal.throwIfAborted()
 return rows.flatMap((row,i)=>mergeSuggestions(row,intervals[i],model))
}
