import {CaptionQueue, type Cue} from './continuity'
import {ageMs,handoffMs,visibleText,waitingForClock,canAnnounce} from './timing'
type Channel = {
  id: string; name: string; category: string; reference: string
  enabled: boolean; playback?: string; availability: string; authorization: string; compatibility: string
}
type Entry = { channel: Channel; live: boolean; state?: string }
const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const input = (id: string) => el<HTMLInputElement>(id)
const video = document.querySelector('video')!
const stage = el('stage')
const caption = document.querySelector('#caption span')!
const log = el('history')
const statusText = el('state')
const persian = new Intl.NumberFormat('fa-IR')
const settings = document.querySelector('dialog')!
const selectedCategory = el<HTMLSelectElement>('category')
const storage = {
  read(key: string) { try { return localStorage.getItem('resa.'+key) } catch { return null } },
  write(key: string, value: string) { try { localStorage.setItem('resa.'+key, value) } catch { /* private browsing */ } }
}
let captions = storage.read('cc') !== 'false'
log.hidden = storage.read('history') === 'false'
function buttons() {
  el('cc').setAttribute('aria-pressed',String(captions))
  el('toggle').setAttribute('aria-expanded',String(!log.hidden))
  el('toggle').textContent = log.hidden ? 'نمایش متن' : 'پنهان کردن'
}
buttons()
el('cc').onclick = () => { captions = !captions; storage.write('cc',String(captions)); buttons(); render() }
el('toggle').onclick = () => { log.hidden = !log.hidden; storage.write('history',String(!log.hidden)); buttons() }
el('options').onclick = () => settings.showModal()
function apply() {
  const high = input('contrast').checked
  const css = document.documentElement.style
  const font = el<HTMLSelectElement>('font').value
  css.setProperty('--caption-font', font === 'tahoma' ? 'Tahoma, sans-serif' :
    font === 'system' ? 'system-ui, sans-serif' : 'Vazirmatn, Tahoma, sans-serif')
  css.setProperty('--size',input('size').value+'px')
  css.setProperty('--fg',high ? '#fff' : input('color').value)
  css.setProperty('--bg',high ? '#000' : 'rgba(0,0,0,'+Number(input('opacity').value)/100+')')
  el('caption').dataset.pos = input('position').value
  for (const [k,u] of [['size',' پیکسل'],['opacity','٪'],['delay',' ثانیه']]) {
    el(k+'Val').textContent = persian.format(Number(input(k).value))+u
  }
}
for (const node of settings.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input,select')) {
  const stored = storage.read(node.id)
  if (stored !== null) {
    if (node instanceof HTMLInputElement && node.type === 'checkbox') node.checked = stored === 'true'
    else node.value = stored
  }
  node.oninput = () => {
    storage.write(node.id,node instanceof HTMLInputElement && node.type==='checkbox' ? String(node.checked) : node.value)
    apply()
    render()
  }
}
apply()
for (let i=0; i<36; i++) {
  const path = document.createElementNS('http://www.w3.org/2000/svg','path')
  path.setAttribute('d', 'M-10 '+(220+i*4)+' C190 '+(520-i*8)+' 310 '+(130+i*9)+' 500 '+(300+i*2)+' S740 '+(430-i*8)+' 920 '+(140+i*6))
  el('waves').append(path)
}
let entries: Entry[] = []
let current: Channel | undefined
let generation = 0
let socket: WebSocket | undefined
let hls: import('hls.js').default | undefined
let offset: number | undefined
let bufferSeconds = 0
let shortPlaylist = false
let cues: Cue[] = []
let queue = new CaptionQueue()
let connected = false
const normalize = (s:string) => s.replaceAll('ي','ی').replaceAll('ك','ک').replace(/[‌\s]/g,'')
const healthLabels: Record<string,string> = {
  connecting:'در حال اتصال', reconnecting:'در حال اتصال دوباره',
  degraded:'اختلال در پخش', offline:'خارج از دسترس رسا',
  unsupported:'پخش ناسازگار', capacity:'در انتظار ظرفیت'
}
function label({channel:c,live,state}:Entry) {
  if (state==='capacity') return healthLabels.capacity
  if (c.playback?.startsWith('/demo/')) {
    return 'بازپخش آزمایشی · '+(live ? 'آماده' : healthLabels[state ?? ''] ?? 'در حال آماده‌سازی')
  }
  if (c.playback==='/mana/index.m3u8') return 'بازپخش محلی'
  if (c.enabled) return live ? 'پخش زنده' : healthLabels[state ?? ''] ?? 'در انتظار اتصال'
  if (c.authorization==='requires_authorization') return 'در انتظار مجوز'
  if (c.compatibility==='unsupported') return 'پخش ناسازگار'
  return c.availability==='unavailable' ? 'در دسترس نیست' : 'پخش تأیید نشده'
}
function directory() {
  const list = el('channels')
  list.replaceChildren()
  const matches = entries.filter(({channel:c}) =>
    (!selectedCategory.value || selectedCategory.value===c.category) &&
    normalize(c.name+' '+c.id).includes(normalize(input('search').value.toLowerCase())))
  el('count').textContent = persian.format(matches.length)+' شبکه'
  if (!matches.length) list.textContent = 'شبکه‌ای پیدا نشد.'
  for (const e of matches) {
    const c = e.channel
    const btn = document.createElement('button')
    btn.dataset.channel = c.id
    btn.className = 'station'+(e.live?' live':'')
    if (current?.id===c.id) btn.setAttribute('aria-current','true')
    const mark = document.createElement('b')
    mark.setAttribute('aria-hidden','true')
    mark.textContent = c.name.replace(/^شبکه /,'').slice(0,2)
    const name = document.createElement('span')
    name.textContent = c.name
    const note = document.createElement('small')
    note.textContent = label(e)
    name.append(note)
    btn.append(mark,name,document.createElement('i'))
    btn.onclick = () => { void select(c); el('player').focus() }
    list.append(btn)
  }
}
input('search').oninput = directory
selectedCategory.onchange = directory
function message(title:string, detail:string, retry=false) {
  el('idle').hidden=false
  el('headline').textContent=title
  el('reason').textContent=detail
  el('retry').hidden=!retry
  caption.textContent=''
}
function state() {
  const channelState=entries.find(e=>e.channel.id===current?.id)?.state
  statusText.textContent = !connected ? 'در حال اتصال به زیرنویس…' :
    channelState && ['reconnecting','degraded'].includes(channelState) ? healthLabels[channelState] :
    waitingForClock(bufferSeconds,offset) ? 'در انتظار زمان‌بندی تصویر برای پخش با تأخیر…' :
    shortPlaylist ? 'زمان پخش در دسترس برای تأخیر انتخابی کافی نیست' :
    offset===undefined ? 'زیرنویس متصل · زمان‌بندی تقریبی' : 'زیرنویس متصل · زمان‌بندی پخش'
}
const announced = new WeakSet<Cue>()
function render() {
  const delay = Number(input('delay').value)*1000
  const position = video.currentTime*1000
  const now = performance.now()
  const ready = el('idle').hidden && video.readyState >= 2 && !waitingForClock(bufferSeconds,offset)
  const text = captions && ready
    ? visibleText(cues,position,offset,now,delay,input('finalOnly').checked) : ''
  if (caption.textContent!==text) caption.textContent=text
  // Keep screen reader announcements aligned with the player as well.
  if (!current || !ready) return
  for (const [i,cue] of cues.entries()) {
    if (!canAnnounce(cue,offset) || announced.has(cue)) continue
    if (ageMs(cue,position,offset,now,delay)<(offset===undefined ? 0 : handoffMs(cues,i))) break
    const follow=log.scrollHeight-log.scrollTop-log.clientHeight<45
    const line=document.createElement('p')
    line.textContent=cue.text
    log.append(line)
    if (log.childElementCount>32) log.firstElementChild?.remove()
    if (follow) log.scrollTop=log.scrollHeight
    announced.add(cue)
  }
}
video.ontimeupdate=render
function receive(c:Cue) {
  if (c.version!==1 || c.channel_id!==current?.id) return
  c.arrival=performance.now()
  const result=queue.accept(c,bufferSeconds>0)
  if (result==='ignore') return
  if (result==='reset') log.replaceChildren()
  cues=queue.items
  render()
}
function connect(id:string, gen:number, attempt=0) {
  if (gen!==generation) return
  const url=new URL('/api/v1/channels/'+id+'/live',location.href)
  url.protocol=location.protocol==='https:'?'wss:':'ws:'
  const ws=socket=new WebSocket(url)
  const start=performance.now()
  ws.onopen=()=>{ if (gen===generation) { connected=true; state() } }
  ws.onmessage=e=>{ if(gen===generation) receive(JSON.parse(e.data)) }
  ws.onclose=()=>{
    if(gen!==generation) return
    connected=false
    state()
    const tries=performance.now()-start>30000 ? 0 : Math.min(5,attempt+1)
    setTimeout(()=>connect(id,gen,tries),1000*2**tries+Math.random()*500)
  }
}
async function select(c:Channel) {
  const gen=++generation
  current=c
  socket?.close()
  hls?.destroy()
  hls=undefined
  connected=false
  offset=undefined
  bufferSeconds=0
  shortPlaylist=false
  video.onloadedmetadata=null
  video.onerror=null
  video.pause()
  video.removeAttribute('src')
  video.load()
  video.hidden=true
  el<HTMLButtonElement>('expand').disabled=true
  log.replaceChildren()
  cues=[]
  queue=new CaptionQueue()
  directory()
  el('name').textContent=c.name
  video.setAttribute('aria-label',c.name)
  const ref=el<HTMLAnchorElement>('source')
  ref.href=c.reference
  ref.hidden=false
  if (entries.find(e=>e.channel.id===c.id)?.state==='capacity') {
    message('ظرفیت پردازش تکمیل است','این شبکه در فهرست پخش فعال سرور قرار نگرفته است.')
    statusText.textContent=healthLabels.capacity
    return
  }
  if (!c.enabled || !c.playback) {
    message('پخش این شبکه فعال نیست','برای پخش در رسا، منبع رسمی و مجوز استفاده باید تأیید شوند.')
    statusText.textContent='زیرنویس در دسترس نیست'
    return
  }
  message('در حال اتصال به شبکه…','')
  state()
  const fail=()=>{
    if(gen!==generation) return
    message('پخش متوقف شد','اتصال به منبع رسمی برقرار نشد.',true)
    video.pause()
    hls?.stopLoad()
  }
  video.onerror=fail
  video.onloadedmetadata=()=>{
    if(gen!==generation) return
    el('idle').hidden=true
    el<HTMLButtonElement>('expand').disabled=!document.fullscreenEnabled
    void video.play().catch(()=>{ /* Native controls remain usable when autoplay is denied. */ })
  }
  video.hidden=false
  connect(c.id,gen)
  const native=video.canPlayType('application/vnd.apple.mpegurl')
  if (native && !window.MediaSource) { video.src=c.playback; return }
  try {
    const {default:Hls}=await import('hls.js')
    if(gen!==generation) return
    if(!Hls.isSupported()) {
      if (native) video.src=c.playback
      else fail()
      return
    }
    // This controls the player's live edge, not the model's acoustic context.
    const buffer = Number(new URLSearchParams(location.search).get('buffer') ?? '30')
    bufferSeconds = [30, 60, 120].includes(buffer) ? buffer : 0
    const timing = bufferSeconds ? {liveSyncDuration:bufferSeconds} : {}
    const player=hls=new Hls({backBufferLength:20,maxBufferLength:15,...timing})
    if (bufferSeconds) {
      state()
      player.on(Hls.Events.LEVEL_UPDATED,(_, {details})=>{
        const short=details.live && details.totalduration < bufferSeconds
        if(short!==shortPlaylist) { shortPlaylist=short; state() }
      })
    }
    let cc:number|undefined
    const offsets=new Map<number,number>()
    player.on(Hls.Events.INIT_PTS_FOUND,(_,d)=>{
      if(d.timescale>0 && d.id==='main') {
        offsets.set(d.frag.cc,1000*d.initPTS/d.timescale)
        if(cc===d.frag.cc) { offset=offsets.get(cc); state(); render() }
      }
    })
    player.on(Hls.Events.FRAG_CHANGED,(_,d)=>{
      cc=d.frag.cc
      offset=offsets.get(cc)
      for (const k of offsets.keys()) if (k<cc-1) offsets.delete(k)
      state()
      render()
    })
    player.on(Hls.Events.ERROR,(_,data)=>{if(data.fatal) fail()})
    player.attachMedia(video)
    player.loadSource(c.playback)
  } catch { if(gen===generation && native) { bufferSeconds=0; shortPlaylist=false; state(); video.src=c.playback } else fail() }
}
el('retry').onclick=()=>{if(current) void select(current)}
el('expand').onclick=()=>void stage.requestFullscreen().catch(()=>{statusText.textContent='تمام‌صفحه در دسترس نیست'})
el('exit').onclick=()=>void document.exitFullscreen()
document.onfullscreenchange=()=>{el('exit').hidden=document.fullscreenElement!==stage}
async function load() {
  el('reload').hidden=true
  try {
    const res=await fetch('/api/v1/channels',{cache:'no-store'})
    if(!res.ok) throw Error()
    entries=await res.json()
    selectedCategory.length=1
    for (const category of new Set(entries.map(e=>e.channel.category))) selectedCategory.add(new Option(category,category))
    const first=entries.find(e=>e.live)??entries.find(e=>e.channel.enabled && e.state!=='capacity')
    if (first) await select(first.channel)
    else {
      directory()
      message('پیام، روشن برای همه','هنوز پخش هیچ شبکه‌ای تأیید نشده است.')
      statusText.textContent='پخش زنده در دسترس نیست'
    }
  } catch {
    el('channels').textContent='فهرست شبکه‌ها دریافت نشد.'
    el('reload').hidden=false
  }
}
el('reload').onclick=()=>void load()
async function refreshHealth() {
  try {
    const res=await fetch('/api/v1/channels',{cache:'no-store',signal:AbortSignal.timeout(4000)})
    if (!res.ok) return
    const next:Entry[]=await res.json()
    const byId=new Map(next.map(e=>[e.channel.id,e]))
    entries=entries.map(e=>byId.get(e.channel.id)??e)
    for (const btn of el('channels').querySelectorAll<HTMLButtonElement>('.station')) {
      const entry=byId.get(btn.dataset.channel??'')
      if (!entry) continue
      btn.classList.toggle('live',entry.live)
      const note=btn.querySelector('small')!
      const text=label(entry)
      if (note.textContent!==text) note.textContent=text
    }
    if (current?.enabled && byId.get(current.id)?.state!=='capacity') state()
  } catch { /* Leave the last known directory state visible. */ }
}

