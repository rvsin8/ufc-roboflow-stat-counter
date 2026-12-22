// Real-time local export. For frame-accurate boundaries use the FFmpeg renderer.
const AudioEngine = globalThis.AudioContext || globalThis.webkitAudioContext

function supportedType() {
  return ['video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4']
    .find(type => globalThis.MediaRecorder?.isTypeSupported?.(type))
}

export function canRender() {
  return Boolean(globalThis.HTMLCanvasElement?.prototype.captureStream &&
    AudioEngine?.prototype.createMediaStreamDestination &&
    AudioEngine?.prototype.createMediaElementSource && supportedType())
}

export function clipRanges(segments, duration) {
  if (!Array.isArray(segments) || !segments.length) throw Error('Choose at least one clip.')
  if (!Number.isFinite(duration) || duration <= 0) throw Error('Unknown source duration.')
  const cuts = []
  for (const {start, end} of segments) {
    const prev = cuts.at(-1)
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 ||
        end <= start || start >= duration || end > duration + .05 ||
        (prev && start < prev.end)) {
      throw Error('Choose ordered, non-overlapping clips within the attached video.')
    }
    // Adjacent bookmarks need no intermediate seek or recording pause.
    if (prev && start === prev.end) prev.end = Math.min(end, duration)
    else cuts.push({start, end: Math.min(end, duration)})
  }
  return cuts
}

// Each asynchronous stage listens for cancellation, decode and encoder errors.
// Always remove listeners and timers, including on failed seek/play operations.
function stage(signal, begin, maxMs = 15000) {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason)
    let dispose
    const cancel = () => finish(signal.reason)
    const timeout = setTimeout(() => finish(Error('Video export stalled. Try a shorter clip or use FFmpeg.')), maxMs)
    function finish(error) {
      clearTimeout(timeout)
      signal.removeEventListener('abort', cancel)
      dispose?.()
      if (error) reject(error)
      else resolve()
    }
    signal.addEventListener('abort', cancel, {once:true})
    try { dispose = begin(finish) } catch (error) { finish(error) }
  })
}

function waitFor(target, event, start, signal) {
  return stage(signal, done => {
    const onReady = () => done()
    target.addEventListener(event, onReady, {once:true})
    try { start() } catch (error) { target.removeEventListener(event, onReady); throw error }
    return () => target.removeEventListener(event, onReady)
  })
}

// Chromium streams unindexed WebM with no Duration. A decoder can play that
// stream, but it cannot report a finite duration when the clip is reimported.
// Only amend the narrow streaming layout (unknown-sized Segment, Info first).
// Leave other containers, indexes, widths and existing durations untouched.
export async function finalizeWebm(blob, recordedMs) {
  if (!Number.isFinite(recordedMs) || recordedMs <= 0) return blob
  const head = new Uint8Array(await blob.slice(0, 4096).arrayBuffer())
  const is = (offset, bytes) => bytes.every((b,i) => head[offset+i] === b)
  if (!is(0,[0x1a,0x45,0xdf,0xa3]) || !(head[4] & 0x80)) return blob
  const segment = 5 + (head[4] & 0x7f)
  if (!is(segment,[0x18,0x53,0x80,0x67,1,255,255,255,255,255,255,255])) return blob
  const info = segment + 12
  if (!is(info,[0x15,0x49,0xa9,0x66]) || !(head[info+4] & 0x80)) return blob
  const size = head[info+4] & 0x7f
  const end = info + 5 + size
  const duration = new Uint8Array(11)
  if (size + duration.length >= 127 || end > head.length) return blob
  let tickNs = 1e6
  for (let p = info + 5; p < end;) {
    // Info fields here have one-, two- or three-byte IDs and a one-byte size.
    const width = Math.clz32(head[p]) - 23
    if (width > 3 || !(head[p+width] & 0x80) || is(p,[0x44,0x89]) || head[p] === 0xbf) return blob
    const length = head[p+width] & 0x7f
    const next = p + width + 1 + length
    if (next > end) return blob
    if (is(p,[0x2a,0xd7,0xb1])) {
      tickNs = head.slice(p+width+1,next).reduce((n,b)=>n*256+b,0)
      if (!tickNs) return blob
    }
    p = next
  }
  duration.set([0x44,0x89,0x88])
  new DataView(duration.buffer).setFloat64(3, recordedMs * 1e6 / tickNs)
  head[info+4] += duration.length
  return new Blob([head.subarray(0,end), duration, blob.slice(end)], {type:blob.type})
}

