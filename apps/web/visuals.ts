const paths = {
  play:'M6 4l13 8-13 8Z',pause:'M7 4h3v16H7zM15 4h3v16h-3z',
  sound:'M3 9h4l5-4v14l-5-4H3z M16 8q4 4 0 8m3-11q7 7 0 14',
  muted:'M3 9h4l5-4v14l-5-4H3z M16 9l6 6m0-6-6 6',
  expand:'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6',
  exit:'M9 3v6H3m12-6v6h6M3 15h6v6m6 0v-6h6',
  cc:'M5 4h14q3 0 3 3v10q0 3-3 3H5q-3 0-3-3V7q0-3 3-3M10 10a2.7 2.7 0 1 0 0 4m8-4a2.7 2.7 0 1 0 0 4',
  settings:'M3 7h4m4 0h10M3 17h10m4 0h4M7 7a2 2 0 1 0 4 0 2 2 0 1 0-4 0m6 10a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
  search:'M18 10.5A7.5 7.5 0 1 1 3 10.5a7.5 7.5 0 1 1 15 0Zm-2 5.5 5 5',
  grid:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  external:'M6 18 18 6M6 6h12v12', close:'M5 5l14 14M19 5 5 19',
  back:'M3 12h18m-7-7 7 7-7 7', history:'M4 5h16M4 12h16M9 19h11',
  moon:'M21 13A9 9 0 1 1 11 3a8 8 0 0 0 10 10z',
  sun:'M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1',
  tv:'M4 4h16q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V6q0-2 2-2M9 21h6',
  wave:'M2 10v4m4-8v12m4-15v18m4-14v10m4-12v14m4-9v4',
  globe:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M3 12h18M12 3q-8 9 0 18 8-9 0-18',
  book:'M2 5q5-2 10 1 5-3 10-1v14q-5-2-10 1-5-3-10-1zM12 6v14',
  film:'M2 4h20v16H2zM6 4v16M18 4v16M2 9h4m12 0h4M2 15h4m12 0h4',
  ball:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 8l4 3-2 5h-4l-2-5zM12 8V3M8 11 4 9m12 2 4-2m-6 7 3 3m-7-3-3 3',
  peaks:'M1 20 9 6l5 8 3-5 6 11ZM15 5a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
  star:'m12 2 3 7 7 1-5 5 1 7-6-4-6 4 1-7-5-5 7-1z'
}
export function icon(name:keyof typeof paths) {
  return `<svg aria-hidden="true" viewBox="0 0 24 24" fill="${['play','pause'].includes(name)?'currentColor':'none'}" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[name]}"/></svg>`
}
const art:Record<string,[string,keyof typeof paths]>={
  'demo-a':['#09685f','wave'],'demo-b':['#584986','wave'],news:['#264e89','globe'],
  amoozesh:['#87532a','book'],sport:['#236041','ball'],mostanad:['#365e62','peaks'],
  pooya:['#8c4166','star'],'ifilm-fa':['#743a45','film'],tehran:['#215777','peaks'],
  tv1:['#254380','tv'],tv2:['#654376','tv'],tv3:['#994422','tv']
}
export function artwork(id:string) {
  const [color,glyph]=art[id]??['#25636e','tv']
  const panel=document.createElement('span')
  panel.className='art'
  panel.setAttribute('aria-hidden','true')
  panel.style.setProperty('--tone',color)
  panel.innerHTML=icon(glyph)
  return panel
}