// A local replay document embeds only recorded media and the measured final cues.
// It never opens a channel, starts a socket or calls a remote service.
function replay(data: HTMLElement) {
  const recording: {media:string, lines:{start:number,end:number,text:string}[]} =
    JSON.parse(data.textContent ?? '{}')
  el('name').textContent='بازپخش آزمایشی گفتار فارسی'
  el('channels').textContent='صدای ضبط‌شده از مجموعهٔ مانا، همراه با زیرنویس نهایی رسا'
  input('search').hidden=true
  selectedCategory.hidden=true
  statusText.textContent='بازپخش محلی · زمان‌بندی بر اساس صوت'
  video.setAttribute('aria-label','بازپخش گفتار فارسی')
  video.src=recording.media
  video.hidden=false
  el('idle').hidden=true
  el<HTMLButtonElement>('expand').disabled=!document.fullscreenEnabled
  offset=0
  let shown=-1
  function sync() {
    const position=video.currentTime*1000
    const index=recording.lines.filter(line=>line.start<=position).length
    if (shown!==index) {
      const rows=recording.lines.slice(Math.max(0,index-32),index)
      if(index===shown+1 && rows.length) {
        const p=document.createElement('p')
        p.textContent=rows[rows.length-1].text
        log.append(p)
        if(log.childElementCount>32) log.firstElementChild?.remove()
      } else {
        log.replaceChildren(...rows.map(line=>{
          const p=document.createElement('p')
          p.textContent=line.text
          return p
        }))
      }
      shown=index
    }
    render()
  }
  cues=recording.lines.map((line,i)=>({
    version:1,channel_id:'recording',sequence:i,segment_id:i,event_id:String(i),
    epoch:1,start_ms:line.start,end_ms:line.end,text:line.text,is_final:true,arrival:0
  }))
  video.ontimeupdate=sync
  video.onseeked=sync
  video.onended=()=>{caption.textContent=''}
}
const recording=document.getElementById('resa-recording')
if (recording && location.protocol==='file:') replay(recording)
else { void load(); window.setInterval(()=>void refreshHealth(),5000) }
