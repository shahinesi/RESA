// Test the actual RESA site in installed Chrome. Emit only measurements, no media or transcripts.
const { chromium } = require('playwright-core')
const { setTimeout:sleep } = require('node:timers/promises')
const {hasLetter}=require('./letters.cjs')
const base = 'http://127.0.0.1:8080/'
async function watch(page, id, first) {
  const started = Date.now()
  const e = {id, checked:new Date().toISOString(), finals:0, matched:0, foreign:0}
  const finals = new Set()
  let previous, session, start
  const onSocket = ws=>{
    if (!ws.url().endsWith('/'+id+'/live')) return
    ws.on('framereceived', ({payload})=>{
      const c = JSON.parse(payload)
      if (c.channel_id!==id) e.foreign++
      else if(c.is_final && hasLetter(c.text,c.language)){ finals.add(c.text); e.finals++ }
    })
  }
  page.on('websocket',onSocket)
  try {
    if (first) await page.goto(base+(process.env.FAST?'?buffer=0':'')+'#watch/'+id)
    else {
      try {
        if(!await page.locator('#switches').isVisible())
          await page.locator('#switch').click({timeout:3000})
        await page.locator('#switches [data-channel="'+id+'"]').click({timeout:4000})
      } catch {
        e.linkFallback = true
        await page.goto(base+(process.env.FAST?'?buffer=0':'')+'#watch/'+id)
      }
    }
    let playingAt
    const limit = Number(process.env.LIMIT || 120)
    while(Date.now()-started < limit*1000){
      await sleep(1000)
      const row = await page.evaluate(()=>{
        const v=document.querySelector('video')
        if(v.paused&&v.readyState>=2) {v.muted=true;v.play().catch(()=>{})}
        const q=v.getVideoPlaybackQuality()
        return {t:v.currentTime, width:v.videoWidth, frames:q.totalVideoFrames, dropped:q.droppedVideoFrames,
          audio:v.webkitAudioDecodedByteCount, cap:document.querySelector('#caption span').textContent,
          history:document.querySelector('#history').childElementCount,
          heading:document.querySelector('#headline').textContent}
      })
      const {state,metrics} = await fetch(base+'api/v1/channels/'+id+'/status').then(r=>r.json())
      e.status = state
      e.samePage = page.url().startsWith(base) && page.url().endsWith('#watch/'+id)
      e.audioMs = metrics.audio_ms
      e.reconnects = metrics.reconnects
      if(['restricted','unavailable'].includes(state)) break
      if(!metrics.session || !row.width) continue
      playingAt ??= Date.now()
      if(session!==metrics.session){
        session=metrics.session
        previous=undefined
        start=row
        e.startMs=Date.now()-started
        e.window=metrics.buffer_seconds
      }
      if(finals.has(row.cap)) e.matched++
      if(previous && row.t>previous.t && row.frames>previous.frames && row.audio>previous.audio){
        e.width=row.width
        e.frames=row.frames-start.frames
        e.dropped=row.dropped-start.dropped
        e.secondsPlayed=Math.round((row.t-start.t)*100)/100
        e.audioBytes=row.audio-start.audio
        e.history=row.history
      }
      previous=row
      if(e.secondsPlayed>=Number(process.env.WATCH_SECONDS || 4) &&
          (e.matched || e.secondsPlayed>=Number(process.env.GRACE || 12))) break
      if(playingAt && Date.now()-playingAt>35000 && !e.secondsPlayed) break
    }
  } catch(error) { e.error=error.name }
  finally { page.off('websocket',onSocket) }
  e.elapsed=Math.round((Date.now()-started)/1000)
  console.log(JSON.stringify(e))
}
async function main(){
  const browser=await chromium.launch({channel:'chrome',headless:!process.env.VISIBLE})
  try {
    const ids=process.argv.slice(2)
    const page=await browser.newPage()
    await page.addInitScript(()=>{localStorage.setItem('resa.finalOnly','true')})
    for (const [i,id] of ids.entries()) await watch(page,id,i===0)
  } finally {await browser.close()}
}
main().catch(e=>{console.error(e.name);process.exitCode=1})
