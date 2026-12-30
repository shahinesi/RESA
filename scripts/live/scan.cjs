const { chromium } = require('playwright-core')
const { observe } = require('./inspect.cjs')
const { readFileSync } = require('node:fs')
const { setTimeout: sleep } = require('node:timers/promises')

async function scan(context, {id, url}) {
  const page = await context.newPage()
  const e = { id, url, checked: new Date().toISOString() }
  observe(page, e, true)
  try {
    e.page = (await page.goto(url, {waitUntil:'domcontentloaded', timeout:20000}))?.status()
    const video = page.locator('video').first()
    await video.waitFor({state:'attached', timeout:45000})
    e.player = true
    await video.evaluate(v => { v.muted = true; v.play().catch(()=>{}) })
    let start
    for (let i=0; i<36 && !e.ended && !e.encrypted; i++) {
      await sleep(1000)
      const now = await video.evaluate(v => [v.currentTime, v.webkitAudioDecodedByteCount, v.videoWidth])
      if (!now[2]) continue
      start ??= now
      e.secondsPlayed = Math.round((now[0] - start[0])*100)/100
      e.audioBytes = now[1] - start[1]
      e.width = now[2]
      if (e.secondsPlayed > 1 && e.audioBytes > 0 && e.advanced && e.ffmpeg) break
    }
  } catch (error) { e.error = error.name }
  finally { await page.close() }
  console.log(JSON.stringify(e))
}

async function main() {
  const ids = process.argv.slice(2)
  const rows = JSON.parse(readFileSync(process.env.RESA_PAGES || __dirname+'/pages.json'))
    .filter(r => !ids.length || ids.includes(r.id))
  const browser = await chromium.launch({channel:'chrome'})
  try {
    const context = await browser.newContext()
    const worker = async () => { while (rows.length) await scan(context, rows.shift()) }
    await Promise.all([worker(),worker(),worker()])
  } finally { await browser.close() }
}
main().catch(e=>{ console.error(e.name); process.exitCode = 1 })
