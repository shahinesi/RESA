const test = require('node:test')
const assert = require('node:assert/strict')
const vm = require('node:vm')
const {startCapture} = require('./capture.cjs')

function capture(sendLive = async () => {}) {
  let recorder, failures = 0
  const video = {paused:false, videoWidth:768, captureStream:()=>({})}
  class Recorder {
    constructor() {
      recorder = this
      this.state = 'inactive'
      this.stream = {getAudioTracks:()=>[1], getVideoTracks:()=>[1]}
    }
    start() { this.state = 'recording' }
    stop() { this.state = 'inactive'; this.onstop() }
  }
  vm.runInNewContext('(' + startCapture.toString() + ')()', {
    document:{querySelector:()=>video}, MediaRecorder:Recorder, Uint8Array,
    btoa:s=>Buffer.from(s, 'binary').toString('base64'),
    window:{sendLive, captureFailed:async ()=>{ failures++ }}
  })
  return {recorder, failures:()=>failures}
}
const chunk = {data:{arrayBuffer:async ()=>Uint8Array.of(1,2,3).buffer}}
const flush = () => new Promise(resolve=>setImmediate(resolve))

test('unexpected recorder stop notifies the owner once', ()=>{
  const c = capture()
  c.recorder.stop()
  c.recorder.onerror()
  assert.equal(c.failures(), 1)
})
test('a blocked encoder cannot silently stop the capture', async ()=>{
  const c = capture(()=>new Promise(()=>{}))
  for (let i=0; i<9; i++) c.recorder.ondataavailable(chunk)
  await flush()
  assert.equal(c.failures(), 1)
  assert.equal(c.recorder.state, 'inactive')
})
test('encoder rejection triggers recovery', async ()=>{
  const c = capture(async ()=>{throw Error('pipe closed')})
  c.recorder.ondataavailable(chunk)
  await flush()
  assert.equal(c.failures(), 1)
})
test('healthy chunks are forwarded in order', async ()=>{
  const chunks = []
  const c = capture(async s=>{chunks.push(s)})
  c.recorder.ondataavailable(chunk)
  c.recorder.ondataavailable(chunk)
  await flush()
  assert.deepEqual(chunks, ['AQID','AQID'])
  assert.equal(c.failures(), 0)
})
