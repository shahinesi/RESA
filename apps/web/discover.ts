import {selectable,localLive, type Entry} from './catalog'
import {stationMark} from './station'
import {icon} from './visuals'

// Original editorial artwork, never presented as a frame from the current broadcast.
const picks = [
  {id:'tv1', art:'cinema', category:'سراسری'},
  {id:'sport', art:'sport', category:'ورزشی'},
  {id:'mostanad', art:'nature', category:'مستند'}
]
export function featured(entries:Entry[]){
  const group=document.createDocumentFragment()
  for(const pick of picks){
    const entry=entries.find(e=>e.channel.id===pick.id)
    if(!entry || (!selectable(entry)&&!localLive(entry.channel))) continue
    const channel=entry.channel
    const card=document.createElement('a')
    card.href='#watch/'+channel.id
    card.className='feature-card'
    card.dataset.channel=channel.id
    card.dataset.art=pick.art
    card.setAttribute('aria-label','تماشای '+channel.name)
    const photo=document.createElement('img')
    photo.className='feature-photo'
    photo.src='/discover/'+pick.art+'.webp'
    photo.alt=''
    photo.width=1280;photo.height=720
    photo.decoding='async'
    const content=document.createElement('span')
    content.className='feature-content'
    const label=document.createElement('span')
    label.className='feature-category'
    label.textContent=channel.category || pick.category
    const title=document.createElement('strong')
    title.textContent=channel.name
    const info=document.createElement('span')
    info.className='feature-info'
    info.append(label,title)
    const play=document.createElement('span')
    play.className='feature-play'
    play.innerHTML=icon('play')
    const watch=document.createElement('span')
    watch.className='feature-action'
    watch.textContent='تماشا'
    content.append(stationMark(channel,true),info,play,watch)
    card.append(photo,content)
    group.append(card)
  }
  return group
}
