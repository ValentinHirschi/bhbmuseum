import type { Plan } from './room'
import * as T from 'three'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { createWoodwork } from './woodwork'
import { createChair } from './chair'
import layout from './arrangement.json'
import type { SurfaceSet } from './architecture'

const { side, height, yaw } = layout.plinth
const V = T.Vector3

function makePlinth() {
  const plinth=new T.Group()
  plinth.rotation.y=yaw
  const foot=new T.Mesh(new RoundedBoxGeometry(side-.045,.033,side-.045,1,.002),
    new T.MeshStandardMaterial({color:0x655c4f,roughness:.6}))
  foot.position.y=.0165
  const block=new T.Mesh(new RoundedBoxGeometry(side,height-.033,side,2,.003),
    new T.MeshStandardMaterial({color:0xf3f1eb,roughness:.77}))
  block.position.y=(height+.033)/2
  const c=document.createElement('canvas')
  c.width=640;c.height=300
  const ctx=c.getContext('2d')!
  ctx.fillStyle='#f8f6f0'
  ctx.fillRect(0,0,c.width,c.height)
  ctx.fillStyle='#26241e'
  ctx.font='500 63px Newsreader, Georgia, serif'
  ctx.fillText('Couple',42,100)
  ctx.font='34px "DM Sans", Arial'
  ctx.fillText('Coralie Hirschi',42,154)
  ctx.font='27px "DM Sans", Arial'
  ctx.fillText('Calcaire du Jura sculpté',42,220)
  ctx.fillText('80 × 30 × 30 cm',42,256)
  const texture=new T.CanvasTexture(c)
  texture.colorSpace=T.SRGBColorSpace
  texture.anisotropy=8
  const panel=new T.Mesh(new T.BoxGeometry(.206,.096,.004),new T.MeshStandardMaterial({map:texture}))
  panel.position.set(0,height-.165,side/2+.002)
  // Diffuse contact of the sculpture against the pale stone top.
  const n=128, rgba=new Uint8Array(n*n*4)
  for(let y=0;y<n;y++)for(let x=0;x<n;x++) {
    const d=Math.hypot(Math.max(0,Math.abs(x-n/2)-33),Math.max(0,Math.abs(y-n/2)-30))
    rgba[(x+n*y)*4+3]=Math.round(77*Math.exp(-d/9))
  }
  const shadow=new T.DataTexture(rgba,n,n)
  shadow.needsUpdate=true
  shadow.magFilter=T.LinearFilter
  const contact=new T.Mesh(new T.PlaneGeometry(.54,.54), new T.MeshBasicMaterial({
    map:shadow,transparent:true,depthWrite:false,toneMapped:false}))
  contact.rotation.x=-Math.PI/2
  contact.position.y=height+.00025
  plinth.add(foot,block,panel,contact)
  for (const m of [foot,block,panel]) m.castShadow=m.receiveShadow=true
  return plinth
}

// Use a separate light rig in the detail view. Geometry and material data
// come directly from the object on the plinth, including its true proportions.
function studio(model:T.Group,canvas:HTMLCanvasElement, showScale:(n:number)=>void) {
  const render=new T.WebGLRenderer({canvas,alpha:true,antialias:true})
  render.setPixelRatio(Math.min(devicePixelRatio,2))
  render.toneMapping=T.ACESFilmicToneMapping
  render.shadowMap.enabled=true
  render.shadowMap.type=T.PCFShadowMap
  render.shadowMap.autoUpdate=false
  render.shadowMap.needsUpdate=true
  const stage=new T.Scene()
  const subject=model.clone()
  subject.position.set(0,-.40,0)
  subject.rotation.y=0
  const main=new T.DirectionalLight(0xfff2db,2.85)
  main.position.set(1.7,2.1,2.3)
  main.castShadow=true
  main.shadow.mapSize.set(2048,2048)
  Object.assign(main.shadow.camera,{left:-.51,right:.51,top:.51,bottom:-.51,near:1,far:6})
  main.shadow.camera.updateProjectionMatrix()
  main.shadow.normalBias=.0006
  main.shadow.bias=-.0001
  main.shadow.radius=4
  const rim=new T.DirectionalLight(0xffe8c5,1.75)
  rim.position.set(-1,2,-1.7)
  stage.add(subject,main,main.target,rim,new T.HemisphereLight(0xf2f5ff,0xf3d2a5,.96))
  const cam=new T.PerspectiveCamera(31,1,.012,12)
  const control=new OrbitControls(cam,canvas)
  control.enableDamping=false
  control.zoomToCursor=false
  control.enablePan=true
  control.rotateSpeed=.82
  control.minPolarAngle=.17
  control.maxPolarAngle=Math.PI-.17
  let distance=1.8
  function paint(){
    if(!canvas.clientWidth)return
    render.render(stage,cam)
    showScale(distance/control.getDistance())
  }
  function reset() {
    if(!canvas.clientWidth)return
    cam.aspect=canvas.clientWidth/canvas.clientHeight
    cam.updateProjectionMatrix()
    render.setSize(canvas.clientWidth,canvas.clientHeight,false)
    distance=Math.max(1.88, .95/cam.aspect)
    control.maxDistance=distance
    control.minDistance=distance/6
    control.target.set(0,0,0)
    cam.position.set(-.12,.06,1).setLength(distance)
    control.update()
    paint()
  }
  control.addEventListener('change',paint)
  const observer=new ResizeObserver(reset)
  observer.observe(canvas)
  return {
    reset,
    zoomBy(factor:number) {
      cam.position.sub(control.target).multiplyScalar(1/factor).add(control.target)
      control.update()
    },
    rotate(delta:number){
      cam.position.sub(control.target).applyAxisAngle(new V(0,1,0),delta).add(control.target)
      control.update()
    }
  }
}

