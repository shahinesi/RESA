import {icon} from './visuals'
import {featured} from './discover'
import {remote} from './remote'
import {setupGuide} from './guide'
import {captionLanguage,genres,playable,selectable,healthLabels,label,localLive,match,rank,recordingSource,saved,type Channel,type Entry} from './catalog'
import {officialLink,station,stationMark} from './station'
import {CaptionQueue, type Cue} from './continuity'
import {ageMs,handoffMs,visibleText,waitingForClock,canAnnounce} from './timing'
const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const input = (id: string) => el<HTMLInputElement>(id)
const video = document.querySelector('video')!
const stage = el('stage')
const caption = document.querySelector('#caption span')!
const log = el('history')
const transcript = el('transcript')
const statusText = el('state')
const persian = new Intl.NumberFormat('fa-IR')
const settings = el<HTMLDialogElement>('settingsDialog')
for(const node of document.querySelectorAll<HTMLElement>('[data-icon]')){
  node.insertAdjacentHTML('afterbegin',icon(node.dataset.icon as Parameters<typeof icon>[0]))
  if(node.ariaLabel) node.title=node.ariaLabel
}
const storage = {
  read(key: string) { try { return localStorage.getItem('resa.'+key) } catch { return null } },
  write(key: string, value: string) { try { localStorage.setItem('resa.'+key, value) } catch { /* private browsing */ } }
}
let modelUnavailable = false
let captions = storage.read('cc') !== 'false'
// Keep the live region available to assistive technology while the visual history is closed.
function showTranscript(show: boolean) {
  transcript.classList.toggle('sr-only', !show)
  log.tabIndex = show ? 0 : -1
  el('toggle').setAttribute('aria-expanded', String(show))
}
showTranscript(storage.read('history') === 'true')
function buttons() {
  el('cc').setAttribute('aria-pressed',String(captions))
}
buttons()
el('cc').onclick = () => { captions = !captions; storage.write('cc',String(captions)); buttons(); render(); state() }
el('toggle').onclick = () => {
  const show = transcript.classList.contains('sr-only')
  showTranscript(show)
  storage.write('history',String(show))
}
el('mobileOptions').onclick=el('options').onclick=el('prefs').onclick = () => {
  if(document.fullscreenElement === stage || stage.classList.contains('theater')) stage.append(settings)
  settings.showModal()
}
document.querySelector<HTMLAnchorElement>('.skip')!.onclick = event => {
  event.preventDefault()
  el('content').focus()
}
function apply() {
  const high = input('contrast').checked
  const css = document.documentElement.style
  const font = el<HTMLSelectElement>('font').value
  css.setProperty('--caption-font', font === 'tahoma' ? 'Tahoma, sans-serif' :
    font === 'system' ? 'system-ui, sans-serif' : 'Vazirmatn, Tahoma, sans-serif')
  css.setProperty('--size',input('size').value+'px')
  css.setProperty('--fg',high ? '#fff' : input('color').value)
  css.setProperty('--bg',high ? '#000' : input('background').value+Math.round(Number(input('opacity').value)*2.55).toString(16).padStart(2,'0'))
  el('caption').dataset.pos = input('position').value
  for (const [k,u] of [['size',' پیکسل'],['opacity','٪'],['delay',' ثانیه']]) {
    const value=persian.format(Number(input(k).value))+u
    el(k+'Val').textContent=value
    input(k).setAttribute('aria-valuetext',value)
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
let category=''
let favoritesOnly=false
const favorites=new Set(saved(storage.read('favorites')))
let recents=saved(storage.read('recents'))
let toastTimer=0
function notify(text:string){
  el('toast').textContent=text
  clearTimeout(toastTimer)
  toastTimer=window.setTimeout(()=>el('toast').textContent='',2400)
}
function filters(){
  const group=el('category')
  const categories=new Set(entries.map(e=>e.channel.category))
  const names=[...new Set(['',...genres.filter(name=>categories.has(name)),...categories])]
  group.replaceChildren()
  for(const name of names){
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
function card(e:Entry, eager=false) {
  const c=e.channel
  return station(e, favorites.has(c.id), current?.id===c.id, item=>{
    const removing=favorites.has(c.id)
    if(removing) favorites.delete(c.id)
    else favorites.add(c.id)
    storage.write('favorites',JSON.stringify([...favorites]))
    notify(removing?'از علاقه‌مندی‌ها حذف شد':'به علاقه‌مندی‌ها اضافه شد')
    if(favoritesOnly){
      const next=item.nextElementSibling??item.previousElementSibling
      const index=next?.querySelector<HTMLElement>('.fav')?.dataset.favorite
      directory()
      const target=index ? document.querySelector<HTMLElement>('#channels [data-favorite="'+CSS.escape(index)+'"]') : null
      if(target) target.focus()
      else if(!el('empty').hidden) el('reset').focus()
    }else{
      document.querySelectorAll('[data-favorite="'+CSS.escape(c.id)+'"]').forEach(node=>node.setAttribute('aria-pressed',String(!removing)))
    }
  },eager)
}
const homeStations = ['tv1','tv2','tv3','tv4','news','sport','nasim','namayesh','pooya']
function ordered(list:Entry[]){
  return [...list].sort((a,b)=>{
    const priority=(e:Entry)=>{const i=homeStations.indexOf(e.channel.id);return i<0?100+rank(e):i}
    return priority(a)-priority(b)
  })
}
function directory(){
  const focus=document.activeElement as HTMLElement
  const view=document.body.dataset.view
  const recent=recents.flatMap(id=>entries.filter(e=>e.channel.id===id))
  el('sideRecent').hidden=view==='watch'||!recent.length
  el('sideRecents').replaceChildren(...recent.slice(0,4).map(e=>card(e,true)))
  const section=focus.closest('.rail,#channels,#switches,#sideRecents')
  if(view==='watch'){
    const choices=ordered(entries.filter(e=>(selectable(e)||localLive(e.channel))&&match(e,input('switchSearch').value,'')))
    el('switches').replaceChildren(...choices.map((e,i)=>card(e,i<10)))
    el('switchEmpty').hidden=choices.length>0
    el('switch').hidden=!entries.some(e=>selectable(e)||localLive(e.channel))
  }else{
    const showRecent=!favoritesOnly&&!category&&!input('search').value
    const showFeatures=view==='home'&&showRecent
    const features=el('features')
    const featureFocus=focus.closest('#features')!==null ? focus.dataset.channel : undefined
    // Do not reload static artwork or replace the focused link on status polling.
    const cards=featured(entries)
    const featureIds=[...cards.children].map(c=>(c as HTMLElement).dataset.channel).join(',')
    if(features.dataset.ids!==featureIds){
      features.replaceChildren(cards)
      features.dataset.ids=featureIds
      if(featureFocus) features.querySelector<HTMLElement>('[data-channel="'+CSS.escape(featureFocus)+'"]')?.focus({preventScroll:true})
    }
    el('featured').hidden=!showFeatures||!features.childElementCount
    el('catalogHeading').hidden=view!=='home'||!showRecent
    el('recent').hidden=!showRecent||!recent.length
    el('recents').replaceChildren(...recent.map(e=>card(e,true)))
    el('onlyAvailable').hidden=true
    const matches=ordered(entries.filter(e=>(!favoritesOnly||favorites.has(e.channel.id))&&match(e,input('search').value,category)))
    el('count').textContent=entries.length?persian.format(matches.length)+' شبکه':''
    el('channels').replaceChildren(...matches.map((e,i)=>card(e,i<12)))
    el('empty').hidden=matches.length>0||!el('loading').hidden||!el('failure').hidden
    const noFavorites=favoritesOnly&&!favorites.size
    el('emptyTitle').textContent=noFavorites?'شبکه‌های دلخواهت اینجا هستند':'شبکه‌ای پیدا نشد'
    el('empty').querySelector('p')!.textContent=noFavorites?'با نشان قلب، شبکه‌ای را به علاقه‌مندی‌ها اضافه کن.':'نام یا دسته‌بندی دیگری را امتحان کن.'
    el('category').hidden=noFavorites
    el('search').closest('label')!.hidden=noFavorites
  }
  if(section&&!focus.isConnected){
    const attr=focus.dataset.favorite?'favorite':'channel'
    const id=focus.dataset[attr]
    if(id) section.querySelector<HTMLElement>('[data-'+attr+'="'+CSS.escape(id)+'"]')?.focus({preventScroll:true})
  }
}
input('search').oninput=directory
input('available').onchange=directory
input('switchSearch').oninput=directory
let searching=false
el('find').onclick=()=>{
  if(!el('directory').hidden) input('search').focus()
  else {searching=true;location.hash='directory'}
}
el('reset').onclick=()=>{
  if(location.hash!=='#directory') location.hash='directory'
  else navigate()
}
el('switch').setAttribute('aria-controls','watchChannels')
function switchPanel(open:boolean){
  el('watchChannels').hidden=!open
  el('player').classList.toggle('with-channels',open)
  el('switch').setAttribute('aria-expanded',String(open))
}
el('switch').onclick=()=>{
  if(!entries.some(e=>selectable(e)||localLive(e.channel))){location.hash='directory';return}
  switchPanel(el('watchChannels').hidden)
  if(!el('watchChannels').hidden) el('switches').querySelector<HTMLElement>('a[aria-current],a')?.focus()
}
el('closeSwitch').onclick=()=>{switchPanel(false);el('switch').focus()}
function message(title:string, detail:string, retry=false) {
  el('idle').hidden=false
  el('headline').textContent=title
  el('reason').textContent=detail
  el('retry').hidden=!retry
  caption.textContent=''
}
function playbackLabel(entry:Entry) {
  const kind=el('kind')
  kind.textContent=playable(entry)&&recordingSource(entry.channel)?'بازپخش':playable(entry)?'زنده':label(entry)
  kind.hidden=!playable(entry)
  kind.classList.toggle('live-label', playable(entry) && !recordingSource(entry.channel))
}
function state() {
  const active=entries.find(e=>e.channel.id===current?.id)
  if(!active||!selectable(active)) return
  const channelState=active.state
  const language=captionLanguage(active.channel).name
  playbackLabel(active)
  const label = !connected ? 'در حال اتصال به زیرنویس…' :
    channelState && ['reconnecting','degraded','offline'].includes(channelState) ? healthLabels[channelState] :
    stage.classList.contains('waiting') && video.readyState<3 ? 'در حال دریافت تصویر…' :
    waitingForClock(bufferSeconds,offset) ? 'در حال آماده‌سازی پخش…' :
    shortPlaylist ? 'زمان پخش در دسترس برای تأخیر انتخابی کافی نیست' :
    !captions ? 'نمایش زیرنویس خاموش است' :
    modelUnavailable ? 'مدل زیرنویس '+language+' در دسترس نیست' :
    localLive(active.channel) && !log.childElementCount ?
      cues.some(c=>canAnnounce(c,offset)) ? 'متن نهایی آماده است · در انتظار زمان نمایش' :
      'در انتظار متن نهایی از گفتار '+language+'…' :
    'زیرنویس '+language
  if(statusText.textContent!==label) statusText.textContent=label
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
    if (log.childElementCount===1) state()
    if (log.childElementCount>32) log.firstElementChild?.remove()
    if (follow) log.scrollTop=log.scrollHeight
    announced.add(cue)
  }
}
video.ontimeupdate=render
function receive(c:Cue) {
  if (c.version!==1 || !current || c.channel_id!==current.id ||
      (c.language && c.language!==captionLanguage(current).code)) return
  c.arrival=performance.now()
  const result=queue.accept(c,bufferSeconds>0)
  if (result==='ignore') return
  if (result==='reset') log.replaceChildren()
  cues=queue.items
  render()
  if (result==='reset' || (c.is_final && !log.childElementCount)) state()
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
// The socket is the viewer lease. Wait for a verified, current local window
// before attaching HLS. Reusing an earlier session would mix media clocks.
async function localWindow(c:Channel, gen:number):Promise<string|undefined> {
  const target=bufferSeconds
  while (gen===generation) {
    try {
      const res=await fetch('/api/v1/channels/'+c.id+'/status',{cache:'no-store',signal:AbortSignal.timeout(4000)})
      if(!res.ok) throw Error()
      const {state:phase,metrics,playback}=await res.json()
      if(gen!==generation) return
      if(phase==='restricted'||phase==='unavailable'){
        message(healthLabels[phase], phase==='restricted'?'منبع رسمی دسترسی به این پخش را محدود کرده است.':'اتصال به پخش رسمی برقرار نشد.',true)
        socket?.close()
        generation++
        return
      }
      if(playback && phase==='live' && metrics.buffer_seconds>=target) {
        modelUnavailable=Boolean(metrics.caption_error)
        if(modelUnavailable) el('transcript').querySelector('.history-empty')!.textContent=
          'برای دریافت زیرنویس، مدل '+captionLanguage(c).name+' را روی مک نصب و شبکه را دوباره باز کنید.'
        return playback
      }
      if(metrics.session && metrics.buffer_seconds<target)
        message('آماده‌سازی پخش با تأخیر',persian.format(metrics.buffer_seconds)+' از '+persian.format(target)+' ثانیه')
      else message(phase==='queued'||phase==='reconnecting'?healthLabels[phase]:'در حال اتصال به شبکه…','')
    } catch { if(gen===generation) message('اتصال دوباره به رسا…','',true) }
    await new Promise(resolve=>setTimeout(resolve,1000))
  }
}

async function select(c:Channel, attempt=0) {
  const gen=++generation
  current=c
  modelUnavailable=false
  const language=captionLanguage(c)
  for(const node of [el('caption'),log]){
    node.lang=language.code
    node.dir=language.dir
  }
  el('transcript').querySelector('.history-empty')!.textContent='متن نهایی برنامه پس از دریافت اینجا می‌آید.'
  stage.classList.remove('waiting','quiet')
  const entry=entries.find(e=>e.channel.id===c.id)
  const available=!!entry&&selectable(entry)
  if(entry) playbackLabel(entry)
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
  el('watchMark').replaceChildren(stationMark(c,true))
  el('watchMark').hidden=false
  const idleMark=el('idleMark')
  idleMark.hidden=false
  idleMark.replaceChildren(stationMark(c,true))
  stage.classList.toggle('unavailable',!available)
  for(const id of ['controls','toggle','transcript','shortcuts']) el(id).hidden=!available
  statusText.textContent=''
  video.setAttribute('aria-label',c.name)
  const ref=el<HTMLAnchorElement>('source')
  el('credit').hidden=c.playback!=='/demo/film/index.m3u8'
  ref.innerHTML=icon('external')
  ref.title=recordingSource(c)?'منبع ویدئو':'سایت رسمی شبکه'
  const reference=officialLink(c)
  if(reference) ref.href=reference
  else ref.removeAttribute('href')
  ref.hidden=!reference||available
  if (!available || (!c.playback && !localLive(c))) {
    if(stage.classList.contains('theater')) theater(false)
    if(document.fullscreenElement===stage) void document.exitFullscreen()
    const title=entry ? label(entry) : 'پخش این شبکه در دسترس نیست'
    message(title,c.authorization==='requires_authorization'?'مجوز بازنشر عمومی این شبکه هنوز تأیید نشده است.':'')
    return
  }
  message('در حال اتصال به شبکه…','')
  for(const id of ['play','sound','volume','expand']) input(id).disabled=true
  state()
  let failed=false
  const fail=()=>{
    if(gen!==generation||failed) return
    failed=true
    const retry=attempt<3
    if(!retry && localLive(c)){ generation++; socket?.close() }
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
    for(const id of ['play','sound','volume','expand']) input(id).disabled=false
    void video.play().catch(async error=>{
      if(gen!==generation) return
      if(localLive(c) && error.name==='NotAllowedError' && !video.muted){
        video.muted=true
        try {
          await video.play()
          if(gen===generation) notify('برای شنیدن صدا دکمهٔ بلندگو را بزنید.')
          return
        } catch { /* Leave the play control enabled. */ }
      }
      if(gen===generation) statusText.textContent='برای شروع، پخش را بزنید'
    })
  }
  const buffer = Number(new URLSearchParams(location.search).get('buffer') ?? '30')
  bufferSeconds = [30, 60, 120].includes(buffer) ? buffer : 0
  connect(c.id,gen)
  const media=localLive(c)?await localWindow(c,gen):c.playback
  if(!media || gen!==generation) return
  video.hidden=false
  const native=video.canPlayType('application/vnd.apple.mpegurl')
  if (native && !window.MediaSource) { video.src=media; return }
  try {
    const {default:Hls}=await import('hls.js')
    if(gen!==generation) return
    if(!Hls.isSupported()) {
      if (native) video.src=media
      else fail()
      return
    }
    // This controls the player's live edge, not the model's acoustic context.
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
    player.loadSource(media)
  } catch { if(gen===generation && native) { bufferSeconds=0; shortPlaylist=false; state(); video.src=media } else fail() }
}
el('retry').onclick=()=>{if(current) void select(current)}
function fullscreenButtons(active: boolean) {
  wake()
  el('exit').hidden=!active
  el('expand').hidden=active
}
function theater(active: boolean) {
  stage.classList.toggle('theater',active)
  for(const node of document.querySelectorAll<HTMLElement>('.site-header,footer,#player > :not(#stage)')) node.inert=active
  fullscreenButtons(active)
}
async function full(){
  const active=document.fullscreenElement===stage || stage.classList.contains('theater')
  const restoreFocus=document.activeElement===el(active?'exit':'expand')
  if(stage.classList.contains('theater')) theater(false)
  else if(document.fullscreenElement) await document.exitFullscreen()
  else {
    try { await stage.requestFullscreen() }
    catch { theater(true) }
  }
  if(restoreFocus) el(active?'expand':'exit').focus()
}
el('expand').onclick=el('exit').onclick=full
document.onfullscreenchange=()=>fullscreenButtons(document.fullscreenElement===stage)
function paintButton(id:string, glyph:Parameters<typeof icon>[0], name:string){
  const button=el(id)
  button.innerHTML=icon(glyph)
  button.title=name
  button.setAttribute('aria-label',name)
}
video.onplaying=()=>{
  if(current){
    const id=current.id
    recents=[id,...recents.filter(key=>key!==id)].slice(0,6)
    storage.write('recents',JSON.stringify(recents))
  }
  stage.classList.remove('waiting')
  if(current) state()
  paintButton('play','pause','مکث')
}
video.onwaiting=()=>{
  stage.classList.add('waiting')
  if(current) state()
}
video.onpause=()=>{
  paintButton('play','play','پخش')
  stage.classList.remove('waiting')
}
function togglePlayback(){
  if(video.paused) void video.play().catch(()=>{statusText.textContent='پخش ممکن نشد. دوباره تلاش کنید.'})
  else video.pause()
}
el('play').onclick=togglePlayback
video.onclick=()=>{if(document.body.dataset.device==='mobile')wake();else togglePlayback()}
el('sound').onclick=()=>{video.muted=!video.muted}
input('volume').oninput=()=>{video.volume=Number(input('volume').value);video.muted=false}
video.onvolumechange=()=>{
  const silent=video.muted||!video.volume
  paintButton('sound',silent?'muted':'sound',silent?'وصل صدا':'قطع صدا')
  input('volume').value=String(video.muted?0:video.volume)
}
document.addEventListener('keydown',e=>{
  if(el('player').hidden||el('controls').hidden||(settings.open||el<HTMLDialogElement>('helpDialog').open)||e.altKey||e.ctrlKey||e.metaKey||e.repeat||
     (e.target as Element).closest('input,select,textarea,[contenteditable]')) return
  if(e.code==='Space'&&(e.target as Element).closest('a,button,summary')) return
  const id:Record<string,string>={Space:'play',KeyK:'play',KeyM:'sound',KeyC:'cc',KeyF:el('exit').hidden?'expand':'exit'}
  if(id[e.code]){e.preventDefault(); el(id[e.code]).click()}
})
let idleTimer=0
function wake(){
  stage.classList.remove('quiet')
  clearTimeout(idleTimer)
  idleTimer=window.setTimeout(()=>{
    if(!video.paused&&!settings.open&&!stage.querySelector(':focus-visible')) stage.classList.add('quiet')
  },3200)
}
stage.onpointermove=stage.onpointerdown=wake
stage.addEventListener('focusin',wake)
stage.addEventListener('focusout',wake)
video.addEventListener('playing',wake)
video.addEventListener('pause',wake)
settings.onclose=()=>{
  if(settings.parentElement===stage) {
    document.body.append(settings)
    if(!el('prefs').closest('[hidden]')) el('prefs').focus()
  }
  wake()
}
document.addEventListener('keydown',()=>{if(current)wake()})
remote(()=>{
  if(stage.classList.contains('theater')) void full()
  else if(!el('watchChannels').hidden){ switchPanel(false); el('switch').focus() }
  else if(current) location.hash='directory'
  else if(location.hash!=='#home') location.hash='home'
})
function navigate(){
  const hash=location.hash
  const next=entries.find(e=>hash==='#watch/'+e.channel.id)
  const browse=/^#(favorites|directory|watch)(\/|$)/.test(hash)&&!next
  favoritesOnly=hash==='#favorites'
  document.body.dataset.view=next?'watch':browse?'directory':'home'
  el('player').hidden=!next
  el('home').hidden=!!next||browse
  el('directory').hidden=!!next
  switchPanel(false)
  if(!next&&hash.startsWith('#watch/')&&entries.length) notify('پخش این شبکه در دسترس نیست')
  const active=favoritesOnly?'#favorites':next||browse?'#directory':'#home'
  for(const a of document.querySelectorAll<HTMLAnchorElement>('nav a')){
    if(a.hash===active) a.setAttribute('aria-current','page')
    else a.removeAttribute('aria-current')
  }
  if(next){
    input('switchSearch').value=''
    switchPanel(true)
    if(current!==next.channel) void select(next.channel)
    el('name').focus({preventScroll:true})
  }else{
    if(current){
      if(stage.classList.contains('theater')) theater(false)
      if(document.fullscreenElement===stage) void document.exitFullscreen()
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
    }
    input('search').value=''
    input('available').checked=false
    category=hash.startsWith('#directory/')?genres[Number(hash.split('/')[1])]??'':''
    el('stations').textContent=favoritesOnly?'علاقه‌مندی‌ها':browse?'همه شبکه‌ها':'تماشای زنده'
    filters()
    directory()
    if(browse){
      el(searching?'search':'stations').focus({preventScroll:true})
      el('category').querySelector('[aria-pressed=true]')?.scrollIntoView({inline:'nearest',block:'nearest'})
    }
    searching=false
  }
  window.scrollTo(0,0)
}
let retryLoad=0
let showFirstGuide:undefined|(()=>void)
async function load(){
  el('reload').hidden=true
  el('loading').hidden=entries.length>0
  clearTimeout(retryLoad)
  try{
    const res=await fetch('/api/v1/channels',{cache:'no-store',signal:AbortSignal.timeout(8000)})
    if(!res.ok) throw Error()
    entries=await res.json()
    entries.sort((a,b)=>rank(a)-rank(b)||a.channel.id.localeCompare(b.channel.id,'en',{numeric:true}))
    el('failure').hidden=el('offline').hidden=el('loading').hidden=true
    navigate()
    if(showFirstGuide){showFirstGuide();showFirstGuide=undefined}
  }catch{
    el('loading').hidden=true
    el('failure').hidden=el('reload').hidden=el('offline').hidden=false
    retryLoad=window.setTimeout(()=>void load(),15000)
    if(!entries.length) navigate()
  }
}
el('reload').onclick=()=>void load()
async function refreshHealth(){
  if(!el('failure').hidden||document.hidden||!entries.length) return
  const enabled=entries.filter(e=>e.channel.enabled)
  let states:Record<string,string>
  try{
    const res=await fetch('/api/v1/channels?view=states',{cache:'no-store',signal:AbortSignal.timeout(4000)})
    if(!res.ok) throw Error()
    states=await res.json()
    el('offline').hidden=true
    if(enabled.length!==Object.keys(states).length||enabled.some(e=>!Object.hasOwn(states,e.channel.id))) return load()
  }catch{
    el('offline').hidden=false
    states={}
  }
  const active=enabled.find(e=>e.channel.id===current?.id)
  const wasSelectable=active&&selectable(active)
  let changed=false
  for(const entry of enabled){
    const value=states[entry.channel.id]??'offline'
    if(entry.state!==value){
      entry.state=value
      entry.live=value==='live'
      changed=true
    }
  }
  if(changed){
    entries.sort((a,b)=>rank(a)-rank(b))
    if(active && wasSelectable!==selectable(active)) void select(active.channel)
    else {
      directory()
      if(current) state()
    }
  }
}
function online(){
  if(!navigator.onLine) el('offline').hidden=false
  if(navigator.onLine&&!el('failure').hidden) void load()
  else void refreshHealth()
}
function setupShell(){
  el('offline').hidden=navigator.onLine
  window.ononline=window.onoffline=online
  document.onvisibilitychange=()=>{if(!document.hidden) void refreshHealth()}
  if(import.meta.env.PROD&&'serviceWorker' in navigator){
    navigator.serviceWorker.register('/sw.js').catch(()=>notify('ذخیرهٔ آفلاین در دسترس نیست'))
  }
  window.addEventListener('beforeinstallprompt',event=>{
    event.preventDefault()
    const install=el('install')
    install.hidden=false
    install.onclick=()=>{
      install.hidden=true
      void (event as Event & {prompt():Promise<void>}).prompt()
    }
  })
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
  el('switch').hidden=true
  video.controls=true
  statusText.textContent='بازپخش محلی · زمان‌بندی بر اساس صوت'
  video.setAttribute('aria-label','بازپخش گفتار فارسی')
  video.src=recording.media
  video.hidden=false
  el('idle').hidden=true
  el<HTMLButtonElement>('expand').disabled=false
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
if (recording && location.protocol==='file:') { el('loading').hidden=true; replay(recording) }
else {
  setupShell()
  showFirstGuide=setupGuide()
  if(location.hash) navigate()
  window.onhashchange=navigate
  void load()
  window.setInterval(()=>void refreshHealth(),5000)
}

