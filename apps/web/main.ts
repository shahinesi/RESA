import {icon,artwork} from './visuals'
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
for(const node of document.querySelectorAll<HTMLElement>('[data-icon]')){
  node.insertAdjacentHTML('afterbegin',icon(node.dataset.icon as Parameters<typeof icon>[0]))
  if(node.ariaLabel) node.title=node.ariaLabel
}
const storage = {
  read(key: string) { try { return localStorage.getItem('resa.'+key) } catch { return null } },
  write(key: string, value: string) { try { localStorage.setItem('resa.'+key, value) } catch { /* private browsing */ } }
}
let captions = storage.read('cc') !== 'false'
log.hidden = storage.read('history') === 'false'
function buttons() {
  el('cc').setAttribute('aria-pressed',String(captions))
  el('toggle').setAttribute('aria-expanded',String(!log.hidden))
}
buttons()
el('cc').onclick = () => { captions = !captions; storage.write('cc',String(captions)); buttons(); render() }
el('toggle').onclick = () => { log.hidden = !log.hidden; storage.write('history',String(!log.hidden)); buttons() }
el('options').onclick=el('prefs').onclick = () => settings.showModal()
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
let category=''
const playable=(e:Entry)=>e.channel.enabled && !!e.channel.playback && e.state!=='capacity'
const recordingSource=(c:Channel)=>c.playback?.startsWith('/demo/') || c.playback==='/mana/index.m3u8'
const ranked=(e:Entry)=>e.live && playable(e) ? (recordingSource(e.channel)?1:0) : playable(e)?2:3
function feature(){
  const link=el<HTMLAnchorElement>('feature')
  const recent=entries.find(e=>e.channel.id===storage.read('recent') && e.live && playable(e))
  const top=recent??entries.find(e=>e.live && playable(e))
  link.hidden=!top
  const note=el('featuredNote')
  if(!top){
    note.textContent='اکنون پخشی در رسا فعال نیست. از فهرست به سایت رسمی شبکه‌ها بروید.'
    return
  }
  link.href='#watch/'+top.channel.id
  link.innerHTML=icon('play')+(recent?'تماشای دوباره':recordingSource(top.channel)?'تماشای نمونه':'تماشای زنده')
  note.textContent=(recent?'آخرین تماشا · ':'')+top.channel.name
}
function filters(){
  const group=el('category')
  group.replaceChildren()
  for(const name of new Set(['',...entries.map(e=>e.channel.category)])){
    const btn=document.createElement('button')
    btn.textContent=name||'همه'
    btn.setAttribute('aria-pressed',String(category===name))
    btn.onclick=()=>{
      category=name
      for(const b of group.children) b.setAttribute('aria-pressed',String(b===btn))
      directory()
    }
    group.append(btn)
  }
}
function directory(){
  const list=el('channels')
  const focused=document.activeElement instanceof HTMLElement ? document.activeElement.dataset.channel : null
  list.replaceChildren()
  const matches=entries.filter(({channel:c})=>
    (!category||category===c.category) &&
    normalize(c.name+' '+c.id).includes(normalize(input('search').value.toLowerCase())))
  el('count').textContent=persian.format(matches.length)+' شبکه'
  if(!matches.length) list.textContent='شبکه‌ای پیدا نشد. نام یا دسته را تغییر دهید.'
  for(const e of matches){
    const c=e.channel
    const a=document.createElement('a')
    a.dataset.channel=c.id
    a.className='station'+(e.live && playable(e)?' ready':'')
    if(current?.id===c.id) a.setAttribute('aria-current','true')
    if(playable(e)) a.href='#watch/'+c.id
    else {
      a.href=c.reference
      a.target='_blank'
      a.rel='noopener noreferrer'
    }
    const art=artwork(c.id)
    const title=document.createElement('strong')
    title.textContent=c.name
    const badge=document.createElement('small')
    badge.textContent=label(e)
    const action=document.createElement('span')
    action.className='action'
    action.innerHTML=playable(e)?icon('play')+'تماشا':icon('external')+'سایت رسمی'
    const tag=document.createElement('span')
    tag.textContent=c.category
    a.append(art,badge,title,tag,action)
    list.append(a)
    if(c.id===focused) a.focus({preventScroll:true})
  }
}
input('search').oninput=directory
el('find').onclick=()=>{
  location.hash='directory'
  input('search').focus()
}
function message(title:string, detail:string, retry=false) {
  el('idle').hidden=false
  el('headline').textContent=title
  el('reason').textContent=detail
  el('retry').hidden=!retry
  caption.textContent=''
}
function state() {
  const active=entries.find(e=>e.channel.id===current?.id)
  const channelState=active?.state
  if(active) el('kind').textContent=recordingSource(active.channel)?'بازپخش':label(active)
  statusText.textContent = !connected ? 'در حال اتصال به زیرنویس…' :
    channelState && ['reconnecting','degraded','offline'].includes(channelState) ? healthLabels[channelState] :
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
async function select(c:Channel, attempt=0) {
  const gen=++generation
  current=c
  stage.classList.remove('waiting')
  el('kind').textContent=recordingSource(c)?'بازپخش':label(entries.find(e=>e.channel.id===c.id)!)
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
  el('credit').hidden=c.playback!=='/demo/film/index.m3u8'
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
  let failed=false
  const fail=()=>{
    if(gen!==generation||failed) return
    failed=true
    const retry=attempt<3
    message('پخش متوقف شد',retry?'در حال اتصال دوباره…':'اتصال به منبع برقرار نشد.',true)
    if(retry) window.setTimeout(()=>{
      if(gen===generation) void select(c,attempt+1)
    },2000*2**attempt+Math.random()*500)
    video.pause()
    hls?.stopLoad()
  }
  video.onerror=fail
  video.onloadedmetadata=()=>{
    if(gen!==generation||failed) return
    el('idle').hidden=true
    el<HTMLButtonElement>('expand').disabled=!document.fullscreenEnabled
    void video.play().catch(()=>{ if(gen===generation) statusText.textContent='برای شروع، پخش را بزنید' })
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
function full(){
  if(document.fullscreenElement) void document.exitFullscreen()
  else void stage.requestFullscreen().catch(()=>{statusText.textContent='تمام‌صفحه در دسترس نیست'})
}
el('expand').onclick=el('exit').onclick=full
document.onfullscreenchange=()=>{
  el('exit').hidden=document.fullscreenElement!==stage
  el('expand').hidden=!el('exit').hidden
}
function paintButton(id:string, glyph:Parameters<typeof icon>[0], name:string){
  const button=el(id)
  button.innerHTML=icon(glyph)
  button.title=name
  button.setAttribute('aria-label',name)
}
function theme(light:boolean){
  document.documentElement.classList.toggle('light',light)
  paintButton('theme',light?'moon':'sun',light?'حالت تاریک':'حالت روشن')
}
theme(storage.read('theme')==='light')
el('theme').onclick=()=>{
  const light=!document.documentElement.classList.contains('light')
  storage.write('theme',light?'light':'dark')
  theme(light)
}
video.onplaying=()=>{
  if(current) storage.write('recent',current.id)
  stage.classList.remove('waiting')
  paintButton('play','pause','مکث')
}
video.onwaiting=()=>stage.classList.add('waiting')
video.onpause=()=>{
  paintButton('play','play','پخش')
  stage.classList.remove('waiting')
}
el('play').onclick=video.onclick=()=>{
  if(video.paused) void video.play().catch(()=>{statusText.textContent='پخش ممکن نشد. دوباره تلاش کنید.'})
  else video.pause()
}
el('sound').onclick=()=>{video.muted=!video.muted}
input('volume').oninput=()=>{video.volume=Number(input('volume').value);video.muted=false}
video.onvolumechange=()=>{
  const silent=video.muted||!video.volume
  paintButton('sound',silent?'muted':'sound',silent?'وصل صدا':'قطع صدا')
  input('volume').value=String(video.muted?0:video.volume)
}
document.addEventListener('keydown',e=>{
  if(el('player').hidden||settings.open||e.altKey||e.ctrlKey||e.metaKey||e.repeat||
     (e.target as Element).closest('input,select,textarea,[contenteditable]')) return
  if(e.code==='Space'&&(e.target as Element).closest('a,button,summary')) return
  const id:Record<string,string>={Space:'play',KeyK:'play',KeyM:'sound',KeyC:'cc',KeyF:'expand'}
  if(id[e.code]){e.preventDefault(); el(id[e.code]).click()}
})
function navigate(){
  const next=entries.find(e=>location.hash==='#watch/'+e.channel.id && playable(e))
  el('player').hidden=!next
  el('home').hidden=!!next
  if(next){
    if(current?.id!==next.channel.id) void select(next.channel)
    window.scrollTo(0,0)
    el('player').focus({preventScroll:true})
  }else{
    if(current){
      generation++
      current=undefined
      socket?.close()
      hls?.destroy()
      hls=undefined
      video.onerror=video.onloadedmetadata=null
      video.pause()
      video.removeAttribute('src')
      video.load()
      cues=[]
      log.replaceChildren()
      caption.textContent=''
      directory()
    }
    feature()
    const anchor=location.hash.slice(1)
    if(['directory','about'].includes(anchor)) el(anchor).scrollIntoView()
    else window.scrollTo(0,0)
  }
}
async function load(){
  el('reload').hidden=true
  try{
    const res=await fetch('/api/v1/channels',{cache:'no-store',signal:AbortSignal.timeout(8000)})
    if(!res.ok) throw Error()
    entries=await res.json()
    entries.sort((a,b)=>ranked(a)-ranked(b)||a.channel.id.localeCompare(b.channel.id,'en',{numeric:true}))
    filters()
    directory()
    navigate()
  }catch{
    el('channels').textContent='فهرست شبکه‌ها دریافت نشد.'
    el('reload').hidden=false
  }
}
el('reload').onclick=()=>void load()
async function refreshHealth(){
  if(!el('reload').hidden) return
  let next:Entry[]
  try{
    const res=await fetch('/api/v1/channels',{cache:'no-store',signal:AbortSignal.timeout(4000)})
    if(!res.ok) throw Error()
    next=await res.json()
  }catch{
    next=entries.map(e=>({...e,live:false,state:e.channel.enabled?'offline':e.state}))
  }
  const byId=new Map(next.map(e=>[e.channel.id,e]))
  if(entries.every(e=>{
    const n=byId.get(e.channel.id)
    return n && n.live===e.live && n.state===e.state && n.channel.playback===e.channel.playback
  }) && entries.length===next.length) return
  const categories=new Set(entries.map(e=>e.channel.category))
  const updated=new Set(next.map(e=>e.channel.category))
  entries=next.sort((a,b)=>ranked(a)-ranked(b))
  if(categories.size!==updated.size || [...updated].some(k=>!categories.has(k))){
    if(!updated.has(category)) category=''
    filters()
  }
  directory()
  feature()
  if(current){
    const n=byId.get(current.id)
    if(!n||!playable(n)) location.hash='directory'
    else if(n.channel.playback!==current.playback) void select(n.channel)
    else state()
  }
}

// A local replay document embeds only recorded media and the measured final cues.
// It never opens a channel, starts a socket or calls a remote service.
function replay(data: HTMLElement) {
  const recording: {media:string, lines:{start:number,end:number,text:string}[]} =
    JSON.parse(data.textContent ?? '{}')
  el('name').textContent='بازپخش آزمایشی گفتار فارسی'
  el('channels').textContent='صدای ضبط‌شده از مجموعهٔ مانا، همراه با زیرنویس نهایی رسا'
  input('search').hidden=true
  el('directory').hidden=el('home').hidden=true
  el('player').hidden=false
  video.controls=true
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
else { window.onhashchange=navigate; void load(); window.setInterval(()=>void refreshHealth(),5000) }
