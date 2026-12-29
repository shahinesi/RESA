// Compile timing.ts as CommonJS into the temp directory described in docs/benchmarks.
const {test} = require('node:test')
const assert = require('node:assert/strict')
const {ageMs,visibleText} = require(process.env.RESA_TIMING_JS)
const cue = {start_ms:1200,end_ms:2250,arrival:50,is_final:true,text:'سلام'}
test('media origin and delay', () => {
  assert.equal(ageMs(cue,700,500,0,0),0)
  assert.equal(ageMs(cue,700,500,0,250),-250)
  assert.equal(visibleText([cue],699,500,0,0,false),'')
  assert.equal(visibleText([cue],700,500,0,0,false),'سلام')
})
test('33-bit wrap', () => {
  assert.ok(Math.abs(ageMs(cue,1300,2**33/90,0,0)-100)<0.001)
})
test('approximate mode ignores replay and cannot predict speech', () => {
  assert.equal(visibleText([{...cue,replay:true}],0,undefined,100,0,false),'')
  assert.equal(ageMs(cue,0,undefined,60,-500),10)
  assert.equal(visibleText([cue],0,undefined,5000,0,false),'')
})
test('final-only skips drafts while preserving the current final', () => {
  const draft={...cue,text:'بعدی',is_final:false}
  assert.equal(visibleText([cue,draft],1300,0,0,0,true),'سلام')
  assert.equal(visibleText([cue,draft],1300,0,0,0,false),'بعدی')
})

test('delayed playback waits for media timing, live fallback ignores historical announcements', () => {
  const {waitingForClock, canAnnounce} = require(process.env.RESA_TIMING_JS)
  for (const seconds of [30,60,120]) {
    assert.equal(waitingForClock(seconds,undefined),true)
    assert.equal(waitingForClock(seconds,0),false)
  }
  assert.equal(waitingForClock(0,undefined),false)
  assert.equal(canAnnounce({...cue,replay:true},undefined),false)
  assert.equal(canAnnounce({...cue,replay:true},0),true)
  assert.equal(canAnnounce(cue,undefined),true)
})

test('let the speaker finish before replacing consecutive finals', () => {
  const next={...cue,start_ms:2250,end_ms:3500,text:'بعدی'}
  assert.equal(visibleText([cue,next],2450,0,0,0,true),'سلام')
  assert.equal(visibleText([cue,next],2600,0,0,0,true),'بعدی')
  assert.equal(visibleText([cue,{...next,start_ms:2700}],2700,0,0,0,true),'بعدی')
  assert.equal(visibleText([cue,{...next,end_ms:2450}],2350,0,0,0,true),'بعدی')
})
