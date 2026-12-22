// Timelines are validated and gap-filled by parseTimeline before comparison.
function transitions(segments){
 const events=[]
 for(let i=1;i<segments.length;i++){
  const a=segments[i-1],b=segments[i]
  if(a.state!==b.state&&![a.state,b.state].includes('unknown')){
   events.push({change:a.state+'-'+b.state,at:b.start})
  }
 }
 return events
}

export function compare(data,reference,tolerance=.5){
 if(reference.duration!==data.duration)throw Error('Durations differ. Use the same edit and frame rate for both timelines.')
 if(reference.segments.some(s=>s.state==='unknown'))throw Error('Finish labeling all reference intervals, including gaps, before comparison.')
 const p=data.segments,r=reference.segments
 const states={},differences=[]
 let i=0,j=0,correct=0,unknown_s=0
 const blank=()=>({predicted_s:0,reference_s:0,overlap_s:0})
 while(i<p.length&&j<r.length){
  const a=p[i],b=r[j],start=Math.max(a.start,b.start),end=Math.min(a.end,b.end),n=end-start
  const actual=(states[b.state]??=blank())
  actual.reference_s+=n
  if(a.state==='unknown')unknown_s+=n
  else (states[a.state]??=blank()).predicted_s+=n
  if(a.state===b.state){correct+=n;actual.overlap_s+=n}
  else differences.push({start,end,predicted:a.state,reference:b.state})
  if(a.end<=b.end)i++
  if(b.end<=a.end)j++
 }
 let weighted_f1=0
 for(const obj of Object.values(states)){
   obj.absolute_error_s=Math.abs(obj.predicted_s-obj.reference_s)
   obj.f1=2*obj.overlap_s/(obj.predicted_s+obj.reference_s)
   weighted_f1+=obj.f1*obj.reference_s/data.duration
 }
 const preds=transitions(p),refs=transitions(r),queues=new Map()
 for(const {change,at} of preds){
   if(!queues.has(change))queues.set(change,{events:[],ptr:0})
   queues.get(change).events.push(at)
 }
 let matched=0,error=0
 for(const {change,at} of refs){
   const q=queues.get(change)
   if(!q)continue
   while(q.events[q.ptr]<at-tolerance)q.ptr++
   if(q.events[q.ptr]<=at+tolerance){matched++;error+=Math.abs(q.events[q.ptr++]-at)}
 }
 return {duration:data.duration,time_accuracy:correct/data.duration,unknown_s,weighted_f1,states,
  transitions:{tolerance_s:tolerance,matched,missed:refs.length-matched,extra:preds.length-matched,mean_absolute_error_s:matched?error/matched:null},
  differences}
}
