import * as T from 'three'
import {gallery, couple, type TourHooks, type Work} from './tour'
import type {Weather} from './weather'
import {rotunda} from './rotunda'
import {angle, bays, end, height, inner, outer, pitch, radius, sill, turn, type Bay} from './spiralPlan'
import {circulation} from './spiralWalk'
import type {RoomName} from './room'
import {rampWorks} from './rampWorks'

const V=T.Vector3, pi=Math.PI
const reduced=matchMedia('(prefers-reduced-motion:reduce)')
export type LocationState={room?:RoomName; level:number; inside:boolean; ride:boolean; busy:boolean; ground:boolean; top:boolean; descend:boolean}
type Hooks=TourHooks & {location:(state:LocationState,works:Work[])=>void}
const frame=()=>new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()))

// The stencil restricts the second sky and the artwork to the uncovered part of
// a real doorway. Each pass beyond a doorway starts from a clean depth there.
function portal(scene:T.Scene){
  const materials=new Set<T.Material>()
  scene.traverse(obj=>{
    if(obj instanceof T.Mesh)for(const m of [obj.material].flat())materials.add(m)
  })
  // Some materials serve several rooms: set them again at each pass.
  return (id:number)=>{
    for(const m of materials){
      m.stencilWrite=id>0
      m.stencilFunc=T.EqualStencilFunc
      m.stencilRef=id
    }
  }
}
function opening(b:Bay){
  const material=new T.MeshBasicMaterial({colorWrite:false,depthWrite:false,side:T.DoubleSide,
    stencilWrite:true,stencilRef:b.level,stencilZPass:T.ReplaceStencilOp})
  const mesh=new T.Mesh(new T.PlaneGeometry(b.door.width,b.door.height),material)
  mesh.rotation.y=b.a+pi/2
  mesh.position.copy(b.origin).y+=b.door.height/2
  mesh.updateMatrixWorld()
  const box=new T.Box3().setFromObject(mesh)
  // Once the opening is cut, push its depth back to infinity: exactly 1, as the sky lies there too.
  const wipe=new T.Mesh(mesh.geometry,new T.ShaderMaterial({side:T.DoubleSide,colorWrite:false,depthFunc:T.AlwaysDepth,
    stencilWrite:true,stencilFunc:T.EqualStencilFunc,
    vertexShader:'void main(){gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader:'void main(){gl_FragColor=vec4(0.);gl_FragDepth=1.;}'}))
  wipe.renderOrder=1
  mesh.add(wipe)
  const mask=new T.Scene()
  mask.add(mesh)
  return {box,mask,mesh,wipe}
}

export async function startSpiral(canvas:HTMLCanvasElement,hooks:Hooks,initial:Weather,withLift:boolean){
  const renderer=new T.WebGLRenderer({canvas,antialias:true,stencil:true,powerPreference:'high-performance'})
  renderer.shadowMap.enabled=true
  renderer.shadowMap.type=T.PCFShadowMap
  renderer.shadowMap.autoUpdate=false
  renderer.toneMapping=T.ACESFilmicToneMapping
  renderer.toneMappingExposure=1.02
  renderer.info.autoReset=false
  const compact=matchMedia('(pointer:coarse)').matches
  const camera=new T.PerspectiveCamera(75,1,.018,90)
  const view=camera.clone()
  camera.rotation.order='YXZ'
  let dirty=true,enabled=true,weather=initial,selected=-1
  function resize(){
    const w=canvas.clientWidth,h=canvas.clientHeight
    camera.aspect=w/h
    camera.fov=camera.aspect<.9?94:77
    camera.updateProjectionMatrix()
    renderer.setPixelRatio(Math.min(devicePixelRatio,compact?1.5:1.7,Math.sqrt(3200000/(w*h))))
    renderer.setSize(w,h,false)
    dirty=true
  }
  resize()
  const manager=T.DefaultLoadingManager
  const failed:string[]=[]
  let progress=0
  const loaded=new Promise<void>((resolve,reject)=>{
    manager.onError=url=>failed.push(url)
    manager.onProgress=(_,done,total)=>hooks.progress(progress=Math.max(progress,.05+.74*done/total))
    manager.onLoad=()=>failed.length?reject(Error(failed.join(', '))):resolve()
  })
  // Hold one item until dynamic imports have registered all dependent assets.
  manager.itemStart('rotunda')
  const building=rotunda(withLift)
  const [ramp,...rooms]=await Promise.all([rampWorks(renderer,compact,withLift),...bays.map(async b=>{
    const data=await fetch('/collection/'+(b.name==='sculpture'?'works':b.name)+'.json')
    if(!data.ok)throw Error(data.statusText)
    const works:Work[]=await data.json()
    if(b.name==='sculpture')works.unshift(couple)
    const local=camera.clone()
    const room=await gallery(b.name,renderer,local,works,b.door)
    // Check real frame and label extents, including the asymmetric label.
    for(const {frame,normal,base} of room.paintings){
      if(normal.dot(b.inward)<.99)continue
      const tangent=new V(normal.z,0,-normal.x)
      const offset=base.clone().sub(b.edge).dot(tangent)
      if(Math.abs(offset)<(frame.userData.width+b.door.width)/2+(offset<0?.219:0))
        throw Error('Ouverture devant '+frame.name)
    }
    return {...room,works,local,b,...opening(b)}
  })])
  building.scene.add(ramp.group)
  manager.itemEnd('rotunda')
  await loaded
  for(const [i,r] of rooms.entries()){
    renderer.toneMappingExposure=1.02
    r.finish(initial)
    r.local.position.copy(r.home().position)
    r.local.lookAt(r.home().target)
    // Prime the shadow map, textures and programs before releasing the splash.
    renderer.render(r.scene,r.local)
    r.scene.background=null
    hooks.progress(.79+.2*(i+1)/rooms.length)
    await frame()
  }
  ramp.prime(building.scene,camera)
  const maskRooms=rooms.map(r=>portal(r.scene)),maskHall=portal(building.scene)
  renderer.autoClear=false
  // The ramp is a collection beside the rooms. Its visit goes on past their openings.
  let current:typeof rooms[number]|undefined, last='', visiting=false
  function manual(){
    selected=-1
    visiting=false
    hooks.manual()
    dirty=true
  }

  const walk=circulation(camera,canvas,building,rooms,tap,manual)
  walk.shortcut()
  function locate(){
    const b=walk.inside()??(visiting?undefined:walk.atDoor())
    const state:LocationState={room:b?.name,level:walk.landing(),inside:!!walk.inside(),ride:walk.riding,busy:walk.locked,
      ground:walk.a<0,top:walk.a>=bays[bays.length-1].a-.18,descend:walk.a>=end-.2}
    const id=JSON.stringify(state)
    if(id===last)return
    last=id
    current=b?rooms[b.level-1]:undefined
    hooks.location(state,(current??ramp).works)
  }
  const frustum=new T.Frustum(),matrix=new T.Matrix4()
  const localRay=new T.Raycaster(),ray=new T.Raycaster(),coords=new T.Vector2()
  const visible=new Set<typeof rooms[number]>()
  function exposed(b:Bay){
    const p=view.position, d=b.depth(p)
    if(d>0)return false
    if(d>-.73)return true
    // Reject sight lines that cannot pass between the slab and its soffit.
    const ratio=(sill-outer)/-d
    if((Math.abs(b.span(p))-b.door.width/2)*ratio>b.door.width*(1-ratio))return false
    // Is any ray through the door high enough to clear this guard and
    // low enough to pass underneath the next turn? Test the two extremities
    // as well as the centre, on the last crossing of the inner cylinder.
    for(const z of [-b.door.width*.5,0,b.door.width*.5]){
      const x=b.origin.x-p.x, dz=z-p.z
      const A=x*x+dz*dz, B=p.x*x+p.z*dz
      const D=B*B-A*(p.x*p.x+p.z*p.z-(inner+.14)**2)
      const t=D>0?Math.max(0,(-B+Math.sqrt(D))/A):0
      const at=Math.atan2(-p.z-t*dz,p.x+t*x)
      const floor=height(b.a+Math.atan2(Math.sin(at-b.a),Math.cos(at-b.a)))
      const low=T.MathUtils.lerp(p.y,b.y,t)-floor
      const high=low+b.door.height*t
      if(high>(t>.001?.78:-.08) && low<2*pitch-.19)return true
    }
    return false
  }
  // What lies beyond a doorway cannot be nearer than the doorway. Starting the
  // depth range there keeps surfaces a millimetre apart distinct across the void.
  const ahead=new V(),corner=new V()
  function beyond(b:Bay,camera:T.PerspectiveCamera){
    view.getWorldDirection(ahead)
    let away=Infinity
    for(const up of [0,b.door.height])for(const side of [-.5,.5])
      away=Math.min(away,corner.copy(b.origin).setY(b.y+up).setZ(b.origin.z+side*b.door.width).sub(view.position).dot(ahead))
    camera.near=Math.max(view.near,away*.98)
    camera.updateProjectionMatrix()
  }
  const outside=view.clone()
  function drawHall(id=0,from?:Bay){
    maskHall(id)
    outside.copy(view)
    if(from)beyond(from,outside)
    renderer.render(building.scene,outside)
  }
  function drawRoom(r:typeof rooms[number],id=0){
    visible.add(r)
    maskRooms[r.b.level-1](id)
    r.local.copy(view)
    r.local.position.copy(r.b.local(view.position))
    r.local.rotation.y-=r.b.rot
    if(id)beyond(r.b,r.local)
    renderer.render(r.scene,r.local)
  }
  // Looking out of a room, the opposite galleries may be visible through
  // two successive openings. Reserve the high stencil bit for the first cut.
  const fromRoom=128
  function through(r:typeof rooms[number],id:number,camera:T.Camera,within=false){
    r.mesh.material.stencilFunc=within?T.EqualStencilFunc:T.AlwaysStencilFunc
    r.mesh.material.stencilFuncMask=within?fromRoom:255
    r.mesh.material.stencilRef=r.wipe.material.stencilRef=id
    renderer.render(r.mask,camera)
  }
  function opposite(inside:Bay){
    const p=view.position
    for(const r of rooms){
      const {b}=r
      if(Math.sign(b.origin.x)===Math.sign(inside.origin.x) || !frustum.intersectsBox(r.box))continue
      const t=(inside.origin.x-p.x)/(b.origin.x-p.x)
      if(Math.abs(p.z)*(1-t)>inside.door.width*.5+t*b.door.width*.5)continue
      if(T.MathUtils.lerp(p.y,b.y,t)>inside.y+inside.door.height ||
         T.MathUtils.lerp(p.y,b.y+b.door.height,t)<inside.y || !exposed(b))continue
      r.mesh.position.x=b.origin.x
      through(r,fromRoom+b.level,outside,true)
      drawRoom(r,fromRoom+b.level)
    }
  }
  function render(){
    locate()
    view.copy(camera)
    view.fov+=(camera.aspect<.9?4:7)*walk.opening()
    // Nobody comes within 23 cm of a surface, except when crossing the plane of a doorway.
    const tall=Math.tan(view.fov*pi/360), door=Math.min(...bays.map(b=>Math.abs(b.depth(camera.position))))
    view.near=T.MathUtils.clamp(.95*door/Math.hypot(1,tall,tall*view.aspect),camera.near,.06)
    view.updateProjectionMatrix()
    // Lean over the rail when looking down into the void. Feet remain on the
    // ramp and the eye stays above the solid cap, clear of the 1.07 m edge.
    const r=radius(camera.position)
    if(walk.a>0 && r>=inner+.60 && r<inner+1.32){
      const tilt=T.MathUtils.smoothstep(-camera.rotation.x,.1,.66)
      const face=T.MathUtils.smoothstep(Math.sin(camera.rotation.y-walk.a),.25,.88)
      const lean=.59*tilt*face*(1-T.MathUtils.smoothstep(r-inner,.61,1.32))
      view.position.x*=1-lean/r
      view.position.z*=1-lean/r
    }
    view.updateMatrixWorld()
    frustum.setFromProjectionMatrix(matrix.multiplyMatrices(view.projectionMatrix,view.matrixWorldInverse))
    visible.clear()
    building.lift?.reflect(renderer,weather,view.position,()=>{dirty=true})
    renderer.info.reset()
    renderer.clear(true,true,true)
    const inside=walk.inside()
    ramp.cull(view.position,frustum,inside)
    ramp.approach(view.position,()=>{dirty=true},visiting?selected:-1)
    if(inside)drawRoom(rooms[inside.level-1])
    else drawHall()
    for(const r of rooms){
      const {b,box,mesh}=r
      if(inside ? b!==inside : !exposed(b))continue
      if(!frustum.intersectsBox(box) && Math.abs(b.depth(camera.position))>.04)continue
      // Keep the aperture just beyond the near plane during the crossing.
      mesh.position.x=b.origin.x+Math.sign(b.origin.x)*(inside?-1:1)*Math.max(0,.032-Math.abs(b.depth(camera.position)))
      through(r,inside?fromRoom:b.level,view)
      if(inside){
        drawHall(fromRoom,inside)
        opposite(inside)
      }else drawRoom(r,b.level)
    }
    dirty=false
  }
  /** The label beside the frame, near enough to be aimed at. Its hit area is shared with the work. */
  const onCard=({uv,distance}:T.Intersection,width?:number)=>
    !!width && distance<5 && (uv!.x-.5)*(width+.29)+.104>width/2+.02
  function hit(x:number,y:number){
    const rect=canvas.getBoundingClientRect()
    coords.set(2*(x-rect.left)/rect.width-1,1-2*(y-rect.top)/rect.height)
    ray.setFromCamera(coords,view)
    const hall=ray.intersectObjects([building.base,building.climb,building.cuts,building.ledge,building.shell,...(building.lift?.platforms??[])],false)[0]
    for(const r of visible){
      const b=r.b
      if(walk.inside() && walk.inside()!==b)continue
      if(walk.inside()!==b){
        const door=ray.intersectObject(r.mesh,false)[0]
        if(!door || (hall && hall.distance<door.distance-.005))continue
      }
      localRay.setFromCamera(coords,r.local)
      const art=localRay.intersectObjects(r.hitBoxes,false)[0]
      const strings=r.cello?.hit(localRay)
      if(strings && (!art||strings.distance<art.distance))return {r,strings}
      if(art){
        const index=art.object.userData.i as number
        return {r,index,card:onCard(art,r.paintings[index-r.offset]?.frame.userData.width)}
      }
      const q=localRay.ray.intersectPlane(new T.Plane(new V(0,1,0),0),new V())
      if(q && Math.abs(q.x)<r.R.x && Math.abs(q.z)<r.R.z)return {r,point:b.world(q)}
      if(!walk.inside())return {r,point:b.world(b.edge.clone().addScaledVector(b.inward,1.25))}
    }
    const work=!walk.inside() && ray.intersectObjects(ramp.hitBoxes,false)[0]
    if(work && !(hall && hall.distance<work.distance-.06)){
      const i=work.object.userData.i as number
      return {work:i,card:onCard(work,ramp.places[i].w)}
    }
    const b=walk.inside()
    if(b && !ray.intersectObject(rooms[b.level-1].mesh,false).length)return {}
    return {hall}
  }
  function tap(x:number,y:number){
    if(walk.locked||walk.riding)return
    const {r,index,strings,point,hall,work,card}=hit(x,y)
    if(work!==undefined){
      if(visiting && work===selected)hooks.inspect()
      else{
        visiting=true
        locate()
        hooks.select(work)
        if(card)hooks.inspect()
      }
    }else if(r){
      if(point)walk.floor(r.b,point)
      else if(current!==r)walk.floor(r.b,r.b.world(r.b.edge.clone().addScaledVector(r.b.inward,1.5)))
      else if(strings && r.cello){
        manual()
        const {position,target}=r.cello.view
        if(camera.position.distanceTo(r.b.world(position))>.75){
          walk.enter(r.b,position,target,1.6)
          hooks.meet(1.6)
        }else if(strings.midi!==null){
          r.cello.press(strings.midi)
          hooks.key(strings.midi,(strings.midi-59)/90)
        }
      }else if(index!==undefined){
        if(index===selected)hooks.inspect()
        else{
          hooks.select(index)
          if(card)hooks.inspect()
        }
      }
    }else if(hall){
      const {object,point:q}=hall
      if(object===building.base)walk.groundTo(q)
      else if(object.userData.level && object.userData.level===walk.landing())walk.board(walk.landing())
      else if(object===building.climb || object===building.ledge || object===building.cuts){
        let a=angle(q)
        a+=turn*Math.round((q.y-height(a<0?a+turn:a))/(2*pitch))+(a<0?turn:0)
        walk.rampTo(a,object===building.ledge?inner+1:radius(q))
      }else if(selected>=0)manual()
    }
    dirty=true
  }
  canvas.addEventListener('pointermove',e=>{
    if(e.pointerType==='touch')return
    if(e.buttons){canvas.style.cursor='grabbing';return}
    const h=hit(e.clientX,e.clientY)
    canvas.style.cursor=h.strings||h.index!==undefined||h.work!==undefined?'pointer':h.point||h.hall && h.hall.object!==building.shell?'crosshair':'grab'
  })
  function go(i:number,snap=false){
    selected=i
    dirty=true
    visiting=!current&&i>=0
    if(i<0){walk.shortcut();return 0}
    if(!current){
      const {a,r,y}=ramp.pose(i,camera)
      return walk.visit(a,r,y,snap||reduced.matches)
    }
    const {position,target}=current.pose(i)
    const duration=snap||reduced.matches?0:Math.min(2.35,.78+camera.position.distanceTo(current.b.world(position))*.18)
    walk.enter(current.b,position,target,duration)
    return duration
  }
  let near=-1
  function listen(){
    if(!current?.cello)return
    const {x,z}=current.b.local(camera.position),{paintings,works}=current
    const i=paintings.findIndex(({base,normal},k)=>works[k].midi &&
      Math.abs((x-base.x)*normal.z-(z-base.z)*normal.x)<.42 && Math.abs((x-base.x)*normal.x+(z-base.z)*normal.z)<1.5)
    if(i!==near && i>=0 && selected<0)hooks.pass(works[i].midi!)
    near=i
  }

  let previous=performance.now(),force=false
  window.addEventListener('resize',()=>{
    resize()
    if(selected>=0)go(selected,true)
  })
  canvas.addEventListener('webglcontextrestored',()=>{
    building.lift?.invalidate()
    for(const room of rooms){
      renderer.shadowMap.needsUpdate=true
      renderer.render(room.scene,room.local)
    }
    dirty=true
  })
  function draw(now:number){
    requestAnimationFrame(draw)
    const dt=Math.min(.1,(now-previous)*.001)
    if(!walk.moving&&!force&&!dirty && dt<(compact?.032:.015))return
    previous=now
    const moving=walk.moving
    walk.update(dt)
    if(moving)listen()
    let active=false
    if(enabled)for(const r of rooms){
      const sky=r.weather.update(dt),strings=r.cello?.update(dt)
      if(sky||strings)active=true
    }
    if(moving||dirty||active||force){
      building.update(reduced.matches?0:dt,weather)
      ramp.update(weather)
      render()
    }
  }
  building.update(0,weather)
  ramp.update(weather)
  render()
  hooks.progress(1)
  requestAnimationFrame(draw)
  // Reproducible camera positions and whole-frame counters for the comparison run.
  if(new URLSearchParams(location.search).has('mesures')){
    Object.assign(window,{spirale:{camera,view,walk,rooms,ramp,building,visible,render,
      measure(value:boolean){force=value},
      stats:()=>({calls:renderer.info.render.calls,triangles:renderer.info.render.triangles,rooms:[...visible].map(r=>r.b.name),works:ramp.drawn,textures:renderer.info.memory.textures})}})
  }
  return {order:bays.map(b=>b.name),go,enable(value:boolean){enabled=value;walk.controls.setEnabled(value)},
    press(midi:number){current?.cello?.press(midi);dirty=true},
    studio:rooms.find(r=>r.installation)?.installation?.studio,
    setWeather(w:Weather){weather=w;for(const r of rooms)r.weather.set(w);dirty=true},
    shortcut(name:RoomName){walk.shortcut(bays.find(b=>b.name===name));dirty=true;locate()},
    climb(){walk.climb();dirty=true},
    unselect(){walk.stop();dirty=true},
    leave(){walk.leave();dirty=true},
    board(){walk.board(walk.landing());dirty=true},
    ride(k:number){walk.ride(k);dirty=true},
  }
}
