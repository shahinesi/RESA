// Run against an isolated --live server. No media or caption text is persisted.
const {chromium}=require('playwright-core')
const {execFileSync}=require('node:child_process')
const {setTimeout:sleep}=require('node:timers/promises')
const assert=require('node:assert/strict')
const root=process.env.RESA_TEST_URL || 'http://127.0.0.1:8081/'
const server=Number(process.env.RESA_SERVER_PID)
const ids=['tv1','tv2','tv3','news']
if(!server) throw Error('Set RESA_SERVER_PID')
function processes(){
  const rows=execFileSync('ps',['-A','-o','pid=,ppid=,%cpu=,rss=,comm='],{encoding:'utf8'}).trim().split('\n')
  const map=new Map(rows.map(line=>{
    const [,pid,ppid,cpu,rss,cmd]=line.trim().match(/^(\d+)\s+(\d+)\s+([\d.]+)\s+(\d+)\s+(.+)$/)||[]
    return [Number(pid),{pid:Number(pid),ppid:Number(ppid),cpu:Number(cpu),rss:Number(rss),cmd}]
  }).filter(([pid])=>pid))
  const tree=rootPid=>{
    const set=new Set([rootPid])
    for(let changed=true;changed;){
      changed=false
      for(const row of map.values()) if(set.has(row.ppid)&&!set.has(row.pid)){set.add(row.pid);changed=true}
    }
    return [...set].map(p=>map.get(p)).filter(Boolean)
  }
  const backend=tree(server), viewer=tree(process.pid).filter(r=>r.pid!==process.pid)
  const groups={rust:[],ffmpeg:[],browser:[],other:[],viewer}
  for(const r of backend){
    const c=r.cmd||''
    const k=r.pid===server?'rust':/ffmpeg/.test(c)?'ffmpeg':/chrome|chromium/i.test(c)?'browser':'other'
    groups[k].push(r)
  }
  return Object.fromEntries(Object.entries(groups).map(([k,rs])=>[k,{
    count:rs.length,cpu:Math.round(rs.reduce((s,r)=>s+r.cpu,0)*10)/10,
    rssMiB:Math.round(rs.reduce((s,r)=>s+r.rss,0)/1024)
  }]))
}
async function status(id){return (await fetch(root+'api/v1/channels/'+id+'/status')).json()}
async function main(){
 const browser=await chromium.launch({channel:'chrome',headless:false})
 const pages=[], finals=ids.map(()=>new Set()), foreign=ids.map(()=>0)
 try{
  for(const [i,id] of ids.entries()){
   const page=await browser.newPage({viewport:{width:1100,height:800}})
   page.on('websocket',ws=>{
    if(!ws.url().includes('/live'))return
    ws.on('framereceived',({payload})=>{
     const c=JSON.parse(payload)
     if(c.channel_id!==id)foreign[i]++
     else if(c.is_final)finals[i].add(c.text)
    })
   })
   await page.addInitScript(()=>localStorage.setItem('resa.finalOnly','true'))
   pages.push(page)
  }
  let active=0, failed=false
  for(const count of (process.env.PHASES || '1,2,4').split(',').map(Number)){
   for(let i=active;i<count;i++){
    await pages[i].goto(root+'?buffer=30#watch/'+ids[i],{waitUntil:'domcontentloaded',timeout:45000})
    await pages[i].locator('#name').click({timeout:15000})
   }
   active=count
   const ready=await Promise.all(pages.slice(0,count).map(p=>p.waitForFunction(
     ()=>document.querySelector('video').readyState>=2 && document.querySelector('video').currentTime>1,
     null,{timeout:120000}).then(()=>true,()=>false)))
   console.error(JSON.stringify({count,ready}))
   if(ready.some(v=>!v))failed=true
   if(process.env.INGEST_ONLY && ready.some(v=>!v)) throw Error('Not all channels started playback')
   const start=Date.now(), duration=Number(process.env.WATCH_SECONDS||90)
   let baseline, previous, progressAt=Array(count).fill(start)
   let disrupted=false
   while(Date.now()-start<duration*1000){
    const channels=await Promise.all(ids.slice(0,count).map(status))
    const visual=await Promise.all(pages.slice(0,count).map(p=>p.evaluate(()=>{
     const v=document.querySelector('video')
     return {time:v.currentTime,frames:v.getVideoPlaybackQuality().totalVideoFrames,
       audio:v.webkitAudioDecodedByteCount,caption:document.querySelector('#caption span').textContent}
    })))
    const matched=visual.map((v,i)=>finals[i].has(v.caption))
    // Only counters leave the browser.
    console.log(JSON.stringify({time:new Date().toISOString(),count,elapsed:Math.round((Date.now()-start)/1000),
      ...(process.env.INGEST_ONLY ? {} : {processes:processes()}),channels:channels.map(s=>({state:s.state,audioMs:s.metrics.audio_ms,
        inferenceUs:s.metrics.inference_us,late:s.metrics.late_frames,reconnects:s.metrics.reconnects,
        clients:s.clients,session:s.metrics.session,rtf:s.rtf})),
      playback:visual.map(({time,frames,audio})=>({time,frames,audio})),matched,foreign:foreign.slice(0,count),
      finals:finals.slice(0,count).map(s=>s.size)}))
    baseline ??= channels.map(s=>s.metrics.reconnects)
    if(process.env.INGEST_ONLY && previous) {
     for(let i=0;i<count;i++){
      if(channels[i].metrics.audio_ms>previous.channels[i].metrics.audio_ms &&
         visual[i].frames>previous.visual[i].frames && visual[i].audio>previous.visual[i].audio)
       progressAt[i]=Date.now()
      if(Date.now()-progressAt[i]>20000) throw Error('Playback or audio stalled: '+ids[i])
     }
    }
    previous={channels,visual}
    if(channels.some((s,i)=>s.metrics.reconnects>baseline[i]+(count===1 && i===0 && disrupted?1:0)))
      throw Error('Unexpected audio reconnect during controlled run')
    if(!process.env.INGEST_ONLY && count===1 && !disrupted && Date.now()-start>20000 && channels[0].metrics.ffmpeg_pid){
     const s=channels[0]
     assert.ok(s.metrics.ffmpeg_pid)
     const parent=execFileSync('ps',['-p',String(s.metrics.ffmpeg_pid),'-o','ppid='],{encoding:'utf8'}).trim()
     assert.equal(Number(parent),server,'Only interrupt the isolated test server’s FFmpeg')
     process.kill(s.metrics.ffmpeg_pid,'SIGKILL')
     disrupted=true
    }
    await sleep(5000)
   }
  }
  if(!process.env.INGEST_ONLY) assert.ok(finals.slice(0,active).every(s=>s.size>0))
  assert.ok(foreign.every(n=>n===0))
  if(failed) process.exitCode=1
 }finally{await browser.close()}
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
