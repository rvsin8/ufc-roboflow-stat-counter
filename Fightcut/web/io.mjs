// Timeline times are elapsed media seconds. Gaps are explicitly unlabeled.
const states = new Set(['standing', 'clinch', 'cage', 'ground', 'back', 'scramble', 'inactive', 'unknown'])
const fields = ['start', 'end', 'state', 'confidence', 'control', 'notes', 'saved', 'reviewed', 'title', 'duration']

function fail(message) {
  throw new Error(message)
}

function number(value, field) {
  if (typeof value === 'string' && /^(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim())) {
    value = Number(value)
  }
  if (!Number.isFinite(value) || value < 0) fail(field + ' must be a nonnegative number.')
  return value
}

function seconds(value, field) {
  if (typeof value === 'string' && value.includes(':')) {
    const parts = value.trim().split(':')
    if (!/^\d+(?::[0-5]\d){1,2}(?:\.\d+)?$/.test(value.trim())) {
      fail(field + ' must use seconds, MM:SS or HH:MM:SS.')
    }
    value = parts.reduce((t, part) => t * 60 + Number(part), 0)
  }
  return number(value, field)
}

function score(value, field) {
  if (value == null || value === '') return null
  const n = number(value, field)
  if (n > 1) fail(field + ' must be between 0 and 1.')
  return n
}

function flag(value, field) {
  if (typeof value === 'string') value = value.toLowerCase()
  if ([true, 1, 'true', '1'].includes(value)) return true
  if ([false, 0, 'false', '0'].includes(value)) return false
  fail(field + ' must be true or false.')
}

// Match the CLI: retain the best score per state, then choose at most one
// state per frame. Referees and other unrelated detections do not vote.
function stateOf(label) {
  const words = new Set(label.toLowerCase().match(/[a-z]+/g))
  if (['inactive','break','replay','nonaction'].some(w => words.has(w))) return 'inactive'
  if (words.has('scramble')) return 'scramble'
  if (words.has('back') && (words.has('control') || words.size === 1)) return 'back'
  if (words.has('cage') || words.has('fence')) return 'cage'
  if (words.has('clinch')) return 'clinch'
  if (words.has('ground') || words.has('grounded')) return 'ground'
  if (words.has('standing')) return 'standing'
}

function classify(cell, row, reproduce) {
  let data
  const label = 'CSV row ' + row
  try { data = JSON.parse(cell) }
  catch { fail(label + ' needs valid predictions JSON.') }
  const detections = Array.isArray(data) ? data : data?.predictions
  if (!Array.isArray(detections)) fail(label + ' needs a predictions array.')
  if(reproduce){
    const w=data.image?.width,h=data.image?.height
    const boxes=[]
    if(Number.isFinite(w)&&Number.isFinite(h)&&w>0&&h>0)for(const d of detections){
      if(!d||![d.x,d.y,d.width,d.height,d.confidence].every(Number.isFinite)||d.width<=0||d.height<=0)continue
      const name=String(d.class??d.class_name??'Detection')
      boxes.push({name,state:stateOf(name),score:d.confidence,x:(d.x-d.width/2)/w,y:(d.y-d.height/2)/h,w:d.width/w,h:d.height/h})
    }
    reproduce({aspect:w>0&&h>0?w/h:null,boxes})
  }
  const scores = {}
  for (const detection of detections) {
    const name = detection?.class ?? detection?.class_name
    if (typeof name !== 'string') fail(label + ' contains a detection without a class name.')
    const state = stateOf(name)
    if (!state) continue
    if (typeof detection.confidence !== 'number') fail(label + ' is missing a numeric confidence.')
    scores[state] = Math.max(scores[state] ?? 0, score(detection.confidence, label + ' confidence'))
  }
  const [best, next] = Object.entries(scores).sort((a,b) => b[1] - a[1])
  if (!best || best[1] < 0.5 || (next && best[1] - next[1] < 0.1)) return ['unknown', 0]
  return best
}

