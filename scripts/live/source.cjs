// One fresh, signed-out publisher session per active channel. The browser handles
// redirects, CORS, headers and URL renewal. Only clear, rendered A/V leaves it.
const { chromium } = require('playwright-core')
const { spawn } = require('node:child_process')
const { setTimeout: sleep } = require('node:timers/promises')
const { observe } = require('./inspect.cjs')
const pages = require('./pages.json')

const { createInterface } = require('node:readline')

async function play(context, id, dir, signal) {
  const page = await context.newPage()
  let encoder
  const close = () => {
    encoder?.stdin.end()
    encoder?.kill()
    return page.close().catch(()=>{})
  }
  signal.addEventListener('abort', close, {once:true})
  try {
    if (signal.aborted) return 0
    const { url } = pages.find(row => row.id === id)
    const origin = new URL(url).origin
    const evidence = {}
    observe(page, evidence)
    page.on('crash', close)
    const response = await page.goto(url, {waitUntil:'domcontentloaded', timeout:30000})
    if ([401,403,451].includes(response?.status())) return 3
    if (!response?.ok() || new URL(page.url()).origin !== origin) return 1
    await page.locator('video').first().evaluate(v => {
      v.muted = true
      v.play().catch(()=>{})
    }, undefined, {timeout:45000})
    await page.waitForFunction(() => {
      const v = document.querySelector('video')
      return v && v.videoWidth && v.webkitAudioDecodedByteCount > 0 && !v.paused
    }, null, {timeout:35000}).catch(()=>{})
    if (evidence.encrypted || (evidence.restricted && evidence.manifest !== 200)) return 3
    if (evidence.ended) return 4
    if (id === 'azarbayjan' && !evidence.westAzerbaijanTV) return 7
    if (evidence.invalid || !(evidence.segments || evidence.dash)) return 5

    const encoderOptions = process.platform === 'darwin'
      ? ['-c:v','h264_videotoolbox','-b:v','1450k','-g','50','-bf','0','-realtime','1']
      : ['-c:v','libx264','-preset','ultrafast','-tune','zerolatency','-threads','2',
         '-pix_fmt','yuv420p','-b:v','1450k','-g','50','-bf','0']
    const args = [
      '-nostdin','-hide_banner','-loglevel','error','-protocol_whitelist','pipe','-f','webm','-i','pipe:0',
      '-map','0:v:0','-map','0:a:0','-vf','scale=768:432:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=768:432:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=25',
      ...encoderOptions,
      '-af','aresample=async=1000','-c:a','aac','-ar','48000','-b:a','96k',
      '-f','hls','-hls_time','2','-hls_list_size','66','-hls_start_number_source','epoch',
      '-hls_flags','delete_segments+omit_endlist+temp_file','index.m3u8'
    ]
    encoder = spawn('ffmpeg', args, {cwd:dir, stdio:['pipe','ignore','ignore']})
    encoder.on('error', close)
    encoder.on('exit', close)
    encoder.stdin.on('error', close)
    await page.exposeBinding('sendLive', ({frame}, chunk) => {
      if (frame !== page.mainFrame() || new URL(frame.url()).origin !== origin ||
          typeof chunk !== 'string' || chunk.length > 4000000 || signal.aborted) return
      return new Promise(resolve => encoder.stdin.write(Buffer.from(chunk,'base64'), () => resolve()))
    })
    await page.evaluate(() => {
      const v = document.querySelector('video')
      if (!v || v.mediaKeys || v.paused || !v.videoWidth) throw Error()
      v.muted = false
      v.volume = 1
      const recorder = new MediaRecorder(v.captureStream(), {
        mimeType:'video/webm;codecs=vp8,opus', videoBitsPerSecond:1800000
      })
      if (!recorder.stream.getAudioTracks().length || !recorder.stream.getVideoTracks().length) throw Error()
      let queue = Promise.resolve(), pending = 0
      recorder.ondataavailable = e => {
        if (++pending > 8) { recorder.stop(); return }
        queue = queue.then(async () => {
          const a = new Uint8Array(await e.data.arrayBuffer())
          let s = ''
          for (let i=0; i<a.length; i+=16384) s += String.fromCharCode(...a.subarray(i,i+16384))
          await window.sendLive(btoa(s))
          pending--
        })
      }
      recorder.start(500)
    })

    let lastTime, lastAudio, progressed = Date.now(), ready = false
    const started = Date.now()
    for (;;) {
      await sleep(1000)
      if (evidence.encrypted) return 3
      if (evidence.ended || new URL(page.url()).origin !== origin) return 1
      if (ready && Date.now()-evidence.lastAdvance > 45000) return 6
      const [time,audio] = await page.evaluate(() => {
        const v = document.querySelector('video')
        if (!v || v.mediaKeys) throw Error()
        return [v.currentTime, v.webkitAudioDecodedByteCount]
      })
      if (time > lastTime && audio > lastAudio) {
        progressed = Date.now()
        if (!ready && (evidence.advanced || evidence.dash)) {
          process.stdout.write('ready\n')
          ready = true
        }
      }
      lastTime = time
      lastAudio = audio
      if (Date.now()-progressed > 20000 || (!ready && Date.now()-started > 45000))
        return evidence.restricted ? 3 : 6
    }
  } finally {
    signal.removeEventListener('abort',close)
    await close()
  }
}

// One reusable browser per slot. Load publisher assets once, but never share
// pages, capture bindings, buffers or recordings between channel sessions.
async function main() {
  const input = createInterface({input:process.stdin})
  input.pause()
  const browser = await chromium.launch(process.platform === 'darwin'
    ? {channel:'chrome',headless:true}
    : {executablePath:process.env.RESA_CHROMIUM || '/usr/bin/chromium',headless:true})
  const context = await browser.newContext()
  let active, timer, closing = false
  const shutdown = () => {
    if (closing) return
    closing = true
    clearTimeout(timer)
    active?.abort()
    void browser.close().finally(()=>process.exit(0))
  }
  browser.on('disconnected', () => process.exit(closing ? 0 : 1))
  input.on('line', line=>{
    if (line === 'stop') { active?.abort(); return }
    if (active) process.exit(1)
    clearTimeout(timer)
    const [id,dir] = JSON.parse(line)
    active = new AbortController()
    play(context,id,dir,active.signal)
      .catch(error=>error.name==='TimeoutError'?2:1)
      .then(code=>{
        active = undefined
        process.stdout.write('done '+code+'\n')
        timer=setTimeout(()=>browser.close(),90000)
      })
  })
  input.on('close',shutdown)
  for (const signal of ['SIGTERM','SIGINT']) process.on(signal,shutdown)
  input.resume()
}
main().catch(()=>process.exit(1))
