// Serve the build, then node tests/spirale.mjs http://127.0.0.1:4212
import { chromium } from 'playwright'
import assert from 'node:assert/strict'

const base=process.argv[2]??'http://127.0.0.1:4212'
const browser=await chromium.launch({channel:'chrome',args:['--enable-gpu']})
const errors=[]
try {
  const page=await browser.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce',hasTouch:true})
  page.on('pageerror',e=>errors.push(e.message))
  page.on('console',m=>{if(m.type()==='error')errors.push(m.text().slice(0,600))})
  page.on('response',r=>{if(r.status()>=400)errors.push(r.url())})
  const load=async lift=>{
    await page.goto(base+'/spirale.html?mesures&ascenseur='+lift)
    await page.waitForSelector('body[data-ready=true]',{timeout:20000})
  }
  const check=async condition=>page.waitForFunction(condition,null,{timeout:4000})
  await load(0)
  // A real floor pick from the entrance should curve onto the rising deck.
  await page.mouse.click(804,626)
  await check(()=>spirale.walk.a>0)
  console.log('ok floor pick')
  await page.click('#home')
  await page.click('#start')
  await check(()=>spirale.walk.atDoor()?.name==='garden')
  // Integrate the ordinary input in short fixed steps, including the release tail.
  const passage=await page.evaluate(()=>{
    const {walk,camera}=spirale
    function steps(key,n){
      window.dispatchEvent(new KeyboardEvent('keydown',{key}))
      for(let i=0;i<n;i++)walk.update(1/60)
      window.dispatchEvent(new KeyboardEvent('keyup',{key}))
      for(let i=0;i<48;i++)walk.update(1/60)
      return [camera.position.x,walk.inside()?.name]
    }
    return [steps('z',600),steps('s',600)]
  })
  assert.equal(passage[0][1],'garden')
  assert.ok(passage[0][0]>-24.78 && passage[0][0]<-24)
  assert.equal(passage[1][1],undefined)
  assert.ok(passage[1][0]<-8.39)
  console.log('ok walls, threshold and parapet')
  for(const name of ['garden','sculpture','music','jewel']){
    await page.click('#rooms')
    await page.click('#'+name+'-link')
    await page.click('#catalogue')
    await page.click('#grid button:first-child')
    await page.waitForFunction(name=>spirale.walk.inside()?.name===name,name,{timeout:4000})
    const misses=await page.evaluate(name=>{
      const {rooms,camera}=spirale
      const r=rooms.find(r=>r.b.name===name)
      const misses=[]
      for(let i=0;i<r.works.length;i++){
        if(i)document.getElementById('next').click()
        if(r.b.local(camera.position).distanceTo(r.pose(i).position)>.001)misses.push(i)
      }
      return misses
    },name)
    assert.deepEqual(misses,[],name)
    await page.click('#inspect')
    await page.click('#back')
    await page.keyboard.press('Escape')
    await page.click('#return-ramp')
    await check(()=>!spirale.walk.inside()&&!spirale.walk.atDoor())
    console.log('ok',name)
  }
  await page.click('#lang')
  assert.equal(await page.locator('html').getAttribute('lang'),'en')
  await page.click('#weather')
  await page.click('[data-weather=snow]')
  await page.click('#weather')
  await load(1)
  for(const k of [1,2,3,4,0]){
    await page.click('#board')
    await page.locator('#destinations button').nth(k).click()
    await page.waitForFunction(k=>spirale.walk.car===k && !spirale.walk.riding &&
      Math.abs(spirale.camera.position.y-1.59-3*k)<.001,k,{timeout:4000})
  }
  console.log('ok lift')
  await page.setViewportSize({width:390,height:844})
  await page.tap('#home')
  await page.touchscreen.tap(270,605)
  await check(()=>spirale.walk.a>0)
  await page.tap('#rooms')
  await page.tap('#jewel-link')
  await page.tap('#start')
  await page.tap('#inspect')
  await page.waitForSelector('#viewer[open]')
  console.log('ok touch')
  assert.deepEqual(errors,[])
}finally{await browser.close()}
