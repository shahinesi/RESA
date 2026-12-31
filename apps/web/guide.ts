import {icon} from './visuals'
type Device = 'desktop'|'mobile'|'tv'
type Glyph = Parameters<typeof icon>[0]
type Page = { title:string; description:string; glyph:Glyph; actions?:[string,string][] }
const byId=<T extends HTMLElement=HTMLElement>(id:string)=>document.getElementById(id) as T
const tvUA=/smart.?tv|tizen|webos|netcast|hbbtv|googletv|android tv|bravia|\baft\w+|viera|roku|tv safari/i
function device():Device {
  if(tvUA.test(navigator.userAgent)) return 'tv'
  return matchMedia('(pointer: coarse) and (max-width: 1000px)').matches||/iPhone|iPad|Android.*Mobile/i.test(navigator.userAgent)?'mobile':'desktop'
}
const guides: Record<Device, Page[]> = {
  desktop: [
    {title:'شبکه‌ات را انتخاب کن',description:'روی نشان هر شبکه بزن. برای پیدا کردن سریع‌تر آن از جست‌وجو یا دسته‌بندی استفاده کن.',glyph:'tv',actions:[['جست‌وجو','/']]},
    {title:'تماشا، به سبک خودت',description:'زیرنویس را روشن یا خاموش کن و اندازه، رنگ و جای آن را از تنظیمات تغییر بده.',glyph:'cc',actions:[['زیرنویس','C'],['تمام‌صفحه','F']]},
    {title:'میان‌برهای تماشا',description:'بدون اینکه دستت را از روی کیبورد برداری، پخش را کنترل کن.',glyph:'settings',actions:[['پخش یا مکث','Space / K'],['قطع یا وصل صدا','M'],['زیرنویس','C'],['تمام‌صفحه','F'],['راهنما','?']]}
  ],
  mobile: [
    {title:'تلویزیون، در دست تو',description:'روی یک شبکه بزن تا پخش باز شود. شبکه‌های دلخواهت را با نشان قلب ذخیره کن.',glyph:'phone'},
    {title:'روی تصویر بزن',description:'کنترل‌های پخش، صدا، زیرنویس و تمام‌صفحه با لمس تصویر در دسترس‌اند.',glyph:'play'},
    {title:'زیرنویس دلخواهت',description:'از نشان تنظیماتِ پلیر، اندازه و رنگ زیرنویس را تغییر بده. راهنما همیشه در بالای صفحه در دسترس است.',glyph:'cc'}
  ],
  tv: [
    {title:'با ریموت انتخاب کن',description:'با کلیدهای جهت‌دار بین شبکه‌ها حرکت کن و با OK وارد پخش شو.',glyph:'remote',actions:[['حرکت','↑ ↓ ← →'],['انتخاب','OK']]},
    {title:'راحت تماشا کن',description:'هنگام تماشا با جهت‌ها کنترل‌ها را پیدا کن. زیرنویس و تمام‌صفحه با OK در دسترس‌اند.',glyph:'tv'},
    {title:'برگشت و تعویض شبکه',description:'برای برگشت از تمام‌صفحه یا بستن منو، کلید برگشت ریموت را بزن.',glyph:'back',actions:[['برگشت','Back / Esc'],['انتخاب','OK']]}
  ]
}
export function setupGuide(){
  const mode=device()
  document.body.dataset.device=mode
  const dialog=byId<HTMLDialogElement>('helpDialog')
  const pages=guides[mode]
  const seenKey='resa.guide.v1.'+mode
  let step=0
  let previous:HTMLElement|null=null
  function save(){try{localStorage.setItem(seenKey,'true')}catch{}}
  function seen(){try{return localStorage.getItem(seenKey)==='true'}catch{return false}}
  function draw(){
    const page=pages[step]
    byId('helpMode').textContent=mode==='tv'?'راهنمای تلویزیون':mode==='mobile'?'راهنمای موبایل':'راهنمای رسا'
    byId('helpArt').innerHTML=icon(page.glyph)
    byId('helpTitle').textContent=page.title
    byId('helpDescription').textContent=page.description
    const keys=byId('helpKeys')
    keys.replaceChildren()
    for(const [label,key] of page.actions??[]){
      const row=document.createElement('div')
      row.className='help-key'
      const name=document.createElement('span')
      name.textContent=label
      const kbd=document.createElement('kbd')
      kbd.textContent=key
      row.append(name,kbd);keys.append(row)
    }
    const progress=byId('helpProgress')
    progress.replaceChildren(...pages.map((_,i)=>{
      const dot=document.createElement('span')
      if(i===step) dot.className='current'
      return dot
    }))
    byId('nextHelp').textContent=step===pages.length-1?'آماده‌ام':'بعدی'
  }
  function open(last=false){
    if(dialog.open)return
    previous=document.activeElement instanceof HTMLElement?document.activeElement:null
    step=last?pages.length-1:0
    draw()
    dialog.showModal()
    byId('nextHelp').focus()
  }
  byId('guideLink')?.addEventListener('click',()=>open())
  byId('help').onclick=()=>open()
  byId('shortcuts').onclick=()=>open(true)
  byId('skipHelp').onclick=byId('closeHelp').onclick=()=>dialog.close()
  byId('nextHelp').onclick=()=>{if(step===pages.length-1)dialog.close();else{step++;draw()}}
  dialog.addEventListener('close',()=>{save();if(previous?.isConnected&&previous.getClientRects().length) previous.focus({preventScroll:true})})
  document.addEventListener('keydown',e=>{
    if(e.ctrlKey||e.altKey||e.metaKey||e.repeat||(e.target as Element).closest('input,textarea,select,[contenteditable]')||document.querySelector('dialog[open]'))return
    if(e.key==='?'){e.preventDefault();open(true)}
    if(e.key==='/'&&!document.fullscreenElement){e.preventDefault();byId('find').click()}
  })
  return ()=>{
    if(!seen()&&!document.querySelector('dialog[open]')&&!document.fullscreenElement)open()
  }
}
