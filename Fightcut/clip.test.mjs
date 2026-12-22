import test from 'node:test'
import assert from 'node:assert/strict'
import {canRender, clipRanges, finalizeWebm, renderClips} from './web/clip.mjs'

test('adjacent bookmarks join without changing the source cuts', () => {
  const cuts = [{start:0,end:.2}, {start:.2,end:1}, {start:2,end:3.01}]
  assert.deepEqual(clipRanges(cuts, 3), [{start:0,end:1}, {start:2,end:3}])
  assert.equal(cuts[0].end, .2)
  assert.equal(cuts[2].end, 3.01)
})

test('empty, overlapping or invalid requests are rejected', () => {
  for (const cuts of [[], [{start:0,end:4}], [{start:0,end:1},{start:.5,end:2}],
    [{start:-1,end:1}], [{start:0,end:NaN}], [{start:.1,end:.1}]]) {
    assert.throws(() => clipRanges(cuts, 3))
  }
  assert.throws(() => clipRanges([{start:0,end:.1}], Infinity))
})

test('invalid sources, aborted jobs and unsupported clients cannot report a successful download', async () => {
  assert.equal(canRender(), false)
  await assert.rejects(renderClips({url:'https://example.org/video.mp4'}), /local video/)
  await assert.rejects(renderClips({url:'blob:local'}), /cannot record/)
  const controller = new AbortController()
  controller.abort()
  await assert.rejects(renderClips({url:'blob:local',signal:controller.signal}), {name:'AbortError'})
})

test('WebM streaming metadata uses the measured duration and keeps packet bytes intact', async () => {
  // Header, unbounded Segment, Info with TimecodeScale of 2,000,000 ns, and payload.
  const header = Buffer.from('1a45dfa3801853806701ffffffffffffff1549a966872ad7b1831e8480', 'hex')
  const payload = Buffer.from('1f43b67580', 'hex')
  const input = new Blob([header,payload], {type:'video/webm'})
  const result = await finalizeWebm(input, 475)
  const out = Buffer.from(await result.arrayBuffer())
  assert.equal(result.type, input.type)
  assert.equal(out.readDoubleBE(header.length+3), 237.5)
  assert.deepEqual(out.subarray(-payload.length), payload)
  assert.equal(await finalizeWebm(result, 500), result)
  const unsupported = new Blob([payload])
  assert.equal(await finalizeWebm(unsupported, 475), unsupported)
})
