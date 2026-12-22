// All times are elapsed seconds. Each cut belongs to the segment on its right.
export function segmentAt(rows,time) {
  let lo=0,hi=rows.length-1
  while(lo<hi){
    const mid=(lo+hi)>>1
    if(rows[mid].end<=time)lo=mid+1
    else hi=mid
  }
  return lo
}

export function progressOf(segments) {
  let reviewed=0
  const totals={}
  for(const s of segments){
    if(s.reviewed)reviewed++
    totals[s.state]=(totals[s.state]||0)+(s.end-s.start)
  }
  const ranked=Object.entries(totals).sort((a,b)=>b[1]-a[1])
  return {reviewed,ratio:reviewed/segments.length,ranked}
}

export function splitAt(row,cut) {
  if(!Number.isFinite(cut)||cut-row.start<.01||row.end-cut<.01)return null
  const part={...row,confidence:null,reviewed:false}
  return [{...part,end:cut},{...part,start:cut,saved:false}]
}

// Produce replacements without modifying the originals, so invalid inputs never
// affect the timeline and a single undo can restore all neighboring boundaries.
export function editAt(rows,index,changes) {
  const s=rows[index],prev=rows[index-1],next=rows[index+1]
  const {start:a,end:b,state}=changes
  if(!Number.isFinite(a)||!Number.isFinite(b)||a>=b||
      (prev?a<=prev.start:a!==s.start)||(next?b>=next.end:b!==s.end))return null
  const result=rows.slice()
  if(a!==s.start)result[index-1]={...prev,end:a,reviewed:false,confidence:null}
  if(b!==s.end)result[index+1]={...next,start:b,reviewed:false,confidence:null}
  result[index]={...s,...changes}
  if(a!==s.start||b!==s.end||state!==s.state)result[index].confidence=null
  return result
}
