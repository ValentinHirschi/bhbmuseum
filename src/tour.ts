import * as T from 'three'
import { architecture, type Opening } from './architecture'
import { layout as hanging } from './layout'
import { createTree } from './tree'
import { createGarden, gravel } from './garden'
import { createParkChairs } from './parkChair'
import layout from './arrangement.json'
import gardenPlan from './garden-arrangement.json'
import { createFrame } from './frame'
import { createWalk, type Barrier } from './walk'
import { createWeather, type Weather } from './weather'
import { roomPlan, roomName, type RoomName } from './room'
import { sunThroughOculus } from './oculus'

const V=T.Vector3
export type Work = {
  code:string; title:string; year:string; id:number; medium:string; support:string; detail:string
  dimensions:string; width:number; height:number; ratio:number; kind:string
  /** Côté en mètres du papier numérisé pour un passe-partout rectangulaire. */
  matSize?:number
  /** Les gravures de la gamme jouent leur note. */
  note?:string; midi?:number
}
export const couple:Work={title:'Couple',year:'',id:0,code:'couple',kind:'Sculpture',
  medium:'Calcaire du Jura sculpté',support:'',detail:'',dimensions:'80 × 30 × 30 cm',width:.3,height:.8,ratio:.375}

function plant(scene:T.Scene, [gx,gz]:number[]):Barrier[]{
  const garden=createGarden()
  const maple=createTree()
  garden.position.set(gx,0,gz)
  maple.position.copy(garden.position)
  scene.add(garden,maple,...createParkChairs(layout.parkChairs))
  return [
    {minX:gx-gravel,maxX:gx+gravel,minZ:gz-gravel,maxZ:gz+gravel},
    ...layout.parkChairs.map(([x,z])=>({minX:x-.3,maxX:x+.3,minZ:z-.3,maxZ:z+.3}))
  ]
}

const compact = matchMedia('(pointer:coarse)').matches
const reduced = matchMedia('(prefers-reduced-motion:reduce)')
const asset = (name:string)=>'/collection/'+name+'.webp'

function shrink(map:T.Texture,limit:number){
  const image=map.image as HTMLImageElement|HTMLCanvasElement, scale=limit/Math.max(image.width,image.height)
  if(scale>=1)return
  const canvas=document.createElement('canvas')
  canvas.width=Math.round(image.width*scale)
  canvas.height=Math.round(image.height*scale)
  const ctx=canvas.getContext('2d')!
  ctx.imageSmoothingQuality='high'
  ctx.drawImage(image,0,0,canvas.width,canvas.height)
  map.image=canvas
  map.needsUpdate=true
}

export type TourHooks = {
  select:(i:number)=>void; inspect:()=>void; manual:()=>void; progress:(n:number)=>void
  /** Une corde du violoncelle, ou une gravure devant laquelle passe le visiteur. */
  key:(midi:number,pan:number)=>void; pass:(midi:number)=>void
  /** Le visiteur s'approche du violoncelle, qu'il atteint dans `seconds`. */
  meet:(seconds:number)=>void
}

