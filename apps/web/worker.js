self.addEventListener('install', event => {
  event.waitUntil(caches.open(version)
    .then(cache => cache.addAll(files.map(url=>new Request(url,{cache:'reload'}))))
    .then(()=>self.skipWaiting()))
})
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys
    .filter(key=>key.startsWith('resa-shell-') && key!==version)
    .map(key=>caches.delete(key)))).then(()=>self.clients.claim()))
})
self.addEventListener('fetch', event => {
  const request=event.request, url=new URL(request.url)
  if(request.method!=='GET'||url.origin!==self.location.origin) return
  const path=url.pathname==='/'?'/index.html':url.pathname
  if(!files.includes(path)) return
  if(request.mode==='navigate'){
    event.respondWith(fetch(request).catch(()=>caches.open(version).then(cache=>cache.match(path))))
    return
  }
  event.respondWith(caches.open(version).then(cache=>cache.match(path)).then(hit=>hit||fetch(request)))
})
