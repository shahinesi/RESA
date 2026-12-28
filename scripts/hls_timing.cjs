// Deterministic projection. Use the compiled RESA selector, no browser or HLS clock.
const fs = require('node:fs')
const {visibleText} = require(process.env.RESA_TIMING_JS)
const events = fs.readFileSync(process.argv[2], 'utf8').trim().split('\n').map(row=>{
  const [arrival, json] = row.split('\t')
  return {...JSON.parse(json), arrival:Number(arrival)}
})
const finals = events.filter(c=>c.is_final)
for (const seconds of [0,30,60]) {
  let i=0, epoch, saved=[], ready=0, peak=0
  for (const cue of finals) {
    const now = cue.start_ms + seconds*1000
    while (i<events.length && events[i].arrival<=now) {
      const c=events[i++]
      if (epoch!==c.epoch) { saved=[]; epoch=c.epoch }
      saved=saved.filter(old=>old.segment_id!==c.segment_id)
      if (c.text) saved.push(c)
      if (saved.length>33) saved.shift()
      peak=Math.max(peak,saved.length)
    }
    if (saved.includes(cue) && visibleText(saved,cue.start_ms,0,now,0,true)===cue.text) ready++
  }
  console.log({seconds, ready, total:finals.length, peak})
}