/** All coordinates, including light probes, shadows and picks, stay local to the gallery. */
export async function gallery(roomName:RoomName, renderer:T.WebGLRenderer, camera:T.PerspectiveCamera,
  works:Work[], door?:Opening) {
  const scene=new T.Scene()
  const plan=roomPlan(roomName)
  const {room:R}=plan
  const {mount}=hanging(plan)
  const {buildRoom,illuminate}=architecture(plan,door)
  const sculptureRoom = roomName==='sculpture', musicRoom = roomName==='music', jewelRoom = roomName==='jewel'
  const home = () => {
    const portrait=camera.aspect<.94
    if(sculptureRoom) return {
      position:portrait?new V(1.06,1.57,2.76):new V(1.39,1.57,3.50),
      target:new V(0,1.35,0)
    }
    if(musicRoom) return portrait?
      {position:new V(-4,1.62,3.3),target:new V(-.5,1.2,-1.6)}:
      {position:new V(-4.3,1.62,3.5),target:new V(-.1,1.24,-1.6)}
    if(jewelRoom) return portrait?
      {position:new V(-2.62,1.6,2.62),target:new V(.35,1.12,-.9)}:
      {position:new V(-2.7,1.6,2.72),target:new V(.1,1.16,-.6)}
    const position = portrait ? new V(-5.25,1.58,-5.25) : new V(-4.3,1.58,-3.5)
    const target = portrait ? new V(-.65,1.72,5.9) : new V(.45,1.72,5.9)
    return {position,target}
  }
  const alternate=sculptureRoom?await import('./sculpture'):null
  const recital=musicRoom?await import('./music'):null
  const casket=jewelRoom?await import('./jewel'):null
  const surfaces=buildRoom(scene)
  const lights=illuminate(scene,compact || !!door)
  const weather=createWeather(scene,renderer,lights,()=>reduced.matches,plan)
  const installation=alternate?.install(scene,surfaces,plan)
  const cello=recital?.install(scene,surfaces,plan)
  const obstacles=(installation??cello??casket?.install(scene,surfaces,plan))?.obstacles??plant(scene,R.garden!)
  const offset=sculptureRoom?1:0
  const square=roomName==='garden'?gardenPlan.frame:casket?.frame
  // A phone holds the four rooms at once and shows a work about 420 pixels wide.
  const loader=new T.TextureLoader(), light=compact&&!!door
  const load=(name:string,limit:number)=>loader.load(asset(name),map=>{if(light)shrink(map,limit)})
  const paintings=works.slice(offset).map((work,i)=>{
    const map=load('wall-'+work.code,768)
    map.colorSpace=T.SRGBColorSpace
    map.anisotropy=8
    // Keep the photograph's native aspect ratio fitted to the recorded sheet.
    const w=Math.min(work.width,work.height*work.ratio),h=w/work.ratio
    const frame=createFrame(work,map,w,h,surfaces.oak,square,
      square||work.matSize?load('mat-'+work.code,512):undefined)
    if(light)shrink((frame.getObjectByName('Gallery label') as T.Mesh<T.BufferGeometry,T.MeshStandardMaterial>).material.map!,512)
    const {normal,base,angle}=mount(i)
    frame.position.copy(base).addScaledVector(normal,.001)
    frame.rotation.y=angle
    scene.add(frame)
    return {frame,normal,base}
  })
  // Test only the wall rectangles for interactive picking, never 15k leaves.
  const hitBoxes:T.Mesh[]=paintings.map(({frame,base,normal},i)=>{
    const w=frame.userData.width as number,h=frame.userData.height as number
    const hit=new T.Mesh(new T.PlaneGeometry(w+.29,h+.075))
    hit.rotation.copy(frame.rotation)
    hit.position.copy(base).addScaledVector(normal,.054).addScaledVector(new V(normal.z,0,-normal.x),.104)
    hit.updateMatrixWorld()
    hit.userData.i=i+offset
    return hit
  })
  if(installation)hitBoxes.push(...installation.hitBoxes)
  function pose(i:number) {
    let {position,target}=home()
    if(i>=0 && i<offset && installation){
      const pose=installation.approach(camera)
      target=pose.target
      position=pose.position
    } else if(i>=0){
      const {base,frame,normal}=paintings[i-offset]
      const fov=2*Math.tan(camera.fov*Math.PI/360)
      const depth=Math.max(frame.userData.height/.63,frame.userData.width/(camera.aspect*.72))/fov
      target=base.clone()
      position=base.clone().addScaledVector(normal,Math.min(depth+.06,jewelRoom?2.05:3.32))
    }
    return {position,target}
  }
  function finish(initial:Weather) {
    if(plan.softSun) sunThroughOculus(scene,lights.sun,plan)
    renderer.shadowMap.needsUpdate=true
    ;(installation??cello)?.reflect(renderer)
    weather.survey()
    weather.set(initial,true)
  }
  return {scene, R, home, hitBoxes, paintings, offset, obstacles, installation, cello, weather, pose, finish}
}

