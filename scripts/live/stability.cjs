// Run against a local --live server. No source requests or caption text are logged.
const { chromium } = require('playwright-core')
const { setTimeout:sleep } = require('node:timers/promises')
const assert = require('node:assert/strict')
const root = process.env.RESA_TEST_URL || 'http://127.0.0.1:8080/'
const status = async id => (await fetch(root+'api/v1/channels/'+id+'/status')).json()

async function main(){
  const browser = await chromium.launch({channel:'chrome',headless:false})
  const page = await browser.newPage()
  const seen = new Set()
  let foreign = 0
  page.on('websocket',socket=>{
    const station = socket.url().split('/').at(-2)
    socket.on('framereceived',({payload})=>{
      const c = JSON.parse(payload)
      if (c.channel_id!==station) foreign++
      else if(c.is_final && /[آ-ی]/.test(c.text)) seen.add(c.text)
    })
  })
  try {
    await page.addInitScript(()=>localStorage.setItem('resa.finalOnly','true'))
    await page.goto(root+'#watch/tv1')
    await page.locator('#name').click()
    await page.waitForFunction(()=>document.querySelector('video').readyState>=2,null,{timeout:165000})
    await page.evaluate(async()=>{
      const v = document.querySelector('video')
      const audio = new AudioContext()
      const analyser = audio.createAnalyser()
      audio.createMediaElementSource(v).connect(analyser)
      const gain = audio.createGain()
      gain.gain.value=0.03
      analyser.connect(gain).connect(audio.destination)
      await audio.resume()
      v.muted=false
      await v.play()
      const values = new Float32Array(analyser.fftSize)
      window.rms = () => {
        analyser.getFloatTimeDomainData(values)
        return Math.sqrt(values.reduce((sum,n)=>sum+n*n,0)/values.length)
      }
    })
    const duration=Number(process.env.WATCH_SECONDS || 180)
    const begin = Date.now()
    const first = await status('tv1')
    let audio=0, matched=0, before, last, stalls=0, live=0
    while(Date.now()-begin<duration*1000){
      const row = await page.evaluate(()=>{
        const v=document.querySelector('video')
        const quality = v.getVideoPlaybackQuality()
        return { t:v.currentTime, frames:quality.totalVideoFrames, dropped:quality.droppedVideoFrames,
          decoded:v.webkitAudioDecodedByteCount, width:v.videoWidth,
          rms:window.rms(), history:document.querySelector('#history').childElementCount,
          text:document.querySelector('#caption span').textContent }
      })
      const s=await status('tv1')
      before ??= row
      if(row.rms>0.0001) audio++
      if(seen.has(row.text)) matched++
      if(last && row.t===last.t) stalls++
      if(s.state==='live') live++
      last=row
      assert.equal(page.url(),root+'#watch/tv1')
      console.log(JSON.stringify({sec:Math.round((Date.now()-begin)/1000),...row,text:undefined,
        matches:seen.has(row.text),finals:seen.size,phase:s.state,clients:s.clients,
        pid:s.metrics.ffmpeg_pid,rtf:s.rtf,sessionChanged:first.metrics.session!==s.metrics.session}))
      await sleep(1000)
    }
    const result = {duration, played:last.t-before.t, frames:last.frames-before.frames,
      dropped:last.dropped-before.dropped, decoded:last.decoded-before.decoded,audio,matched,foreign,stalls,live}
    console.log(JSON.stringify(result))
    assert(audio>0 && matched>0 && foreign===0 && result.played>0 && result.decoded>0)
  } finally {await browser.close()}
}
main().catch(e=>{console.error(e.name);process.exitCode=1})
