const {test}=require('node:test')
const assert=require('node:assert/strict')
const {CaptionQueue}=require(process.env.RESA_CONTINUITY_JS)
const {visibleText}=require(process.env.RESA_TIMING_JS)
function cue(boot,sequence,start,extra={}) {
  return {event_id:'tv1-'+boot+'-'+sequence,sequence,epoch:1,segment_id:sequence,
    start_ms:start,end_ms:start+2000,text:String(start),is_final:true,arrival:0,...extra}
}
test('delayed playback preserves pending finals when the server restarts',()=>{
  const q=new CaptionQueue()
  q.accept(cue('a',1,30000),true)
  q.accept(cue('a',2,32000),true)
  q.accept(cue('a',3,34000,{is_final:false}),true)
  q.accept(cue('b',1,32000,{replay:true}),true)
  q.accept(cue('b',2,34000),true)
  assert.deepEqual(q.items.map(c=>c.start_ms),[30000,32000,34000])
  for(const t of [30000,32000,34000]) assert.equal(visibleText(q.items,t+500,0,0,0,true),String(t))
})
test('new epoch drops drafts and keeps finals, stale replay cannot displace them',()=>{
  const q=new CaptionQueue()
  q.accept(cue('a',1,30000),true)
  q.accept(cue('a',2,32000,{is_final:false}),true)
  q.accept(cue('a',3,32000,{epoch:2}),true)
  assert.equal(q.accept(cue('a',1,30000),true),'ignore')
  assert.equal(q.accept(cue('a',3,32000,{epoch:2,replay:true}),true),'ignore')
  assert.deepEqual(q.items.map(c=>c.sequence),[1,3])
})
test('clock reset and undelayed playback discard stale finals',()=>{
  for(const delayed of [true,false]){
    const q=new CaptionQueue()
    q.accept(cue('a',1,50000),delayed)
    assert.equal(q.accept(cue('b',1,delayed?0:52000),delayed),'reset')
    assert.equal(q.items.length,1)
  }
})
test('pending queue remains bounded during extended playback',()=>{
  const q=new CaptionQueue()
  for(let i=1;i<=200;i++)q.accept(cue('a',i,i*2000),true)
  assert.equal(q.items.length,128)
})
test('a small change in the replay end timestamp does not double-announce a final',()=>{
  const q=new CaptionQueue()
  q.accept(cue('a',12,515773,{end_ms:517333}),true)
  q.accept(cue('b',1,515498,{end_ms:517458}),true)
  q.accept(cue('b',2,518098),true)
  assert.deepEqual(q.items.map(c=>c.start_ms),[515773,518098])
})
