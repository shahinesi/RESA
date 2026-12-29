// Run alone from the repository root with --local-film and macOS Chrome.
const {chromium}=require('playwright-core'),{execFileSync:exec}=require('node:child_process')
;(async()=>{
const profile=require('node:fs').mkdtempSync(require('node:path').resolve('target/measure-'))
let b=await chromium.launchPersistentContext(profile,{channel:'chrome',headless:true,viewport:{width:1366,height:840}})
try{
let p=b.pages()[0],cdp=await b.newCDPSession(p)
await cdp.send('Network.enable');await cdp.send('Network.setCacheDisabled',{cacheDisabled:true})
await p.addInitScript(()=>{
 window.stats={cls:0,lcp:0,interaction:0}
 for(let type of ['largest-contentful-paint','layout-shift','event'])new PerformanceObserver(l=>l.getEntries().forEach(e=>{
 if(type==='layout-shift'&&!e.hadRecentInput)stats.cls+=e.value
 if(type==='largest-contentful-paint')stats.lcp=e.startTime
 if(type==='event'&&e.interactionId)stats.interaction=Math.max(stats.interaction,e.duration)
 })).observe({type,buffered:true,durationThreshold:16})
})
await p.goto('http://127.0.0.1:8080/')
await p.locator('#feature').waitFor()
await p.waitForTimeout(1400)
console.log('home',await p.evaluate(()=>[window.stats,performance.getEntriesByName('first-contentful-paint')[0].startTime,performance.getEntriesByType('resource').map(e=>[e.name.split('/').pop(),e.encodedBodySize])]))
await p.locator('#feature').click()
await p.locator('video').evaluate(v=>{v.muted=true})
await p.waitForFunction(()=>document.querySelector('video').videoWidth>0)
await p.locator('video').evaluate(v=>v.play())
await p.waitForFunction(()=>document.querySelector('#caption span').textContent.length>0,null,{timeout:75000})
console.log('playback',await p.evaluate(()=>window.stats))
for(let i=0;i<Number(process.env.RESA_SAMPLES||36);i++){
 const ps=exec('ps',['-A','-o','pid=,ppid=,%cpu=,rss=,command='],{encoding:'utf8'}).trim().split('\n').map(l=>l.trim().split(/\s+/))
 const rust=ps.find(x=>x[4]==='target/release/resa'&&x[5]==='--local-film')[0]
 const chrome=ps.find(x=>x.join(' ').includes('--user-data-dir='+profile)&&!x.join(' ').includes('--type=')&&x[4].includes('Applications/Google'))[0]
 let family=new Set([chrome])
 for(let n=0;n<4;n++)for(const r of ps)if(family.has(r[1]))family.add(r[0])
 const sum=f=>[2,3].map(k=>+(ps.filter(f).reduce((s,x)=>s+Number(x[k]),0)/(k===2?1:1024)).toFixed(2))
 const v=await p.evaluate(()=>{let q=document.querySelector('video').getVideoPlaybackQuality();return [q.totalVideoFrames,q.droppedVideoFrames]})
 const health=await (await fetch('http://127.0.0.1:8080/api/v1/channels/demo-a/status')).json()
 const m=health.metrics
 console.log(JSON.stringify([Date.now(),...sum(x=>x[0]===rust),...sum(x=>x[1]===rust),...sum(x=>family.has(x[0])),...v,health.rtf,m.queue_depth,m.skipped_frames,m.reconnects,health.clients]))
 await p.waitForTimeout(1000)
}
}finally{await b.close()}
})().catch(console.error)