export async function startTour(canvas: HTMLCanvasElement, works: Work[], hooks:TourHooks, initial:Weather) {
  const renderer=new T.WebGLRenderer({canvas,antialias:true,powerPreference:'high-performance',alpha:false})
  renderer.shadowMap.enabled=true
  renderer.shadowMap.type=T.PCFShadowMap
  renderer.shadowMap.autoUpdate=false
  renderer.toneMapping=T.ACESFilmicToneMapping
  renderer.toneMappingExposure=1.02
  const camera = new T.PerspectiveCamera(58,1,.028,45)
  let selected=-1
  let dirty=true
  function resize(){
    const w=canvas.clientWidth, h=canvas.clientHeight
    camera.aspect=w/h
    camera.fov = T.MathUtils.clamp(2*Math.atan(1.005/Math.pow(camera.aspect, .98))*180/Math.PI, 47, 80)
    camera.updateProjectionMatrix()
    const pixelRatio = Math.min(devicePixelRatio,compact?1.65:2, Math.sqrt((compact?2100000:4200000)/(w*h)))
    renderer.setPixelRatio(pixelRatio)
    renderer.setSize(w,h,false)
    dirty=true
  }
  resize()
  const failed:string[] = []
  const loaded = new Promise<void>((resolve,reject)=>{
    T.DefaultLoadingManager.onProgress=(_,complete,total)=>hooks.progress(complete/total)
    T.DefaultLoadingManager.onError=url=>failed.push(url)
    T.DefaultLoadingManager.onLoad=()=>failed.length?reject(new Error('Textures: '+failed.join(', '))):resolve()
  })
  const {scene,R,home,hitBoxes,paintings,offset,obstacles,installation,cello,weather,pose,finish}=
    await gallery(roomName,renderer,camera,works)
  camera.position.copy(home().position)
  camera.lookAt(home().target)
  const ray=new T.Raycaster()
  const coords=new T.Vector2()
  const plane=new T.Plane(new V(0,1,0),0)
  function pick(x:number,y:number) {
    const rect=canvas.getBoundingClientRect()
    coords.set((x-rect.left)/rect.width*2-1,1-(y-rect.top)/rect.height*2)
    ray.setFromCamera(coords,camera)
    const frame=ray.intersectObjects(hitBoxes,false)[0]
    const strings=cello?.hit(ray)
    if(strings && !(frame && frame.distance<strings.distance)) return {strings}
    if(frame) return {index:frame.object.userData.i as number}
    const floor=ray.ray.intersectPlane(plane,new V())
    if(floor && Math.abs(floor.x)<R.x && Math.abs(floor.z)<R.z) return {floor}
    return {}
  }
  function onTap(x:number,y:number) {
    const {index,floor,strings}=pick(x,y)
    if(strings) {
      // De loin, on s'approche d'abord : les cordes seraient trop fines.
      if(!close()) approach()
      else if(strings.midi!==null) {
        cello!.press(strings.midi)
        hooks.key(strings.midi,(strings.midi-59)/90)
        dirty=true
      }
    } else if(index!==undefined) {
      if(selected===index) hooks.inspect()
      else hooks.select(index)
    } else if(floor) walk.walkTo(floor)
    else if(selected>=0) manual()
  }
  const close=()=>!!cello && camera.position.distanceTo(cello.view.position)<.75
  function approach() {
    if(selected>=0) manual()
    const {position,target}=cello!.view
    const seconds=reduced.matches?0:Math.min(2.35,.78+camera.position.distanceTo(position)*.18)
    walk.go(position,target,seconds)
    hooks.meet(seconds)
    dirty=true
  }
  function manual() {
    selected=-1
    hooks.manual()
  }
  const walk=createWalk(camera,canvas,{minX:-R.x,maxX:R.x,minZ:-R.z,maxZ:R.z},obstacles,onTap,manual)
  canvas.addEventListener('pointermove',(e)=>{
    if (e.pointerType==='touch') return
    const hit=pick(e.clientX,e.clientY)
    canvas.style.cursor = e.buttons?'grabbing':hit.strings?(close()&&hit.strings.midi===null?'grab':'pointer'):hit.index===selected?'zoom-in':hit.index!==undefined?'pointer':hit.floor?'crosshair':'grab'
  })
  function go(i:number,snap=false) {
    selected=i
    const {position,target}=pose(i)
    const distance=camera.position.distanceTo(position)
    const seconds=snap||reduced.matches?0:Math.min(2.35,.78+distance*.18)
    walk.go(position,target,seconds)
    dirty=true
    return seconds
  }
  // Longer la gamme à pied la joue dans l'ordre des pas.
  let near=-1
  function listen() {
    const {x,z}=camera.position
    const i=paintings.findIndex(({base,normal},k)=>works[k+offset].midi &&
      Math.abs((x-base.x)*normal.z-(z-base.z)*normal.x)<.42 && Math.abs((x-base.x)*normal.x+(z-base.z)*normal.z)<1.5)
    if(i!==near && i>=0 && selected<0) hooks.pass(works[i+offset].midi!)
    near=i
  }
  window.addEventListener('resize',()=>{
    resize()
    if(selected>=0) go(selected,true)
  })
  await loaded
  finish(initial)
  renderer.render(scene,camera)
  let previous=performance.now()
  let open=true
  function draw(now:number) {
    requestAnimationFrame(draw)
    const dt=Math.max(0,(now-previous)*.001)
    const moving=walk.moving()||dirty
    // Weather alone runs at up to 60 frames a second, or 30 on a phone.
    if(!moving && dt<(compact?.03:.014))return
    previous=now
    const active=open && weather.update(Math.min(.12,dt))
    const pressed=cello?.update(Math.min(.12,dt))
    if (moving||active||pressed) {
      walk.update(Math.min(.12,dt))
      if(moving) listen()
      renderer.render(scene,camera)
      dirty=false
    }
  }
  requestAnimationFrame(draw)
  canvas.addEventListener('webglcontextrestored',()=>{
    renderer.shadowMap.needsUpdate=true
    dirty=true
  })
  // The weather outside waits while a dialog covers the room.
  function enable(value:boolean){
    open=value
    walk.setEnabled(value)
  }
  function press(midi:number) {
    cello?.press(midi)
    dirty=true
  }
  return {go,enable,press,studio:installation?.studio,setWeather:(next:Weather)=>weather.set(next)}
}
