// A small, supervised nearest-example classifier for one camera setup.
// Only reviewed images supply labels. Time is never a feature. Confidence measures
// visual similarity and class separation, not a probability of being correct.
const columns=8, rows=6, channels=8

// Each cell holds brightness, two opponent colors, contrast and four directional
// edge strengths. All frames use the same grid regardless of source resolution.
export function descriptor(rgba,width,height){
  if(!Number.isInteger(width)||!Number.isInteger(height)||width<columns||height<rows||
      rgba?.length!==width*height*4)throw Error('Provide a decoded RGBA frame at least 8 × 6 pixels.')
  const gray=new Float32Array(width*height)
  for(let p=0;p<gray.length;p++){
    const i=p*4
    gray[p]=(.299*rgba[i]+.587*rgba[i+1]+.114*rgba[i+2])/255
  }
  const features=[]
  for(let cy=0;cy<rows;cy++)for(let cx=0;cx<columns;cx++){
    const left=Math.floor(cx*width/columns),right=Math.floor((cx+1)*width/columns)
    const top=Math.floor(cy*height/rows),bottom=Math.floor((cy+1)*height/rows)
    let sum=0,sumSquares=0,red=0,blue=0,h=0,v=0,d1=0,d2=0
    for(let y=top;y<bottom;y++)for(let x=left;x<right;x++){
      const p=y*width+x,i=p*4,value=gray[p]
      sum+=value
      sumSquares+=value*value
      red+=(rgba[i]-rgba[i+1])/255
      blue+=(rgba[i+2]-rgba[i+1])/255
      const dx=gray[x===width-1?p:p+1]-gray[x===0?p:p-1]
      const dy=gray[y===height-1?p:p+width]-gray[y===0?p:p-width]
      h+=Math.abs(dx)
      v+=Math.abs(dy)
      d1+=Math.abs(dx+dy)
      d2+=Math.abs(dx-dy)
    }
    const n=(right-left)*(bottom-top),mean=sum/n
    features.push(mean,red/n,blue/n,Math.sqrt(Math.max(0,sumSquares/n-mean*mean)),
      h/n,v/n,d1/n/Math.SQRT2,d2/n/Math.SQRT2)
  }
  return features
}

function distance(a,b,weights){
  let d=0
  for(let i=0;i<a.length;i++){
    const delta=a[i]-b[i]
    d+=delta*delta*weights[i]
  }
  return Math.sqrt(d/a.length)
}

function vector(input){
  if(!input||input.length!==columns*rows*channels||!Array.from(input).every(Number.isFinite)){
    throw Error('Invalid frame descriptor. Decode the video again.')
  }
  return Array.from(input)
}

function quantile(values,q){
  if(!values.length)return 0
  values.sort((a,b)=>a-b)
  return values[Math.floor(q*(values.length-1))]
}

// Downsample very large classes uniformly and weight each label equally. Favor
// features whose between-label variance dominates within-label variance. Retain
// a baseline weight for unseen changes, including a switch to another camera.
export function train(samples){
  const groups=new Map()
  for(const sample of samples){
    const state=sample?.state
    if(sample?.reviewed===false||typeof state!=='string'||!state.trim()||state==='unknown')continue
    if(!groups.has(state))groups.set(state,[])
    groups.get(state).push(sample)
  }
  if(groups.size<2)throw Error('Review at least two different positions before generating suggestions.')
  const classes=Array.from(groups,([state,items])=>{
    const count=Math.min(64,items.length)
    const examples=Array.from({length:count},(_,i)=>vector(items[Math.floor((i+.5)*items.length/count)].features))
    return {state,examples}
  })
  const weights=Array.from({length:columns*rows*channels},(_,i)=>{
    let sum=0,squares=0,within=0
    for(const {examples} of classes){
      const mean=examples.reduce((s,f)=>s+f[i],0)/examples.length
      sum+=mean
      squares+=mean*mean
      within+=examples.reduce((s,f)=>s+(f[i]-mean)**2,0)/examples.length
    }
    const between=Math.max(0,squares-sum*sum/classes.length)
    return 1+3*between/(between+within+Number.EPSILON)
  })
  // Compute per-class support from the nearest distinct reviewed examples.
  // A single prototype still has a conservative radius based on class spacing.
  for(const group of classes){
    const neighbors=[],opponents=[]
    for(const query of group.examples){
      let same=Infinity,other=Infinity
      for(const candidate of classes)for(const features of candidate.examples){
        if(query===features)continue
        const d=distance(query,features,weights)
        if(group!==candidate)other=Math.min(other,d)
        else if(d>0)same=Math.min(same,d)
      }
      if(Number.isFinite(same))neighbors.push(same)
      opponents.push(other)
    }
    group.radius=Math.max(1.5*quantile(neighbors,.9),.65*quantile(opponents,.5))
  }
  return {classes,weights}
}

export function predict(model,features){
  const query=vector(features)
  let best=Infinity,second=Infinity,winner
  for(const group of model.classes){
    let d=Infinity
    for(const example of group.examples)d=Math.min(d,distance(query,example,model.weights))
    if(d<best){second=best;best=d;winner=group}
    else if(d<second)second=d
  }
  // Abstain for unsupported scenes, ties and nearly indistinguishable classes.
  if(!winner||!Number.isFinite(second)||best>=.88*second||best>winner.radius){
    return {state:'unknown',confidence:null}
  }
  const similarity=best===0?1:1/(1+(best/winner.radius)**2)
  return {state:winner.state,confidence:similarity*(1-best/second)}
}