function appendRun(list, start, end, state, mass, bridged = 0) {
  const previous = list.at(-1)
  if (previous?.state === state) {
    previous.end = end
    previous.mass += mass
    previous.bridged += bridged
  } else list.push({start, end, state, mass, bridged})
}

function fromFrames(frames, rate) {
  const fps = number(rate, 'Frame rate')
  if (!fps || fps > 10000 || !Number.isFinite(frames.length / fps)) fail('Frame rate must be positive and at most 10000 fps.')
  const runs = [], merged = []
  frames.forEach(([state, confidence], i) => {
    const start = i / fps, end = (i + 1) / fps
    appendRun(runs, start, end, state, confidence * (end - start))
  })
  // Bridge a dropout shorter than 150 ms between matching active runs.
  // Only overwrite a known state when both neighbors are stable.
  // Its duration still counts against the resulting segment confidence.
  runs.forEach(({start, end, state, mass}, i) => {
    const left = runs[i-1], right = runs[i+1]
    if (end - start < 0.15 && state !== 'inactive' && left && right &&
        left.state === right.state && !['inactive','unknown'].includes(left.state) &&
        (state === 'unknown' || Math.min(left.end - left.start, right.end - right.start) >= 0.15)) {
      appendRun(merged, start, end, left.state, 0, end - start)
    } else appendRun(merged, start, end, state, mass)
  })
  const segments = merged.map(({start, end, state, mass, bridged}) => {
    const segment = {
      start: +start.toFixed(6), end: +end.toFixed(6), state, confidence: +(mass / (end - start)).toFixed(4)
    }
    if (bridged) segment.notes = 'Smoothed ' + bridged.toFixed(3) + 's of brief conflicting or missing detections.'
    return segment
  })
  return {title: 'Roboflow predictions', duration: segments.at(-1).end, segments}
}

function timeline(data) {
  const {title, duration, segments} = Array.isArray(data) ? {segments: data} : data ?? {}
  if (!Array.isArray(segments) || !segments.length) fail('Include at least one segment with start, end and state.')
  if (title != null && typeof title !== 'string') fail('The title must be text.')
  const sorted = segments.map((s, index) => {
    const label = 'Segment ' + (index + 1) + ' '
    if (!s || typeof s !== 'object') fail(label + 'must contain start, end and state.')
    const start = seconds(s.start, label + 'start')
    const end = seconds(s.end, label + 'end')
    if (start >= end) fail(label + 'must end after it starts.')
    const state = typeof s.state === 'string' ? s.state.trim().toLowerCase() : ''
    if (!states.has(state)) fail(label + 'needs a valid state (' + [...states].join(', ') + ').')
    const entry = {start, end, state, confidence: score(s.confidence, label + 'confidence')}
    if (s.control != null && s.control !== '') {
      if (s.control !== 'red' && s.control !== 'blue') fail(label + 'control must be red, blue or empty.')
      entry.control = s.control
    }
    if (s.notes != null) {
      if (typeof s.notes !== 'string') fail(label + 'notes must be text.')
      entry.notes = s.notes
    }
    for (const key of ['saved', 'reviewed']) {
      if (s[key] != null && s[key] !== '') entry[key] = flag(s[key], label + key)
    }
    return entry
  }).sort((a,b) => a.start - b.start)
  const out = []
  let cursor = 0
  const gap = end => out.push({start: cursor, end, state: 'unknown', confidence: null})
  for (const s of sorted) {
    if (s.start < cursor) fail('Segments overlap at ' + s.start + ' seconds. Use one state at a time.')
    if (s.start > cursor) gap(s.start)
    out.push(s)
    cursor = s.end
  }
  const total = duration == null || duration === '' ? cursor : seconds(duration, 'Duration')
  if (total < cursor) fail('Duration is shorter than the last segment.')
  if (total > cursor) gap(total)
  return {title: title?.trim() || 'Imported timeline', duration: total, segments: out}
}

