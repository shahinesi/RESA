const {test}=require('node:test')
const assert=require('node:assert/strict')
const {playable,selectable,label,match,rank,saved}=require(process.env.RESA_CATALOG_JS)
const {distance}=require(process.env.RESA_REMOTE_JS)
const channel={id:'tv1',category:'سراسری',name:'شبکه یک',enabled:true,playback:'https://example.test/tv1.m3u8'}
const live={channel,state:'live',live:true}
test('availability requires a healthy enabled source, demo never claims live',()=>{
 const replay={...live,channel:{...channel,playback:'/demo/film/index.m3u8'}}
 const pending={...live,channel:{...channel,enabled:false,authorization:'requires_authorization'}}
 assert.equal(label(replay),'بازپخش آزمایشی')
 assert.equal(label(pending),'در انتظار مجوز')
 assert(!playable(pending))
 assert(!playable({...live,live:false}))
 assert(!playable({...live,state:'reconnecting'}))
 assert(!selectable({...live,state:'capacity'}))
 assert(!selectable({...live,state:'unsupported'}))
 assert(rank(live)<rank(replay)&&rank(replay)<rank(pending))
})
test('Persian, Arabic and numeric searches respect the selected category',()=>{
 for(const term of ['يك','شبكه‌يك','TV۱','سراسری']) assert(match(live,term,'سراسری'))
 assert(!match(live,'یک','مستند'))
 assert.deepEqual(saved('["tv1","demo-a","<bad>",null]'),['tv1','demo-a'])
 assert.deepEqual(saved('invalid'),[])
})
test('spatial movement follows physical direction regardless of RTL',()=>{
 const at=(left,top)=>({left,right:left+100,top,bottom:top+50})
 const here=at(110,0)
 assert.equal(distance(here,at(220,0),'ArrowLeft'),Infinity)
 assert(distance(here,at(0,0),'ArrowLeft')<distance(here,at(0,80),'ArrowLeft'))
 assert(distance(here,at(110,60),'ArrowDown')<distance(here,at(0,60),'ArrowDown'))
})
test('a local selection opens a session without claiming live or public rights',()=>{
 const local={channel:{...channel,on_demand:true,playback:null,authorization:'requires_authorization'},live:false}
 for(const state of ['not_verified','connecting','queued','reconnecting','restricted','unavailable']){
   const e={...local,state}
   assert(selectable(e))
   assert(!playable(e))
   assert.notEqual(label(e),'پخش زنده')
 }
 assert.equal(label({...local,state:'restricted'}),'دسترسی محدود')
 assert.equal(label({...local,state:'pending_authorization'}),'در انتظار مجوز')
 assert(playable({...local,state:'live',live:true}))
})
test('caption language and direction follow the channel, including a return to Persian',()=>{
 const {captionLanguage}=require(process.env.RESA_CATALOG_JS)
 for(const [language,dir] of [['en','ltr'],['ar','rtl'],['es','ltr'],['fa','rtl']]){
   const info=captionLanguage({...channel,source:{language}})
   assert.equal(info.code,language)
   assert.equal(info.dir,dir)
   assert.ok(info.name)
 }
 assert.deepEqual(captionLanguage(channel),{code:'fa',name:'فارسی',dir:'rtl'})
})
