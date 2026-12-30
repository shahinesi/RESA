// Verify the delayed overlay in installed desktop Chrome. Keep media and text out of logs.
const { chromium } = require('playwright-core')
const { setTimeout: sleep } = require('node:timers/promises')
const pages = require('./pages.json')
const {hasLetter} = require('./letters.cjs')

const root = 'http://127.0.0.1:8080/'
async function status(id) {
  const r = await fetch(root+'api/v1/channels/'+id+'/status', {signal:AbortSignal.timeout(5000)})
  if (!r.ok) throw Error()
  return r.json()
}

// A non-empty DOM node alone is insufficient. Check CSS visibility and its
// intersection with both the player and the viewport during moving video.
function sample() {
  const v = document.querySelector('video')
  const span = document.querySelector('#caption span')
  const rect = span.getBoundingClientRect()
  const box = v.getBoundingClientRect()
  const quality = v.getVideoPlaybackQuality()
  const overlay=document.querySelector('#caption')
  const history=document.querySelector('#history')
  const visible = span.checkVisibility({opacityProperty:true,visibilityProperty:true}) &&
    document.querySelector('#idle').hidden && !document.hidden &&
    Math.min(rect.right,box.right,innerWidth)>Math.max(rect.left,box.left,0) &&
    Math.min(rect.bottom,box.bottom,innerHeight)>Math.max(rect.top,box.top,0)
  return {time:v.currentTime, frames:quality.totalVideoFrames-quality.droppedVideoFrames,
    dropped:quality.droppedVideoFrames, bytes:v.webkitAudioDecodedByteCount, rms:window.signal(),
    text:visible?span.textContent:'', history:document.querySelector('#history').childElementCount,
    hidden:document.hidden, width:v.videoWidth, lang:overlay.lang, dir:getComputedStyle(span).direction,
    historyLang:history.lang, historyDir:getComputedStyle(history).direction}
}

async function watch(browser, id, duration) {
  const page = await browser.newPage({viewport:{width:1080,height:760}})
  const url = root+'?buffer=30#watch/'+id
  const started = Date.now()
  const e = {id,checked:new Date().toISOString(),buffer:30,requested:duration,finals:0,partials:0,
    foreign:0,matched:0,distinct:0,signal:0,samples:0,hidden:0,stalls:0}
  const finals = new Set(), shown = new Set(), events = new Set()
  page.on('websocket', socket=>{
    if (new URL(socket.url()).pathname!=='/api/v1/channels/'+id+'/live') return
    socket.on('framereceived', ({payload})=>{
      const c = JSON.parse(payload)
      if (c.channel_id!==id) { e.foreign++; return }
      if (c.language!==e.language) { e.languageErrors++; return }
      if (!hasLetter(c.text, e.language) || events.has(c.event_id)) return
      events.add(c.event_id)
      if (c.is_final) { finals.add(c.text); e.finals++ }
      else e.partials++
    })
  })
  try {
    const {metrics:before,language}=await status(id)
    e.language=language
    e.languageErrors=0
    e.dir=language==='en'||language==='es'?'ltr':'rtl'
    await page.addInitScript(()=>localStorage.setItem('resa.finalOnly','true'))
    await page.goto(url)
    await page.locator('#name').click()
    let s
    do {
      await sleep(1000)
      s = await status(id)
      if (['restricted','unavailable'].includes(s.state) || Date.now()-started>165000) {
        e.error=s.metrics.source_error || s.state
        return e
      }
    } while(!await page.evaluate(()=>document.querySelector('video').readyState>=2))
    if(s.metrics.caption_error) { e.error=s.metrics.caption_error; return e }
    e.window=s.metrics.buffer_seconds
    e.startMs=Date.now()-started
    await page.evaluate(async()=>{
      const v=document.querySelector('video')
      const audio=new AudioContext()
      const analyser=audio.createAnalyser()
      audio.createMediaElementSource(v).connect(analyser)
      const sink=audio.createGain()
      sink.gain.value=0
      analyser.connect(sink).connect(audio.destination)
      await audio.resume()
      v.muted=false
      await v.play()
      const data=new Float32Array(analyser.fftSize)
      window.signal=()=>{
        analyser.getFloatTimeDomainData(data)
        return Math.sqrt(data.reduce((sum,n)=>sum+n*n,0)/data.length)
      }
    })
    let start=await page.evaluate(sample)
    const begin=Date.now()
    let last=start, reportAt=30
    while(Date.now()-begin<(duration+60)*1000){
      await sleep(250)
      const row=await page.evaluate(sample)
      if(row.lang!==e.language || row.historyLang!==e.language ||
          row.dir!==e.dir || row.historyDir!==e.dir) { e.error='language_markup'; break }
      if(page.url()!==url) { e.error='navigation'; break }
      if(row.time<last.time) {
        e.backstepMs=Math.round(1000*(last.time-row.time))
        // Chrome may adjust the clock during startup. Only rebase before the
        // first moving sample. Still require the entire requested interval.
        if(last!==start || e.rebased || e.backstepMs>1000 ||
            row.frames<last.frames || row.bytes<last.bytes) {
          e.error='player_reset'
          break
        }
        e.rebased=true
        start=last=row
        continue
      }
      if(row.time>last.time && row.frames>last.frames && row.bytes>last.bytes && row.width){
        e.samples++
        if(row.hidden) e.hidden++
        if(row.rms>0.0001) e.signal++
        if(finals.has(row.text)){
          e.matched++
          shown.add(row.text)
          e.firstMatch ??= +(row.time-start.time).toFixed(2)
        }
      } else e.stalls++
      if(row.time-start.time>=reportAt) {
        console.error(id,reportAt,'s',e.finals,'finals',e.matched,'visible',e.signal,'audio',e.hidden,'hidden')
        reportAt+=30
      }
      last=row
      if(row.time-start.time>=duration) break
    }
    const after=await status(id)
    if(e.languageErrors || after.language!==language) e.error='language_mismatch'
    Object.assign(e,{distinct:shown.size,history:last.history,secondsPlayed:+(last.time-start.time).toFixed(2),
      frames:last.frames-start.frames,dropped:last.dropped-start.dropped,audioBytes:last.bytes-start.bytes,
      audioMs:after.metrics.audio_ms-before.audio_ms,late:after.metrics.late_frames-before.late_frames,
      reconnects:after.metrics.reconnects-before.reconnects,sessionChanged:s.metrics.session!==after.metrics.session,
      state:after.state,samePage:page.url()===url})
  } catch(error) { e.error=error.name }
  finally { await page.close() }
  return e
}

async function main(){
  const ids=process.argv.slice(2)
  const duration=Number(process.env.WATCH_SECONDS || 90)
  if(!ids.length || !ids.every(id=>pages.some(p=>p.id===id)) || !Number.isInteger(duration) || duration<90) {
    console.error('Pass channel IDs and set WATCH_SECONDS to at least 90')
    process.exitCode=1
    return
  }
  const browser=await chromium.launch({channel:'chrome',headless:false})
  try {
    let lastError, failures=0
    for(const id of ids) {
      console.error(new Date().toISOString(),id)
      const result=await watch(browser,id,duration)
      console.log(JSON.stringify(result))
      failures=result.error && result.error===lastError ? failures+1 : 1
      lastError=result.error
      if(failures===3) {
        console.error('Three consecutive',result.error,'failures')
        process.exitCode=1
        break
      }
    }
  } finally {await browser.close()}
}
main().catch(e=>{console.error(e.name);process.exitCode=1})
