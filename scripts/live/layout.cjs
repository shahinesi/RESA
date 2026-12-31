// Native Chrome smoke test. Never saves media or subtitle text.
const {chromium}=require('playwright-core')
const assert=require('node:assert/strict')
const root=process.env.RESA_TEST_URL || 'http://127.0.0.1:8081/'
async function main(){
 const browser=await chromium.launch({channel:'chrome',headless:false})
 try{
  for(const [name,width,height] of [['mobile',390,844],['desktop',1440,900],['tv',3840,2160]]){
   const page=await browser.newPage({viewport:{width,height}})
   await page.goto(root+'#home')
   await page.locator('#title').waitFor({state:'visible'})
   const home=await page.evaluate(()=>({width:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth}))
   assert.ok(home.scroll<=home.width+1,name+' home overflows')
   await page.goto(root+'#directory')
   await page.locator('#channels > *').first().waitFor({state:'visible'})
   const directory=await page.evaluate(()=>({width:document.documentElement.clientWidth,
    scroll:document.documentElement.scrollWidth,cards:document.querySelector('#channels').children.length}))
   assert.equal(directory.cards,68)
   assert.ok(directory.scroll<=directory.width+1,name+' directory overflows')
   await page.locator('#search').fill('tv1')
   assert.ok(await page.locator('#channels > *').count()>0)
   console.log(JSON.stringify({name,...directory}))
   await page.close()
  }
  if(process.env.LAYOUT_ONLY) return
  const page=await browser.newPage({viewport:{width:1440,height:900}})
  let expected='tv1', wrong=0, finals=0, sockets=0
  page.on('websocket',ws=>{
   if(!ws.url().includes('/live'))return
   sockets++
   ws.on('framereceived',({payload})=>{
    const cue=JSON.parse(payload)
    if(cue.channel_id!==expected)wrong++
    else if(cue.is_final)finals++
   })
  })
  async function playing(){
   await page.waitForFunction(()=>{const v=document.querySelector('video')
    return v && v.readyState>=2 && v.currentTime>1},null,{timeout:180000})
  }
  await page.goto(root+'?buffer=30#watch/tv1')
  await page.locator('#name').click()
  await playing()
  expected='tv2'
  await page.goto(root+'?buffer=30#watch/tv2')
  await page.locator('#name').click()
  await playing()
  await page.reload()
  await page.locator('#name').click()
  await playing()
  await page.context().setOffline(true)
  await page.waitForFunction(()=>!navigator.onLine)
  await new Promise(resolve=>setTimeout(resolve,5000))
  await page.context().setOffline(false)
  await page.waitForFunction(()=>navigator.onLine)
  const before=await page.locator('video').evaluate(v=>v.currentTime)
  await page.waitForFunction(t=>document.querySelector('video').currentTime>t+2,before,{timeout:90000})
  assert.equal(wrong,0)
  assert.ok(finals>0 && sockets>=3)
  console.log(JSON.stringify({switchRefreshAndOfflineRecovery:true,sockets,finals,wrong}))
  await page.close()
 }finally{await browser.close()}
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
