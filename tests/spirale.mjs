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
  const load=async totem=>{
    await page.goto(base+'/spirale.html?mesures&totem='+totem)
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
  await page.emulateMedia({reducedMotion:'no-preference'})
  // Leaning on the wall is not standing in a doorway: the way on follows the ramp.
  const along=await page.evaluate(()=>{
    const {walk,camera}=spirale, canvas=document.getElementById('gallery'), low=[]
    const key=type=>canvas.dispatchEvent(new KeyboardEvent(type,{key:'z',bubbles:true}))
    for(let a=3.5;a<15.5;a+=.4){
      walk.position(a,11.7,a-Math.PI/2+.5,0)
      key('keydown')
      for(let i=0;i<40;i++)walk.update(1/60)
      key('keyup')
      for(let i=0;i<50;i++)walk.update(1/60)
      const from=camera.position.clone(),b=walk.a
      walk.rampTo(b+1.4)
      low.push(Math.hypot(camera.position.x,camera.position.z))
      for(let i=0;i<900&&walk.moving;i++){walk.update(1/60);low.push(Math.hypot(camera.position.x,camera.position.z))}
      if(from.distanceTo(camera.position)<8)low.push(0)
    }
    return Math.min(...low)
  })
  assert.ok(along>8.4,String(along))
  // From the back of the plaza to the front, the path goes round the foot of the ramp.
  const round=await page.evaluate(()=>{
    const {walk,camera}=spirale,p=camera.position,through=[]
    for(const s of [-1,1]){
      walk.shortcut()
      p.set(s*7.2,1.59,-2)
      walk.groundTo(p.clone().set(s*11,0,.5))
      for(let i=0;i<900&&walk.moving;i++){walk.update(1/60);if(p.z<.2&&Math.hypot(p.x,p.z)>7.5)through.push(p.toArray())}
      if(Math.abs(p.x-s*11)>.1)through.push('short')
    }
    return through
  })
  assert.deepEqual(round,[])
  await page.emulateMedia({reducedMotion:'reduce'})
  // The ramp is one constant slope, past the openings too. On the way in, the threshold makes up
  // for it without a step, wherever one crosses it.
  const rises=await page.evaluate(()=>{
    const {walk,camera,rooms}=spirale,p=camera.position,faults=[]
    for(let a=.05;a<21.9;a+=.05){walk.position(a,10,0,0);if(Math.abs(p.y-1.59-3*a/Math.PI)>1e-6)faults.push(['slope',a])}
    const canvas=document.getElementById('gallery'),key=type=>canvas.dispatchEvent(new KeyboardEvent(type,{key:'z',bubbles:true}))
    for(const {b} of rooms)for(const side of [-.5,0,.5]){
      const a=b.a+side*(b.door.width-.7)/12.3
      walk.position(a,11,0,0)
      camera.rotation.set(0,b.a-Math.PI/2,0,'YXZ')
      walk.controls.sync()
      let last=p.clone(),steep=0
      key('keydown')
      for(let i=0;i<150&&b.depth(p)<.4;i++){
        walk.update(1/60)
        const run=Math.hypot(p.x-last.x,p.z-last.z)
        if(run>.001)steep=Math.max(steep,Math.abs(p.y-last.y)/run)
        last=p.clone()
      }
      key('keyup')
      for(let i=0;i<50;i++)walk.update(1/60)
      if(b.depth(p)<.2||steep>.25||Math.abs(p.y-1.59-b.y)>.004)faults.push([b.name,side,steep,b.depth(p),p.y-1.59-b.y])
    }
    return faults
  })
  assert.deepEqual(rises,[])
  console.log('ok walls, threshold and parapet')
  // Every floor carries the visitor. Walk all over the plaza, the ramp, the thresholds and the
  // rooms, then click around: the eye stays at its height over the stone that is really drawn there.
  const falls=await page.evaluate(()=>{
    const {walk,camera,rooms,building,ray}=spirale,p=camera.position,faults=[],eye=1.59
    const canvas=document.getElementById('gallery'),keys=['z','s','q','d']
    const key=(type,key)=>canvas.dispatchEvent(new KeyboardEvent(type,{key,bubbles:true}))
    const down=p.clone().set(0,-1,0)
    const stone=()=>{
      const b=walk.inside()
      if(b)return b.y
      ray.set(p,down)
      return ray.intersectObjects([building.base,building.climb,building.cuts],false)[0]?.point.y??-99
    }
    let seen=0
    const check=(where,low=eye-.02)=>{
      const rise=p.y-stone()
      seen++
      if(rise<low||rise>eye+.02)faults.push([where,+rise.toFixed(2),...p.toArray().map(v=>+v.toFixed(1))])
    }
    const roam=(where,start)=>{
      for(let i=0;i<12;i++){
        start(i)
        camera.rotation.set(0,i*Math.PI/6+.1,0,'YXZ')
        walk.controls.sync()
        const k=keys[i%4]
        key('keydown',k)
        for(let n=0;n<260;n++){walk.update(1/60);if(n%5===0)check(where)}
        key('keyup',k)
        for(let n=0;n<50;n++)walk.update(1/60)
        check(where)
      }
    }
    roam('plaza',()=>walk.shortcut())
    for(let a=.3;a<21.9;a+=1.2)roam('ramp '+a.toFixed(1),()=>walk.position(a,10,0,0))
    for(const {b,R} of rooms){
      roam(b.name,i=>{
        walk.shortcut(b)
        walk.enter(b,b.edge.clone().addScaledVector(b.inward,i%2?1.2:2.4).setY(eye))
        walk.update(1/60)
      })
      // Clicks all over the floor of the room.
      for(let i=0;i<25;i++){
        walk.floor(b,b.world(p.clone().set((i%5-2)*R.x*.45,0,(Math.floor(i/5)-2)*R.z*.45)))
        for(let n=0;n<4;n++)walk.update(1/60)
        check(b.name+' click')
      }
    }
    return {seen,faults:faults.slice(0,12),count:faults.length}
  })
  assert.ok(falls.seen>5000)
  assert.deepEqual(falls.faults,[],JSON.stringify(falls))
  console.log('ok floors')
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
  // Turning the screen frames the work again. Escape closes its caption and nothing else.
  const framed=()=>page.waitForFunction(()=>Math.abs(Math.hypot(spirale.camera.position.x,spirale.camera.position.z)-spirale.ramp.pose(38,spirale.camera).r)<.001,null,{timeout:4000})
  await page.setViewportSize({width:430,height:900})
  await framed()
  await page.setViewportSize({width:1440,height:900})
  await framed()
  const place=await page.evaluate(()=>spirale.walk.a)
  await page.keyboard.press('Escape')
  await check(()=>document.getElementById('focus').hidden)
  await page.keyboard.press('Escape')
  assert.equal(await page.evaluate(()=>spirale.walk.a),place)
  // The climb ends over the void. A label opens the sheet of its work.
  await page.click('#start')
  await check(()=>Math.abs(spirale.camera.rotation.x+.73)<.001 && spirale.walk.a>21.8)
  await page.mouse.click(...await page.evaluate(()=>{
    const {ramp,walk,view}=spirale,{a,y,w,h}=ramp.places[3],b=a-(w/2+.142)/12.3
    walk.position(a-.12,10,a-Math.PI/2-.1,0)
    spirale.render()
    const q=view.position.clone().set(12.28*Math.cos(b),y-Math.min(.34,h/2-.043),-12.28*Math.sin(b)).project(view)
    return [(q.x+1)*innerWidth/2,(1-q.y)*innerHeight/2]
  }))
  await page.waitForSelector('#viewer[open]')
  await page.click('#viewer [data-close]')
  console.log('ok ramp works')
  // Across the void the rooms stay still: moving the eye by a tenth of a millimetre
  // changes edges, never whole patches of a wall.
  await page.click('#weather')
  await page.click('[data-weather=storm]')
  await page.click('#weather')
  const patches=await page.evaluate(()=>{
    const {camera,view,walk,rooms}=spirale, canvas=document.getElementById('gallery'), w=900, h=600
    const ctx=new OffscreenCanvas(w,h).getContext('2d',{willReadFrequently:true}), fov=camera.fov
    const grab=()=>{
      spirale.render()
      ctx.drawImage(canvas,(canvas.width-w)/2,(canvas.height-h)/2,w,h,0,0,w,h)
      return ctx.getImageData(0,0,w,h).data
    }
    const found=[]
    for(const [level,a] of [[1,.5],[1,6],[2,5.2],[2,9],[3,8.2],[3,12],[4,9.7],[4,10.5]]){
      const {b}=rooms[level-1], door=b.origin.clone().setY(b.y+1.55)
      walk.rampTo(a,8.5)
      camera.fov=2.3*Math.atan(1.9/camera.position.distanceTo(door))*180/Math.PI
      camera.updateProjectionMatrix()
      camera.lookAt(door)
      const one=grab()
      if(!spirale.visible.has(rooms[level-1]))found.push(`${b.name} unseen from ${a}`)
      camera.position.addScalar(.0002)
      const two=grab(), moved=(x,y)=>[0,1,2].some(c=>Math.abs(one[4*(y*w+x)+c]-two[4*(y*w+x)+c])>9)
      let solid=0
      for(let y=1;y<h-1;y+=2)for(let x=1;x<w-1;x+=2)
        if(moved(x,y)&&moved(x-1,y)&&moved(x+1,y)&&moved(x,y-1)&&moved(x,y+1))solid++
      if(solid>25)found.push(`${b.name} from ${a}: ${solid}`)
    }
    camera.fov=fov
    camera.updateProjectionMatrix()
    return found
  })
  assert.deepEqual(patches,[])
  console.log('ok far rooms')
  await page.click('#lang')
  assert.equal(await page.locator('html').getAttribute('lang'),'en')
  await page.click('#weather')
  await page.click('[data-weather=snow]')
  await page.click('#weather')
  // The option brings the totem into the void: one more work, on a foot one walks around.
  await page.click('#variant')
  await page.waitForFunction(()=>/totem=1/.test(location.search) && document.body.dataset.ready==='true',null,{timeout:20000})
  assert.equal(await page.locator('#variant').getAttribute('aria-checked'),'true')
  assert.equal(await page.locator('#grid button').count(),43)
  await page.mouse.click(...await foot())
  await check(()=>spirale.walk.a>0)
  await page.emulateMedia({reducedMotion:'no-preference'})
  const kept=await page.evaluate(()=>{
    const {walk,camera}=spirale,p=camera.position,canvas=document.getElementById('gallery'),faults=[]
    const key=type=>canvas.dispatchEvent(new KeyboardEvent(type,{key:'z',bubbles:true}))
    const near=()=>Math.hypot(p.x,p.z)
    for(let i=0;i<12;i++){
      const a=i*Math.PI/6
      // Straight at the foot, then slightly off its middle: the visitor stops, or slides past.
      for(const aside of [0,.35]){
        walk.shortcut()
        p.set(5*Math.cos(a),1.59,-5*Math.sin(a))
        camera.rotation.set(0,a+Math.PI/2+aside,0,'YXZ')
        walk.controls.sync()
        key('keydown')
        for(let k=0;k<200;k++){walk.update(1/60);if(near()<2.3)faults.push(['through',i,aside,near()])}
        key('keyup')
        for(let k=0;k<50;k++)walk.update(1/60)
      }
      // A click on the far side goes around.
      walk.shortcut()
      p.set(4.5*Math.cos(a),1.59,-4.5*Math.sin(a))
      const to=p.clone().multiplyScalar(-1).setY(0)
      walk.groundTo(to)
      for(let k=0;k<1200&&walk.moving;k++){walk.update(1/60);if(near()<2.3)faults.push(['across',i,near()])}
      if(Math.hypot(p.x-to.x,p.z-to.z)>.1)faults.push(['short',i,p.toArray()])
    }
    return faults.slice(0,6)
  })
  assert.deepEqual(kept,[])
  await page.emulateMedia({reducedMotion:'reduce'})
  // A click on it from the plaza, from the ramp and from the catalogue: stand before it, then open its sheet.
  const middle=()=>page.evaluate(()=>{
    spirale.render()
    const q=spirale.view.position.clone().set(0,Math.max(2.5,spirale.camera.position.y),0).project(spirale.view)
    return [(q.x+1)*innerWidth/2,(1-q.y)*innerHeight/2]
  })
  const before=()=>check(()=>!document.getElementById('focus').hidden && document.getElementById('caption-title').textContent==='Totem' &&
    /43 \/ 43/.test(document.getElementById('number').textContent))
  for(const a of [-1,4.6,10.9,17.3]){
    await page.click('#home')
    if(a>0)await page.evaluate(a=>{spirale.walk.position(a,8.6,a+Math.PI/2,0);spirale.render()},a)
    await page.mouse.click(...await middle())
    await before()
    assert.equal(await page.evaluate(a=>a<0?spirale.walk.a<0:Math.abs(spirale.walk.a-a)<.001,a),true)
    await page.mouse.click(720,430)
    await page.waitForSelector('#viewer[open]')
    await page.waitForFunction(()=>document.getElementById('original').naturalWidth>1500)
    await page.click('#viewer [data-close]')
  }
  assert.match(await page.locator('#sheet-data').textContent(),/10 m × 36 cm.*2026-442/s)
  assert.match(await page.locator('#source').getAttribute('href'),/id=450$/)
  await page.click('#prev')
  await check(()=>Math.abs(spirale.walk.a-spirale.ramp.places[41].a)<.001)
  await page.click('#next')
  await before()
  await page.click('#catalogue')
  await page.click('#grid button:last-child')
  await before()
  // From inside a room, the way out leads back to the ramp.
  await page.click('#rooms')
  await page.click('#music-link')
  await page.click('#return-ramp')
  await check(()=>!spirale.walk.inside())
  console.log('ok totem')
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