// Quoted CSV may contain escaped quotes, commas, CRLF and multiline notes.
function* rows(text) {
  let row = [], field = '', quoted = false, closed = false
  for (let i = 0; i <= text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c === undefined) fail('The last CSV field has a missing closing quote.')
      if (c !== '"') field += c
      else if (text[i + 1] === '"') { field += '"'; i++ }
      else { quoted = false; closed = true }
    } else if (c === ',' || c === '\n' || c === '\r' || c === undefined) {
      row.push(field)
      field = ''
      closed = false
      if (c !== ',') {
        if (row.length > 1 || row[0].trim()) yield row
        row = []
        if (c === '\r' && text[i + 1] === '\n') i++
      }
    } else if (closed || (c === '"' && field)) fail('Unexpected text or quote in CSV. Double any embedded quotes.')
    else if (c === '"') quoted = true
    else field += c
  }
}

// Escape spreadsheet formulas, and double genuine leading apostrophes so the
// app can decode its own exports without stripping users' punctuation.
function formula(value) {
  return /^[\s\x00-\x1f]*[=+\-@＝＋－＠]|^[\t\r\n]/u.test(value)
}
function protect(value) {
  return value.startsWith("'") || formula(value) ? "'" + value : value
}
function restore(value) {
  return value.startsWith("''") || (value.startsWith("'") && formula(value.slice(1))) ? value.slice(1) : value
}

function formattedRows(data, onlySaved) {
  const {segments, title, duration} = timeline(data)
  return segments.filter(s => !onlySaved || s.saved).map(s => {
    const row = {...s, title, duration}
    return fields.map(key => {
      const cell = row[key] ?? ''
      return typeof cell === 'string' ? '"' + protect(cell).replaceAll('"', '""') + '"' : String(cell)
    }).join(',')
  })
}
export function toCSV(data) {
  return [fields.join(','), ...formattedRows(data, false)].join('\r\n') + '\r\n'
}
export function clipsCSV(items) {
  return [fields.join(','), ...items.flatMap(p=>formattedRows(p,true))].join('\r\n') + '\r\n'
}

export function parseTimeline(text, fps, onFrame) {
  if (typeof text !== 'string' || !text.trim()) fail('Choose a nonempty JSON or CSV file.')
  text = text.trimStart()
  if (text.startsWith('{') || text.startsWith('[')) {
    let data
    try { data = JSON.parse(text) }
    catch { fail('Invalid timeline JSON. Check the brackets, quotes and commas.') }
    return timeline(data)
  }
  const records = rows(text)
  const keys = records.next().value.map(k => k.trim().toLowerCase())
  if (new Set(keys).size !== keys.length) fail('CSV header names must be unique.')
  const prediction = keys.indexOf('predictions')
  if (prediction < 0 && !['start','end','state'].every(k => keys.includes(k))) {
    fail('CSV needs start, end and state columns or a Roboflow predictions column.')
  }
  const data = {segments: []}
  const frames = []
  let rowNumber = 1
  for (const row of records) {
    rowNumber++
    if (row.length !== keys.length) fail('Check the column count in CSV row ' + rowNumber + '.')
    if (prediction >= 0) {
      frames.push(classify(row[prediction], rowNumber, onFrame))
      continue
    }
    const entry = {}
    keys.forEach((key, i) => {
      if (!fields.includes(key)) return
      const value = key === 'notes' || key === 'title' ? restore(row[i]) : row[i].trim()
      if (key === 'title' || key === 'duration') {
        if (!value) return
        if (data[key] != null && data[key] !== value) fail('Use a single ' + key + ' throughout the CSV.')
        data[key] = value
      } else if (value !== '') entry[key] = value
    })
    data.segments.push(entry)
  }
  if (rowNumber === 1) fail('CSV has a header but no data.')
  if(prediction>=0&&!fps)fail("Enter the prediction rows per second for this CSV.")
  return prediction >= 0 ? fromFrames(frames, fps) : timeline(data)
}