export function install(scene:T.Scene, surfaces:SurfaceSet, context:Plan) {
  scene.add(createWoodwork(surfaces.oak,surfaces.ceiling,context))
  const plinth=makePlinth()
  const sculpture=new T.Group()
  sculpture.name='Couple'
  sculpture.position.y=height
  sculpture.rotation.y=yaw
  new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).load('/sculpture/couple.glb',gltf=>{
    const work=gltf.scene
    const bounds = new T.Box3().setFromObject(work)
    const size=bounds.getSize(new V())
    const center=bounds.getCenter(new V())
    // The artist lists H × W × D as 80 × 30 × 30 cm.
    const scale=.8/size.y
    work.scale.multiplyScalar(scale)
    work.position.sub(new V(center.x,bounds.min.y,center.z).multiplyScalar(scale))
    work.traverse(mesh=>{
      if(mesh instanceof T.Mesh) mesh.castShadow=mesh.receiveShadow=true
    })
    sculpture.add(work)
  })
  scene.add(plinth,sculpture)

  const chairs=layout.chairs.map(([x,z,rotation])=>{
    const item=createChair()
    item.position.set(x,0,z)
    item.rotation.y=rotation
    scene.add(item)
    return item
  })
  const obstacles=[{minX:-.39,maxX:.39,minZ:-.39,maxZ:.39},...layout.chairs.map(([x,z])=>
    ({minX:x-.49,maxX:x+.49,minZ:z-.49,maxZ:z+.49}))]
  const hit=new T.Mesh(new T.BoxGeometry(.405,.85,.405))
  hit.position.set(0,height+.4,0)
  hit.userData.i=0
  hit.updateMatrixWorld()
  const baseHit=new T.Mesh(new T.BoxGeometry(side,height,side))
  baseHit.rotation.y=yaw
  baseHit.position.y=height/2
  baseHit.userData.i=0
  baseHit.updateMatrixWorld()
  function approach(camera:T.PerspectiveCamera) {
    const y=height+.37
    const target=new V(0,y,0)
    const fov=2*Math.tan(camera.fov*Math.PI/360)
    const depth=Math.max(1.05,Math.max(1.5,.68/camera.aspect)/fov+.1)
    const position=target.clone().add(new V(Math.sin(yaw)*depth,.1,Math.cos(yaw)*depth))
    return {target,position}
  }
  function reflect(renderer:T.WebGLRenderer) {
    // Capture the actual gallery for the steel tubes and leather. Only the
    // seating uses this probe, leaving the baked walls untouched.
    const probe=new T.WebGLCubeRenderTarget(256,{type:T.HalfFloatType})
    const cam=new T.CubeCamera(.08,30,probe)
    cam.position.set(.28,1.22,.85)
    cam.update(renderer,scene)
    const pmrem=new T.PMREMGenerator(renderer)
    const env=pmrem.fromCubemap(probe.texture)
    pmrem.dispose()
    probe.dispose()
    for(const c of chairs)c.traverse(mesh=>{
      if(mesh instanceof T.Mesh && mesh.material instanceof T.MeshStandardMaterial){
        const mat=mesh.material
        mat.envMap=env.texture
        if (mat.metalness>.5) {
          mat.color.set(0xa3a9b0)
          mat.envMapIntensity=.29
          mat.roughness=.105
        } else mat.envMapIntensity=.22
        mat.needsUpdate=true
      }
    })
  }
  return { obstacles,hitBoxes:[hit,baseHit],approach,reflect,
    studio:(canvas:HTMLCanvasElement,onScale:(n:number)=>void)=>studio(sculpture,canvas,onScale) }
}
