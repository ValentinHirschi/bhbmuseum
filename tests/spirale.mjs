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
  // Look at a work from further down the ramp. Returns where it is on the screen.
  const aim=i=>page.evaluate(i=>{
    const {ramp,walk,view}=spirale,{a,y}=ramp.places[i],b=a-.3
    const q=view.position.clone().set(12.25*Math.cos(a),y,-12.25*Math.sin(a))
    walk.position(b,9.6,Math.atan2(9.6*Math.cos(b)-q.x,-9.6*Math.sin(b)-q.z),-.05)
    spirale.render()
    q.project(view)
    return [(q.x+1)*innerWidth/2,(1-q.y)*innerHeight/2]
  },i)
  // The foot of the ramp must be in sight from the entrance.
  const foot=()=>page.evaluate(()=>{
    spirale.render()
    const q=spirale.view.position.clone().set(10.8,.03,-1.2).project(spirale.view)
    return [(q.x+1)*innerWidth/2,(1-q.y)*innerHeight/2]
  })
  await load(0)
  // A real floor pick from the entrance should curve onto the rising deck.
  await page.mouse.click(...await foot())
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
  // The ramp is a fifth collection. Its catalogue opens from the entrance.
  await page.click('#home')
  assert.equal(await page.locator('#grid button').count(),42)
  await page.click('#catalogue')
  await page.click('#grid button:first-child')
  const visit=await page.evaluate(()=>{
    const {ramp,walk,camera,rooms}=spirale, misses=[], heights=[]
    const square=i=>{
      spirale.render()
      const {a,y,w}=ramp.places[i], p=camera.position
      const eye=camera.position.clone().set(0,0,-1).applyQuaternion(camera.quaternion)
      const out=eye.clone().set(Math.cos(a),0,-Math.sin(a)), r=Math.hypot(p.x,p.z)
      const label=document.getElementById('number').textContent
      return eye.dot(out)>.9999 && Math.abs(p.dot(out)-r)<.001 && Math.abs(p.y-y)<.001 && r>8.4 && r<11.7 &&
        Math.abs(walk.a-a)<.001 && ramp.near(i) && label.includes(String(i+1).padStart(2,'0')+' / 42') &&
        document.getElementById('caption-title').textContent===ramp.works[i].title
    }
    for(let i=0;i<42;i++){
      if(i)document.getElementById('next').click()
      if(!square(i))misses.push(i)
      heights.push(camera.position.y)
    }
    if(heights.some((y,i)=>i&&y<=heights[i-1]))misses.push('order')
    document.getElementById('prev').click()
    if(!square(40))misses.push('previous')
    // Frames and labels stay clear of the openings, real or blind.
    for(const [i,{a,w}] of ramp.places.entries()){
      const k=Math.round(a/Math.PI), half=k===7?0:(rooms[k-1]?.b.door.width??2.4)/2
      if(k && Math.abs(a-k*Math.PI)*12.3-w/2-.3-half<.6)misses.push('opening '+i)
    }
    return misses
  })
  assert.deepEqual(visit,[])
  await page.click('#inspect')
  await page.click('#forward')
  assert.match(await page.locator('#sequence').textContent(),/42 \/ 42/)
  await page.waitForFunction(()=>document.getElementById('original').naturalWidth>0)
  // Measurements appear only where the catalogue records them.
  assert.equal(await page.locator('#sheet-data dt',{hasText:'Dimensions'}).count(),
    await page.evaluate(()=>Number(!!spirale.ramp.works[41].dimensions)))
  await page.click('#viewer [data-close]')
  await page.keyboard.press('Shift')
  await page.mouse.move(720,300)
  await page.mouse.wheel(0,-60)
  await check(()=>document.getElementById('focus').hidden && !document.getElementById('entrance').hidden)
  // A click on the wall: walk to the work, then open it.
  await page.click('#home')
  await page.mouse.click(...await aim(1))
  await check(()=>Math.abs(spirale.walk.a-spirale.ramp.places[1].a)<.001 && !document.getElementById('focus').hidden)
  await page.mouse.click(720,450)
  await page.waitForSelector('#viewer[open]')
  await page.keyboard.press('Escape')
  // The step from one suite to the next, in real time, stays on the ramp and never in the room's hands.
  await page.emulateMedia({reducedMotion:'no-preference'})
  const passing=await page.evaluate(()=>{
    const {ramp,walk,camera}=spirale
    document.querySelectorAll('#grid button')[5].click()
    for(let i=0;i<900&&walk.moving;i++)walk.update(1/60)
    document.getElementById('next').click()
    let seconds=0, steady=true, low=99, high=0
    for(;walk.moving&&seconds<9;seconds+=1/60){
      const before=camera.position.clone()
      walk.update(1/60)
      const r=Math.hypot(camera.position.x,camera.position.z)
      low=Math.min(low,r)
      high=Math.max(high,r)
      steady&&=before.distanceTo(camera.position)<.16 && !walk.inside()
      spirale.render()
      steady&&=document.getElementById('number').textContent.includes('07 / 42')
    }
    // A far work of the catalogue is a few steps away at most.
    const far=()=>{let n=0;for(;walk.moving&&n<9;n+=1/60)walk.update(1/60);return n}
    document.querySelectorAll('#grid button')[38].click()
    return {seconds,steady,low,high,far:far(),there:Math.abs(walk.a-ramp.places[38].a)<.001}
  })
  assert.ok(passing.steady && passing.low>8.4 && passing.high<11.7 && passing.seconds<3.5,JSON.stringify(passing))
  assert.ok(passing.there && passing.far<3.5,JSON.stringify(passing))
  await page.emulateMedia({reducedMotion:'reduce'})
  console.log('ok ramp works')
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
  await page.touchscreen.tap(...await foot())
  await check(()=>spirale.walk.a>0)
  await page.touchscreen.tap(...await aim(1))
  await check(()=>!document.getElementById('focus').hidden)
  await page.tap('#next')
  await check(()=>Math.abs(spirale.walk.a-spirale.ramp.places[2].a)<.001)
  await page.tap('#inspect')
  await page.waitForSelector('#viewer[open]')
  await page.tap('#viewer [data-close]')
  await page.tap('#rooms')
  await page.tap('#jewel-link')
  await page.tap('#start')
  await page.tap('#inspect')
  await page.waitForSelector('#viewer[open]')
  console.log('ok touch')
  assert.deepEqual(errors,[])
}finally{await browser.close()}
