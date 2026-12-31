type Box=Pick<DOMRect,'left'|'right'|'top'|'bottom'>
export function distance(a:Box,b:Box,key:string){
  const vertical=key==='ArrowDown'||key==='ArrowUp'
  const forward=key==='ArrowDown'||key==='ArrowRight'
  const [start,end,near,far]=vertical?['top','bottom','left','right'] as const:['left','right','top','bottom'] as const
  const gap=forward?b[start]-a[end]:a[start]-b[end]
  if(gap < -2) return Infinity
  const cross=Math.max(0,b[near]-a[far],a[near]-b[far])
  return gap+4*cross+Math.abs(a[near]+a[far]-b[near]-b[far])/4
}

export function remote(back:()=>void){
  document.addEventListener('keydown',e=>{
    if(e.altKey||e.ctrlKey||e.metaKey||e.defaultPrevented) return
    const active=document.activeElement as HTMLElement
    const dialog=document.querySelector<HTMLDialogElement>('dialog[open]')
    if(e.key==='Escape'||e.keyCode===10009||e.keyCode===461||e.key==='BrowserBack'){
      if(active.matches('input[type=search]')&&(active as HTMLInputElement).value&&e.key==='Escape') return
      e.preventDefault()
      if(dialog) dialog.close()
      else if(document.fullscreenElement) void document.exitFullscreen()
      else back()
      return
    }
    if(!e.key.startsWith('Arrow')||active.matches('textarea')) return
    if(active.matches('select') && (e.key==='ArrowRight'||e.key==='ArrowLeft')) return
    if(active.id==='history'){
      const more=active.scrollTop+active.clientHeight<active.scrollHeight-1
      if((more&&e.key==='ArrowDown')||(active.scrollTop>0&&e.key==='ArrowUp')) return
    }
    if(active.matches('input[type=range],input[type=search]')&&['ArrowLeft','ArrowRight'].includes(e.key)) return
    const scope=dialog??document.fullscreenElement??document
    const choices=scope.querySelectorAll<HTMLElement>('a[href],button:enabled,input:enabled,select,summary,[tabindex="0"]')
    let best=Infinity, target:HTMLElement|undefined
    const origin=active.getBoundingClientRect()
    for(const node of choices){
      if(node===active||node.matches('.skip')||!node.getClientRects().length) continue
      if(active===document.body||active.tabIndex<0){
        target=scope.querySelector<HTMLElement>('#player:not([hidden]) #controls:not([hidden]) #play:enabled')
          ?? scope.querySelector<HTMLElement>('#player:not([hidden]) .watch-heading a,#directory:not([hidden]) #channels .station')
          ?? node
        break
      }
      // A horizontal rail has off-screen siblings. Move vertically to visible targets only.
      const bounds=node.getBoundingClientRect()
      if((e.key==='ArrowUp'||e.key==='ArrowDown')&&(bounds.left<0||bounds.right>innerWidth)) continue
      const score=distance(origin,bounds,e.key)
      if(score<best){best=score;target=node}
    }
    if(target){
      e.preventDefault()
      target.focus({preventScroll:true})
      target.scrollIntoView({block:'nearest',inline:'nearest'})
    }
  })
}

