const {test} = require('node:test')
const assert = require('node:assert/strict')
const {inspectManifest, observe} = require('./inspect.cjs')
const {EventEmitter} = require('node:events')
const media = '#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:38\n#EXTINF:10.0,\nsegment.ts\n'
test('rejects HTML, missing segments, completed assets and protected media',()=>{
  assert.deepEqual(inspectManifest('<html>error</html>'),{invalid:true})
  assert.deepEqual(inspectManifest(media.replace('segment.ts','')),{invalid:true})
  assert.deepEqual(inspectManifest(media+'#EXT-X-ENDLIST'),{ended:true})
  assert.deepEqual(inspectManifest(media+'#EXT-X-KEY:METHOD=AES-128'),{encrypted:true})
  assert.deepEqual(inspectManifest('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=400000\nlow.m3u8'),{variants:1})
})
test('requires a moving window on the same rendition and strips query strings',async()=>{
  const page = new EventEmitter(), e = {}
  observe(page,e)
  const emit = async (path,seq) => {
    page.emit('response',{url:()=>'https://example.org/'+path+'.m3u8?secret',status:()=>200,ok:()=>true,
      headers:()=>({'content-type':'application/vnd.apple.mpegurl'}),request:()=>({headers:()=>({})}),
      text:async()=>media.replace('38',seq)})
    await new Promise(resolve=>setImmediate(resolve))
  }
  await emit('a',1)
  await emit('a',1)
  await emit('b',40)
  assert(!e.advanced)
  await emit('a',2)
  assert(e.advanced)
  assert(!JSON.stringify(e).includes('secret'))
})
test('only allowlisted HTTPS publisher pages appear in the source map',()=>{
  const pages = require('./pages.json')
  assert.equal(new Set(pages.map(p=>p.id)).size,pages.length)
  for(const {url} of pages) assert.match(url,/^https:\/\/(sepehrtv\.ir\/live\/[\w-]+|fa\.ifilmtv\.ir\/Home\/Live)$/)
})
