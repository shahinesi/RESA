const languages = {fa:'فارسی',en:'انگلیسی',ar:'عربی',es:'اسپانیایی'}
export type Channel = {
  source?:{language?:keyof typeof languages}; id:string; name:string; category:string; reference:string
  enabled:boolean; on_demand?:boolean; playback?:string|null; availability:string; authorization:string; compatibility:string
}
export function captionLanguage(channel:Channel){
  const code=channel.source?.language ?? 'fa'
  return {code, name:languages[code], dir:code==='en'||code==='es'?'ltr':'rtl'}
}
export type Entry = {channel:Channel; live:boolean; state?:string}
export const localLive = (c:Channel) => c.on_demand===true
export const recordingSource = (c:Channel) => c.playback?.startsWith('/demo/') || c.playback==='/mana/index.m3u8'
export const selectable = (e:Entry) => e.channel.enabled && (localLive(e.channel)||!!e.channel.playback) &&
  e.channel.compatibility!=='unsupported' && !['capacity','unsupported'].includes(e.state??'')
export const playable = (e:Entry) => selectable(e) && e.live && e.state==='live'
export const genres = ['سراسری','فیلم و سرگرمی','ورزشی','مستند','خبری','کودک و نوجوان','آموزشی','معارفی','استانی','برون‌مرزی']
export const healthLabels:Record<string,string> = {
  queued:'در انتظار ظرفیت', not_verified:'بررسی نشده', restricted:'دسترسی محدود',
  unavailable:'پخش در دسترس نیست', pending_authorization:'در انتظار مجوز',
  connecting:'در حال اتصال', reconnecting:'اتصال دوباره', degraded:'اختلال در پخش',
  offline:'خارج از دسترس', unsupported:'پخش ناسازگار', capacity:'ظرفیت تکمیل است'
}
export function label(e:Entry){
  const c=e.channel
  if(e.state==='capacity') return healthLabels.capacity
  if(e.state==='unsupported'||c.compatibility==='unsupported') return healthLabels.unsupported
  if(playable(e)) return recordingSource(c)?'بازپخش آزمایشی':'پخش زنده'
  if(e.state && ['not_verified','pending_authorization','restricted','unavailable'].includes(e.state)) return healthLabels[e.state]
  if(c.enabled) return healthLabels[e.state??'']??'در حال آماده‌سازی'
  return c.authorization==='requires_authorization'?'در انتظار مجوز':'منبع در دسترس نیست'
}
const fold=(s:string)=>s.toLowerCase().replaceAll('ي','ی').replaceAll('ك','ک')
  .replace(/[\s\u200c\u064b-\u065f]/g,'').replace(/[۰-۹]/g,n=>String('۰۱۲۳۴۵۶۷۸۹'.indexOf(n)))
export function match(e:Entry,query:string,category:string){
  const c=e.channel
  return (!category||category===c.category)&&fold(c.name+' '+c.id+' '+c.category).includes(fold(query))
}
export function rank(e:Entry){
  if(playable(e)) return recordingSource(e.channel)?1:0
  if(selectable(e) && !localLive(e.channel)) return 2
  const i=genres.indexOf(e.channel.category)
  return 3+(i<0?genres.length:i)
}
export function saved(value:string|null){
  try{
    const list:unknown=JSON.parse(value??'[]')
    return Array.isArray(list)?list.filter((id):id is string=>typeof id==='string'&&/^[a-z0-9-]+$/.test(id)):[]
  }catch{return []}
}
