import { label, playable, recordingSource, type Channel, type Entry } from './catalog'
import { icon } from './visuals'

const logoFiles = {
  tv1: 'tv1.svg', tv2: 'tv2.svg', tv3: 'tv3.svg', tv4: 'tv4.svg',
  news: 'news.webp', irinn2: 'irinn2.webp', sport: 'sport.webp', pooya: 'pooya.webp',
  nasim: 'nasim.svg', namayesh: 'namayesh.svg',
} as const

export function officialLink(channel: Channel) {
  try {
    const url = new URL(channel.reference)
    if (url.protocol === 'https:' && !url.username && !url.password) return url.href
  } catch { /* Missing or malformed source */ }
}

export function stationMark(channel: Channel, eager = false) {
  const art = document.createElement('span')
  art.className = 'station-art'
  art.setAttribute('aria-hidden', 'true')
  const fallback = () => {
    delete art.dataset.mark
    const brand = document.createElement('span')
    brand.className = 'fallback-mark'
    brand.innerHTML = icon(recordingSource(channel) ? 'film' : 'tv')
    const name = document.createElement('b')
    name.textContent = channel.name.replace(/^شبکه\s+/, '')
    brand.append(name)
    art.replaceChildren(brand)
  }
  if (Object.prototype.hasOwnProperty.call(logoFiles, channel.id)) {
    const img = document.createElement('img')
    img.alt = ''
    img.width = img.height = 96
    img.loading = eager ? 'eager' : 'lazy'
    img.decoding = 'async'
    img.addEventListener('error', fallback, { once: true })
    art.dataset.mark = channel.id
    img.src = '/stations/' + logoFiles[channel.id as keyof typeof logoFiles]
    art.append(img)
  } else fallback()
  return art
}

export function station(entry: Entry, favorite: boolean, active: boolean, toggleFavorite: (item: HTMLElement) => void, eager: boolean) {
  const {channel} = entry
  const live = playable(entry)
  const reference = officialLink(channel)
  const item = document.createElement('article')
  const destination = live ? '#watch/' + channel.id : reference
  const link = destination ? document.createElement('a') : document.createElement('div')
  link.className = live ? 'station ready' : 'station'
  link.dataset.channel = channel.id
  if (active) link.setAttribute('aria-current','true')
  if (link instanceof HTMLAnchorElement && destination) {
    link.href = destination
    if (!live) {
      link.target = '_blank'
      link.rel = 'noopener noreferrer'
    }
  }
  const name = document.createElement('span')
  name.className = 'station-title'
  const title = document.createElement('strong')
  title.dir = 'auto'
  title.textContent = channel.name
  const detail = document.createElement('small')
  const externalOnly = !channel.enabled && channel.authorization === 'requires_authorization' &&
    channel.compatibility !== 'unsupported' && !!reference
  detail.textContent = externalOnly ? channel.category : label(entry)
  detail.classList.toggle('live-label', live && !recordingSource(channel))
  name.append(title, detail)
  const action = document.createElement('span')
  action.className = 'action'
  if (destination) action.innerHTML = live ? icon('play') + 'تماشا' : icon('external') + 'سایت شبکه'
  if (reference && !live) {
    const newTab = document.createElement('span')
    newTab.className = 'sr-only'
    newTab.textContent = '، زبانهٔ جدید'
    action.append(newTab)
  }
  link.append(stationMark(channel, eager), name, action)
  const heart = document.createElement('button')
  heart.className = 'icon-button fav'
  heart.innerHTML = icon('heart')
  heart.setAttribute('aria-label','علاقه‌مندی، ' + channel.name)
  heart.setAttribute('aria-pressed',String(favorite))
  heart.dataset.favorite = channel.id
  heart.onclick = () => toggleFavorite(item)
  item.append(link, heart)
  return item
}
