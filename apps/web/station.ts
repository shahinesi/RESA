import { label, playable, selectable, localLive, recordingSource, type Channel, type Entry } from './catalog'
import { icon } from './visuals'

const logoFiles = {
  'azarbayjan': 'azarbayjan.png',
  'tv1': 'tv1.svg',
  'tv2': 'tv2.svg',
  'tv3': 'tv3.svg',
  'tv4': 'tv4.svg',
  'news': 'news.webp',
  'irinn2': 'irinn2.webp',
  'sport': 'sport.webp',
  'pooya': 'pooya.webp',
  'nasim': 'nasim.svg',
  'namayesh': 'namayesh.svg',
  'amoozesh': 'amoozesh.svg',
  'mostanad': 'mostanad.svg',
  'uhd': 'uhd.webp',
  'omid': 'omid.svg',
  'tamasha': 'tamasha.webp',
  'tehran': 'tehran.svg',
  'ifilm-fa': 'ifilm-fa.png',
  'ifilmen': 'ifilmen.png',
  'ifilmdari': 'ifilmdari.png',
  'ifilmarabic': 'ifilmarabic.png',
  'alborz': 'alborz.svg',
  'esfahan': 'esfahan.svg',
  'eshragh': 'eshragh.svg',
  'aflak': 'aflak.webp',
  'taban': 'taban.svg',
  'mazandaran': 'mazandaran.svg',
  'hispan': 'hispan.svg',
  'alalam-syria': 'alalam-syria.webp',
  'quran': 'quran.png',
  'ofogh': 'ofogh.png',
  'salamat': 'salamat.png',
  'abadan': 'abadan.png',
  'sahand': 'sahand.png',
  'sabalan': 'sabalan.png',
  'ilam': 'ilam.png',
  'bushehr': 'bushehr.png',
  'jahanbin': 'jahanbin.png',
  'khorasanjonoobi': 'khorasanjonoobi.png',
  'khorasanrazavi': 'khorasanrazavi.png',
  'khorasanshomali': 'khorasanshomali.png',
  'khalijefars': 'khalijefars.png',
  'khoozestan': 'khoozestan.png',
  'semnan': 'semnan.png',
  'hamoon': 'hamoon.png',
  'fars': 'fars.png',
  'qazvin': 'qazvin.png',
  'noor': 'noor.png',
  'kordestan': 'kordestan.png',
  'kerman': 'kerman.png',
  'kermanshah': 'kermanshah.png',
  'dena': 'dena.png',
  'kish': 'kish.png',
  'golestan': 'golestan.png',
  'baran': 'baran.png',
  'aftab': 'aftab.png',
  'mahabad': 'mahabad.png',
  'hamedan': 'hamedan.png',
  'karoonplus': 'karoonplus.png',
  'nesfejahan': 'nesfejahan.png',
  'presstv': 'presstv.png',
  'alalam': 'alalam.png',
  'sahar1': 'sahar1.png',
  'sahar2': 'sahar2.png',
  'sahar3': 'sahar3.png',
  'sahar4': 'sahar4.png',
  'alkosar': 'alkosar.png',
  'saharafghan': 'saharafghan.png',
} as const
const shortMarks = new Map(Object.entries({
  azarbayjan: 'آذغ', khorasanjonoobi: 'خ‌ج', khorasanrazavi: 'خ‌ر', khorasanshomali: 'اترک',
  khalijefars: 'خلیج', nesfejahan: 'ن‌ج', alalam: 'العالم', 'alalam-syria': 'سوریه',
  sahar1: 'آذری', sahar2: 'اردو', sahar3: 'کردی', sahar4: 'بالکان', saharafghan: 'افغان',
}))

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
    if (recordingSource(channel)) brand.innerHTML = icon('film')
    else {
      const name = channel.name.replace(/^شبکه\s+/, '')
      const words = name.split(/[\s-]+/).filter(Boolean)
      brand.textContent = shortMarks.get(channel.id) ??
        (name.length <= 6 ? name : words.length > 1 ? words.map(word => word[0]).slice(0, 3).join('‌') : name.slice(0, 4))
      art.dataset.wordmark = String([...channel.id].reduce((sum, char) => sum + char.charCodeAt(0), 0) % 4)
      art.title = 'نشان نوشتاری رسا برای ' + channel.name
    }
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
  const item = document.createElement('article')
  const link = document.createElement('a')
  link.className = live ? 'station ready' : 'station'
  link.dataset.channel = channel.id
  link.href = '#watch/' + channel.id
  if (active) link.setAttribute('aria-current','true')
  const name = document.createElement('span')
  name.className = 'station-title'
  const title = document.createElement('strong')
  title.dir = 'auto'
  title.textContent = channel.name
  const detail = document.createElement('small')
  detail.textContent = live ? (recordingSource(channel)?'بازپخش':'زنده') : selectable(entry) ? '' : label(entry)
  detail.hidden=!detail.textContent
  detail.classList.toggle('live-label', live && !recordingSource(channel))
  name.append(title, detail)
  const action = document.createElement('span')
  action.className = 'action'
  action.innerHTML = (selectable(entry)||localLive(channel)) ? icon('play') : icon('left')
  action.setAttribute('aria-hidden','true')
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

