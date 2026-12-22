import test from 'node:test'
import assert from 'node:assert/strict'
import {eligible, reviewed, changes, mergeSuggestions, scanVideo} from './web/scan.mjs'
import {train} from './web/local-model.mjs'
import {parseTimeline} from './web/io.mjs'

const empty={start:0,end:5,state:'unknown',confidence:null}
const frames=values=>values.map((x,i)=>({start:i,end:i+1,features:new Array(384).fill(x)}))

test('cut detection is relative to the footage and preserves both boundaries',()=>{
  const sequence=frames([0,0,0,1,1])
  assert.deepEqual(changes(sequence),[3])
  assert.deepEqual(changes(frames([2,2,2,2,2])),[])
  assert.deepEqual(mergeSuggestions(empty,sequence),[{...empty,end:3},{...empty,start:3}])
})

test('a scan never overwrites an existing decision, bookmark, control assignment or note',()=>{
  assert.ok(eligible(empty))
  for (const field of [{saved:true},{notes:'check'},{control:'red'},{state:'standing'},{reviewed:true}]) {
    const row={...empty,...field}
    assert.ok(!eligible(row))
    assert.equal(mergeSuggestions(row,frames([0,0,0,1,1]))[0],row)
  }
  assert.ok(!reviewed({...empty,reviewed:true}))
  assert.ok(reviewed({...empty,state:'clinch',reviewed:true}))
})

test('predictions keep uncertain intervals and do not grant review credit',()=>{
  const examples=frames([0,1]).map((s,i)=>({...s,state:i?'clinch':'ground',reviewed:true}))
  const out=mergeSuggestions(empty,frames([1,1,.5,0,0]),train(examples))
  assert.deepEqual(out.map(s=>[s.start,s.end,s.state]),[[0,2,'clinch'],[2,3,'unknown'],[3,5,'ground']])
  assert.ok(out.every(s=>s.reviewed===false))
  assert.equal(out[1].confidence,null)
})

test('invalid scans fail before touching media',async()=>{
  await assert.rejects(scanVideo({rows:[empty],rate:0}),/frequency/)
  await assert.rejects(scanVideo({rows:[{...empty,saved:true}],rate:1}),/protected/)
  await assert.rejects(scanVideo({rows:[{...empty,end:50000}],rate:1}),/shorter clip/)
})

test('raw detections require a timebase and use each image’s own dimensions',()=>{
  const row=(width,height)=>'"'+JSON.stringify({image:{width,height},predictions:[
    {class:'standing',confidence:.93,x:100,y:50,width:50,height:20}
  ]}).replaceAll('"','""')+'"'
  const csv=['predictions',row(200,100),row(400,400)].join('\n')
  assert.throws(()=>parseTimeline(csv),/rows per second/)
  const boxes=[]
  const timeline=parseTimeline(csv,4,f=>boxes.push(f))
  assert.equal(timeline.duration,.5)
  assert.equal(parseTimeline(csv,10).duration,.2)
  assert.deepEqual(boxes.map(f=>[f.aspect,f.boxes[0].w,f.boxes[0].h]),[[2,.25,.2],[1,.125,.05]])
})
