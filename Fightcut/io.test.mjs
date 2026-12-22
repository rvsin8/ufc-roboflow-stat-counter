import test from 'node:test'
import assert from 'node:assert/strict'
import {parseTimeline, toCSV, clipsCSV} from './web/io.mjs'
import {compare} from './web/metrics.mjs'
import {readFileSync} from 'node:fs'

test('actual repository sample and browser CSV round trip', () => {
  const data=parseTimeline(readFileSync(new URL('testVideoSwitch.csv',import.meta.url),'utf8'),30)
  assert.equal(data.duration,22.5)
  assert.deepEqual(data.segments.map(s=>[s.start,s.end,s.state]),[[0,.7,'standing'],[.7,5.8,'clinch'],[5.8,22.5,'ground']])
  assert.deepEqual(parseTimeline(toCSV(data)),data)
  assert.equal(compare(data,data).weighted_f1,1)
  assert.equal(compare(data,data).transitions.matched,2)
})

test('compares fractional intervals, accounts for gaps and detects missed transitions',()=>{
  const truth=parseTimeline('start,end,state\n0,2,standing\n2,5,ground')
  const pred=parseTimeline('start,end,state\n0,2.25,standing\n2.25,5,ground')
  const result=compare(pred,truth)
  assert.equal(result.time_accuracy,.95)
  assert.equal(result.transitions.mean_absolute_error_s,.25)
  assert.equal(result.states.ground.absolute_error_s,.25)
  assert.deepEqual(result.differences,[{start:2,end:2.25,predicted:'standing',reference:'ground'}])
  const gap=parseTimeline('start,end,state\n1,5,standing')
  assert.equal(compare(gap,truth).unknown_s,1)
  assert.equal(compare(gap,truth).transitions.missed,1)
  assert.throws(()=>compare(truth,gap))
  assert.throws(()=>compare(truth,{...truth,duration:7}))
})

test('clip list contains only bookmarks and preserves multiline notes',()=>{
  const project=parseTimeline('start,end,state,saved\n0,1,standing,false\n1,2,ground,true')
  project.segments[1].notes='Cut\r\n0,1,end'
  const csv=clipsCSV([project])
  assert.doesNotMatch(csv,/standing/)
  assert.deepEqual(parseTimeline(csv).segments[1],project.segments[1])
})

test('coerces clocks and fills all gaps without merging review cuts', () => {
  const rows = [
    'start,end,state,confidence,title,duration',
    '0:04,00:00:05,back,0.77,Test,7',
    '1,2,Standing,,Test,7',
    '2,3,standing,0,Test,7'
  ]
  const data = parseTimeline('\uFEFF' + rows.join('\r\n'))
  assert.equal(data.duration, 7)
  assert.equal(data.title, 'Test')
  assert.deepEqual(data.segments.map(s => [s.start, s.end, s.state, s.confidence]), [
    [0,1,'unknown',null], [1,2,'standing',null], [2,3,'standing',0],
    [3,4,'unknown',null], [4,5,'back',0.77], [5,7,'unknown',null]
  ])
})

test('exported spreadsheet remains readable and protects formulas', () => {
  const notes = ['Hello, "team"\r\nAnother line', '=1+1', "'=1", "'plain", '\t@SUM(1,1)', '  +2', '－15']
  const data = {
    title: '-intro',
    duration: notes.length,
    segments: notes.map((note, i) => ({
      start: i, end: i+1, state: 'ground', control: 'blue', notes: note,
      confidence: 0.86, saved: i === 0, reviewed: true
    }))
  }
  const csv = toCSV(data)
  assert.match(csv, /"'=1\+1"/)
  assert.match(csv, /"'\t@SUM/)
  assert.match(csv, /"'  \+2"/)
  assert.match(csv, /"'-intro"/)
  assert.deepEqual(parseTimeline(csv), data)
  assert.deepEqual(parseTimeline(JSON.stringify(data)), data)
})

test('malformed data is rejected', () => {
  const base = {start:0, end:2, state:'clinch'}
  for (const row of [{start:null}, {start:''}, {end:0}, {end:'05:75'}, {state:'invalid'},
    {confidence:1.01}, {control:'white'}, {notes:42}, {reviewed:'maybe'}, {start:true}]) {
    assert.throws(() => parseTimeline(JSON.stringify([{...base, ...row}])))
  }
  assert.throws(() => parseTimeline(JSON.stringify([base,base])), /overlap/)
  assert.throws(() => parseTimeline(JSON.stringify({duration:1,segments:[base]})), /shorter/)
  for (const text of ['', '{}', '[', 'title', 'start,end,state', 'start,end,state\n1,2',
    'start,end,state\n"1,2,3', 'start,end,state\n"1"q,2,3', 'predictions\nbad']) {
    assert.throws(() => parseTimeline(text))
  }
})

function predictions(frames) {
  const rows = frames.map(detections => {
    const predictions = Object.entries(detections).map(([name, confidence]) => ({class:name, confidence}))
    return '"' + JSON.stringify({predictions}).replaceAll('"','""') + '",<deducted_image>'
  })
  return ['predictions,output_image', ...rows].join('\n')
}

test('Roboflow resolves conflicts and ignores referees, keeping one state per frame', () => {
  const csv = predictions([
    {'Standing fighter':0.8, Referee:1, Standing:0.7},
    {'Clinch Position':0.84, Ground:0.8},
    {'Ground Position':0.97, Standing:0.57},
    {Standing:0.49},
    {Referee:1},
    {},
    {'Cage clinch':0.9},
    {'Back control':0.98},
    {'Scramble':0.66}
  ])
  const data = parseTimeline(csv, 2)
  assert.equal(data.duration, 4.5)
  assert.deepEqual(data.segments.map(s => [s.start,s.state,s.confidence]), [
    [0,'standing',0.8], [0.5,'unknown',0], [1,'ground',0.97], [1.5,'unknown',0],
    [3,'cage',0.9], [3.5,'back',0.98], [4,'scramble',0.66]
  ])
  for (const rate of [true,0,-1,NaN,10001]) assert.throws(() => parseTimeline(csv,rate))
  assert.throws(() => parseTimeline(predictions([{Ground:1.01}])), /confidence/)
})

test('smooths brief gaps with reduced confidence, preserving explicit breaks', () => {
  const s = {Standing:0.9}
  const data = parseTimeline(predictions([s, {}, s, {Replay:1}, s, s, {Clinch:0.77}, s, s]), 10)
  assert.deepEqual(data.segments.map(x => [x.start,x.end,x.state,x.confidence]), [
    [0,0.3,'standing',0.6], [0.3,0.4,'inactive',1], [0.4,0.9,'standing',0.72]
  ])
  assert.match(data.segments[0].notes, /0\.100s/)
  assert.deepEqual(parseTimeline(toCSV(data)), data)
})
