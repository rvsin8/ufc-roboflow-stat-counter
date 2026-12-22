import test from 'node:test'
import assert from 'node:assert/strict'
import {descriptor,train,predict} from './web/local-model.mjs'

// Small generated images separate the classifier tests from any particular bout.
function frame(paint){
  const w=48,h=36,rgba=new Uint8ClampedArray(w*h*4)
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const value=paint(x,y)
    rgba.set([value,value,value,255],4*(y*w+x))
  }
  return descriptor(rgba,w,h)
}
const left=(shift=0)=>frame(x=>x<24+shift?200:35)
const right=(shift=0)=>frame(x=>x<24+shift?35:200)
const reviewed=[
  {state:'clinch',features:left(),time:0,reviewed:true},
  {state:'clinch',features:left(1),time:1,reviewed:true},
  {state:'ground',features:right(),time:2,reviewed:true},
  {state:'ground',features:right(1),time:3,reviewed:true}
]

test('the same frame produces finite independent descriptors',()=>{
  const a=left(),b=left()
  assert.deepEqual(a,b)
  assert.notEqual(a,b)
  assert.ok(a.every(Number.isFinite))
  assert.notDeepEqual(a,right())
  assert.throws(()=>descriptor(new Uint8Array(3),48,36),/RGBA/)
})

test('reviewed labels determine predictions on new images, independent of clip time',()=>{
  const model=train(reviewed)
  const reversed=train(reviewed.map(row=>({...row,time:100-row.time,state:row.state==='ground'?'clinch':'ground'})))
  for(const [features,label] of [[left(-1),'clinch'],[right(-1),'ground']]){
    const result=predict(model,features)
    assert.equal(result.state,label)
    assert.ok(result.confidence>0&&result.confidence<=1)
    assert.notEqual(predict(reversed,features).state,label)
    assert.deepEqual(predict(JSON.parse(JSON.stringify(model)),features),result)
  }
})

test('unreviewed and unknown examples cannot qualify as a second class',()=>{
  const one=reviewed.slice(0,2)
  assert.throws(()=>train([...one,{state:'unknown',features:right()},
    {...reviewed[2],reviewed:false}]),/two different positions/)
  assert.throws(()=>train([...one,{state:'ground',features:[NaN]}]),/descriptor/)
  assert.throws(()=>train([]),/two different positions/)
})

test('conflicting labels, ties and unrelated scenes are left for a human',()=>{
  const expected={state:'unknown',confidence:null}
  const duplicate=train([reviewed[0],{...reviewed[2],features:left()}])
  assert.deepEqual(predict(duplicate,left()),expected)
  const oneEach=train([reviewed[0],reviewed[2]])
  assert.deepEqual(predict(oneEach,frame(()=>117)),expected)
  const subtle=train([reviewed[0],{...reviewed[2],features:left(4)}])
  assert.deepEqual(predict(subtle,frame(()=>255)),expected)
})

test('long and unbalanced reviews keep bounded class sizes and the minority label',()=>{
  const rows=Array.from({length:500},(_,time)=>({...reviewed[0],time}))
  const model=train([...rows,reviewed[2]])
  assert.ok(model.classes.every(group=>group.examples.length<rows.length))
  assert.equal(predict(model,right()).state,'ground')
})
