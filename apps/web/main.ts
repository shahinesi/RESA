type Channel = {
  id: string; name: string; category: string; reference: string
  enabled: boolean; playback?: string; availability: string; authorization: string; compatibility: string
}
type Entry = { channel: Channel; live: boolean }
type Cue = {
  event_id: string; version: number; channel_id: string; segment_id: number; epoch: number
  is_final: boolean; text: string; start_ms: number; end_ms: number; sequence: number
  replay?: boolean; arrival: number
}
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
let cues: Cue[] = []
let epoch = ''
let connected = false
let lastSeq = 0
const normalize = (s:string) => s.replaceAll('ي','ی').replaceAll('ك','ک').replace(/[‌\s]/g,'')
function label({channel:c,live}:Entry) {
  if (c.enabled) return live ? 'پخش زنده' : 'در انتظار اتصال'
  if (c.authorization==='requires_authorization') return 'در انتظار مجوز'
  if (c.compatibility==='unsupported') return 'پخش ناسازگار'
  return c.availability==='unavailable' ? 'در دسترس نیست' : 'پخش تأیید نشده'
}
function directory() {
  const list = el('channels')
  list.replaceChildren()
  const matches = entries.filter(({channel:c}) =>
    (!selectedCategory.value || selectedCategory.value===c.category) &&
    normalize(c.name).includes(normalize(input('search').value)))
  el('count').textContent = persian.format(matches.length)+' شبکه'
  if (!matches.length) list.textContent = 'شبکه‌ای پیدا نشد.'
  for (const e of matches) {
    const c = e.channel
    const btn = document.createElement('button')
    btn.className = 'station'+(e.live?' live':'')
    btn.setAttribute('aria-current',String(current?.id===c.id))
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
  statusText.textContent = !connected ? 'در حال اتصال به زیرنویس…' :
    offset===undefined ? 'زیرنویس متصل · زمان‌بندی تقریبی' : 'زیرنویس متصل · زمان‌بندی پخش'
}
function render() {
  const delay=Number(input('delay').value)*1000
  let text=''
  if (captions && el('idle').hidden && video.readyState>=2) {
    const now=performance.now()
    const pts=video.currentTime*1000+(offset??0)-delay
    const wrap=2**33/90
    for (let i=cues.length-1;i>=0;i--) {
      const c=cues[i]
      const delta=pts-c.start_ms
      const age=offset===undefined ? now-c.arrival-Math.max(0,delay) : delta-Math.round(delta/wrap)*wrap
      const duration=offset===undefined ? 4400 : Math.max(1800,c.end_ms-c.start_ms+1200)
      if (age>=0 && age<duration && !(offset===undefined && c.replay)) {
        const words=c.text.split(' ')
        text=words.slice(-14).join(' ')
        break
      }
    }
  }
  if (caption.textContent!==text) caption.textContent=text
}
video.ontimeupdate=render
function receive(c:Cue) {
  if (c.version!==1 || c.channel_id!==current?.id) return
  const key=c.event_id.slice(0,c.event_id.lastIndexOf('-'))+'/'+c.epoch
  if (key!==epoch) { epoch=key; cues=[]; log.replaceChildren(); lastSeq=0 }
  if (c.sequence<=lastSeq) return
  lastSeq=c.sequence
  c.arrival=performance.now()
  cues=cues.filter(old=>old.segment_id!==c.segment_id)
  if (c.text) cues.push(c)
  if (cues.length>33) cues.shift()
  if (c.is_final) {
    const follow=log.scrollHeight-log.scrollTop-log.clientHeight<45
    const line=document.createElement('p')
    line.textContent=c.text
    log.append(line)
    if (log.childElementCount>32) log.firstElementChild?.remove()
    if (follow) log.scrollTop=log.scrollHeight
  }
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
  video.onloadedmetadata=null
  video.onerror=null
  video.pause()
  video.removeAttribute('src')
  video.load()
  video.hidden=true
  el<HTMLButtonElement>('expand').disabled=true
  log.replaceChildren()
  cues=[]
  epoch=''
  directory()
  el('name').textContent=c.name
  const ref=el<HTMLAnchorElement>('source')
  ref.href=c.reference
  ref.hidden=false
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
    const player=hls=new Hls({backBufferLength:20,maxBufferLength:15})
    let cc:number|undefined
    const offsets=new Map<number,number>()
    player.on(Hls.Events.INIT_PTS_FOUND,(_,d)=>{
      if(d.timescale>0 && d.id==='main') {
        offsets.set(d.frag.cc,1000*d.initPTS/d.timescale)
        if(cc===d.frag.cc) { offset=offsets.get(cc); state() }
      }
    })
    player.on(Hls.Events.FRAG_CHANGED,(_,d)=>{
      cc=d.frag.cc
      offset=offsets.get(cc)
      for (const k of offsets.keys()) if (k<cc-1) offsets.delete(k)
      state()
    })
    player.on(Hls.Events.ERROR,(_,data)=>{if(data.fatal) fail()})
    player.attachMedia(video)
    player.loadSource(c.playback)
  } catch { if(gen===generation && native) video.src=c.playback; else fail() }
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
    for (const category of new Set(entries.map(e=>e.channel.category))) selectedCategory.add(new Option(category,category))
    const first=entries.find(e=>e.live)??entries.find(e=>e.channel.enabled)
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
void load()
