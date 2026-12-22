import {test} from 'node:test'
import assert from 'node:assert/strict'
import {segmentAt,progressOf,editAt,splitAt} from './web/review.mjs'
import {parseTimeline,toCSV} from './web/io.mjs'

const rows=[
  {start:0,end:42,state:'standing',confidence:.9,reviewed:true},
  {start:42,end:68,state:'ground',confidence:.96,reviewed:true,saved:true},
  {start:68,end:98,state:'standing',confidence:.85,reviewed:true}
]

test('exact cuts select the right segment, with the last frame clamped',()=>{
  assert.deepEqual([0,41.999,42,67.99,68,98].map(t=>segmentAt(rows,t)),[0,0,1,1,2,2])
})
test('progress and position time come from all segments',()=>{
  const stats=progressOf(rows)
  assert.deepEqual(stats.ranked,[['standing',72],['ground',26]])
  assert.equal(stats.ratio,1)
})
test('split invalidates both reviews and scores and keeps only one bookmark',()=>{
  const parts=splitAt(rows[1],53.125)
  assert.equal(parts[0].end,parts[1].start)
  assert.deepEqual(parts.map(s=>s.saved),[true,false])
  assert.ok(parts.every(s=>!s.reviewed&&s.confidence===null))
  assert.equal(progressOf([rows[0],...parts,rows[2]]).ratio,.5)
  assert.equal(rows[1].confidence,.96)
})
test('subframe boundaries and invalid cut values are rejected',()=>{
  for(const n of [42,42.003,67.999,68,NaN,Infinity])assert.equal(splitAt(rows[1],n),null)
})
test('edited preview range selects the new segment and survives CSV export',()=>{
  const edit=editAt(rows,1,{start:41.125,end:64.5,state:'clinch',notes:'Camera 2',reviewed:true})
  assert.equal(segmentAt(edit,41.125),1)
  assert.equal(edit[0].end,41.125)
  assert.equal(edit[2].start,64.5)
  assert.ok(edit.every(s=>s.confidence===null))
  assert.equal(progressOf(edit).reviewed,1)
  const reopened=parseTimeline(toCSV({title:'Review',duration:98,segments:edit}))
  assert.deepEqual(reopened.segments,edit)
  assert.equal(rows[0].end,42)
})
test('notes preserve the model score and the neighboring reviews',()=>{
  const edit=editAt(rows,1,{...rows[1],notes:'Camera 1'})
  assert.equal(edit[1].confidence,.96)
  assert.equal(progressOf(edit).reviewed,3)
})
test('invalid edits cannot create gaps or alter the duration',()=>{
  for(const [index,start,end] of [[0,1,42],[1,0,68],[1,42,42],[1,45,98],[2,68,99]])
    assert.equal(editAt(rows,index,{start,end,state:'standing'}),null)
})