export async function renderClips({url, segments, signal, progress = () => {}}) {
  if (signal?.aborted) throw signal.reason
  if (typeof url !== 'string' || !url.startsWith('blob:')) throw Error('Attach the local video first.')
  if (!canRender()) throw Error('This browser cannot record video with audio. Use FFmpeg for this clip.')
  const job = new AbortController()
  const cancel = () => job.abort(signal.reason)
  const onVisibility = () => {
    if (document.hidden) job.abort(Error('Keep the tab visible while exporting the video.'))
  }
  const video = document.createElement('video')
  const canvas = document.createElement('canvas')
  const parts = []
  let recorder, stream, source, destination, engine
  try {
    signal?.addEventListener('abort', cancel, {once:true})
    document.addEventListener('visibilitychange', onVisibility)
    onVisibility()
    if (job.signal.aborted) throw job.signal.reason
    video.preload = 'auto'
    video.playsInline = true
    video.onerror = () => job.abort(Error('Could not decode the attached video.'))
    // Prefer the decoder's native stream to keep the original frame cadence.
    const direct = typeof video.captureStream === 'function'
    engine = new AudioEngine()
    await stage(job.signal, done => { engine.resume().then(() => done(), done) })
    await waitFor(video, 'loadeddata', () => { video.src = url }, job.signal)
    if (!Number.isFinite(video.duration) || !video.videoWidth || !video.videoHeight)
      throw Error('The file has no readable video track or duration.')
    const cuts = clipRanges(segments, video.duration)
    const duration = cuts.reduce((sum, cut) => sum + cut.end - cut.start, 0)
    // Use a single audio clock for playback, independent of speaker latency.
    source = engine.createMediaElementSource(video)
    destination = engine.createMediaStreamDestination()
    source.connect(destination)
    let draw = () => {}
    if (direct) {
      const native = video.captureStream()
      for (const track of native.getAudioTracks()) track.stop()
      stream = new MediaStream(native.getVideoTracks())
      if (!stream.getVideoTracks().length) throw Error('Could not capture the video track. Use FFmpeg.')
    } else {
      canvas.width = video.videoWidth
      canvas.height = video.videoHeight
      const context = canvas.getContext('2d', {alpha:false})
      if (!context) throw Error('Video recording canvas unavailable.')
      const manual = !!globalThis.CanvasCaptureMediaStreamTrack?.prototype.requestFrame
      stream = manual ? canvas.captureStream(0) : canvas.captureStream()
      const [videoTrack] = stream.getVideoTracks()
      draw = () => {
        context.drawImage(video, 0, 0, canvas.width, canvas.height)
        if (manual) videoTrack.requestFrame()
      }
    }
    for (const track of destination.stream.getAudioTracks()) stream.addTrack(track)
    const encoding = supportedType()
    recorder = new MediaRecorder(stream, {mimeType:encoding})
    recorder.onerror = e => job.abort(e.error || Error('The video encoder failed.'))
    recorder.ondataavailable = ({data}) => { if (data.size) parts.push(data) }
    let stopped = false
    recorder.onstop = () => { stopped = true }
    let elapsed = 0, recordedMs = 0
    progress(0)
    for (const [i, {start, end}] of cuts.entries()) {
      if (video.currentTime !== start)
        await waitFor(video, 'seeked', () => { video.currentTime = start }, job.signal)
      draw()
      await stage(job.signal, done => { video.play().then(() => done(), done) })
      if (i) recorder.resume()
      else recorder.start(1000)
      const started = performance.now()
      draw()
      await stage(job.signal, done => {
        let timer, lastFrame
        const update = () => {
          try {
            if (video.currentTime >= end || video.ended) return done()
            if (recorder.state === 'inactive') return done(Error('The browser stopped recording.'))
            const decoded = video.getVideoPlaybackQuality?.().totalVideoFrames
            if (!decoded || lastFrame !== decoded) {
              draw()
              lastFrame = decoded
              progress((elapsed + Math.max(0, video.currentTime - start)) / duration)
            }
            timer = setTimeout(update, 8)
          } catch (error) { done(error) }
        }
        timer = setTimeout(update, 8)
        return () => clearTimeout(timer)
      }, 15000 + (end - start) * 1500)
      video.pause()
      recordedMs += performance.now() - started
      if (i + 1 < cuts.length) recorder.pause()
      elapsed += end - start
    }
    if (!stopped) await waitFor(recorder, 'stop', () => {
      if (recorder.state !== 'inactive') recorder.stop()
    }, job.signal)
    if (Math.abs(recordedMs-duration*1000)>Math.max(150, cuts.length*50)) {
      throw Error('Recording took '+(recordedMs/1000).toFixed(2)+'s for '+duration.toFixed(2)+'s of video. Use FFmpeg to preserve timing.')
    }
    if (!parts.length) throw Error('The browser produced no video data. Use FFmpeg for this cut.')
    const mime = (parts[0].type || recorder.mimeType || encoding).split(';')[0]
    let blob = new Blob(parts, {type:mime})
    if (mime === 'video/webm') blob = await finalizeWebm(blob, recordedMs)
    // Refuse empty, audio-only or unreadable recordings before offering them.
    const check = URL.createObjectURL(blob)
    video.onerror = () => job.abort(Error('The encoded clip could not be played. Try FFmpeg.'))
    try {
      await waitFor(video, 'loadeddata', () => { video.src = check }, job.signal)
      if (!video.videoWidth || !video.videoHeight) throw Error('Missing video track. Try FFmpeg.')
    } finally { URL.revokeObjectURL(check) }
    progress(1)
    return {blob, extension:mime === 'video/mp4' ? 'mp4' : 'webm'}
  } finally {
    signal?.removeEventListener('abort', cancel)
    document.removeEventListener('visibilitychange', onVisibility)
    video.onerror = null
    video.pause()
    if (recorder && recorder.state !== 'inactive') recorder.stop()
    source?.disconnect()
    for (const track of stream?.getTracks() || []) track.stop()
    for (const track of destination?.stream.getTracks() || []) track.stop()
    video.removeAttribute('src')
    video.load()
    if (engine && engine.state !== 'closed') await engine.close().catch(() => {})
  }
}
