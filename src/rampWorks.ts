import * as T from 'three'
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js'
import arrangement from './ramp-arrangement.json'
import {createFrame} from './frame'
import {createSurfaces} from './surfaces'
import {aimSpots,dimSpots,fixtures,lampOver,spotUniforms,type Place} from './spiralSpots'
import {bays,end,height,inner,outer,pitch,polar,radius,turn,type Bay} from './spiralPlan'
import type {Work} from './tour'
import type {Weather} from './weather'

const V=T.Vector3, pi=Math.PI
const asset=(name:string)=>'/collection/'+name+'.webp'
/** Height of the works' centre over the floor beneath it. */
const centre=1.55
/** Works sharing one atlas and one draw per material. */
const batch=3
const doorway=(k:number)=>k===0||k*pi>=end?0:Math.asin((bays[k-1]?.door.width??2.4)/2/outer)

// The hollow of the wall against the flat back of a frame, x metres from its centre.
const back=(w:number)=>Math.sqrt(outer**2-(w/2)**2)
const hollow=(w:number,x:number)=>back(w)-Math.sqrt(outer**2-x*x)

/** One suite per half turn, with the same bare wall between all its frames and beside the openings. */
function arrange(sizes:{w:number;h:number;depth:number;label:number}[]):Place[]{
  let first=0
  return arrangement.flatMap(({works},k)=>{
    const suite=sizes.slice(first,first+=works.length)
    const from=(k*pi+doorway(k))*outer, to=((k+1)*pi-doorway(k+1))*outer
    const space=(to-from-suite.reduce((sum,{w})=>sum+w,0))/(works.length+1)
    // The label hangs on the side of the visitor who is climbing.
    if(space<Math.max(...suite.map(s=>s.label))+.6)throw Error('Suite trop longue')
    let x=from
    return suite.map(({w,h,depth})=>{
      const a=(x+space+w/2)/outer
      x+=space+w
      return {a,y:height(a)+centre,w,h,depth}
    })
  })
}

// Past a few metres the lips and bevels are finer than a pixel: melt them into the face.
const melt=(from:string,to:string)=>`smoothstep(${from},${to},distance(cameraPosition,position))`
/** The oak of the frames, lit by each work's own lamp and by the daylight of the void. */
function lit(oak:T.MeshStandardMaterial,day:T.IUniform<number>,lamp:T.IUniform<number>){
  oak.customProgramCacheKey=()=>'ramp-frame'
  oak.onBeforeCompile=shader=>{
    Object.assign(shader.uniforms,{day,lamp})
    shader.vertexShader='attribute vec3 source;\nvarying vec3 vSource;\n'+shader.vertexShader
      .replace('#include <beginnormal_vertex>',`#include <beginnormal_vertex>
        objectNormal=normalize(mix(objectNormal,vec3(-normalize(position.xz),0.).xzy,${melt('4.5','12.')}));`)
      .replace('#include <project_vertex>','#include <project_vertex>\nvSource=(viewMatrix*vec4(source,1.)).xyz;')
    const begin=T.ShaderChunk.lights_fragment_begin
      .replace(/#if \( NUM_SUN_LIGHTS > 0 \|\|[^\n]*/,'#if 1')
      .replace('( NUM_DIR_LIGHTS > 0 )','( 0 > 0 )')
      .replace('( NUM_HEMI_LIGHTS > 0 )','( 0 > 0 )')
      .replace('#if defined( RE_IndirectDiffuse )',`
        directLight.direction=normalize(vSource-geometryPosition);
        directLight.color=vec3(1.,.93,.83)*(3.6+lamp);
        directLight.visible=true;
        RE_Direct(directLight,geometryPosition,geometryNormal,geometryViewDir,geometryClearcoatNormal,material,reflectedLight);
        #if defined( RE_IndirectDiffuse )`)
      .replace('getAmbientLightIrradiance( ambientLightColor )',
        'vec3(.96,.98,1.)*day*(1.25+.35*(viewMatrix*vec4(0.,1.,0.,0.)).xyz.y*geometryNormal.y)')
    shader.fragmentShader='varying vec3 vSource;\nuniform float day,lamp;\n'+
      shader.fragmentShader.replace('#include <lights_fragment_begin>',begin)
  }
  return oak
}

/** The contact shadow, laid on the curve of the wall and softer where the frame stands further off. */
function contact(w:number,h:number,depth:number,x0:number,y0:number,flat:number,strength=1){
  const xs=[-w/2-depth*1.75,...Array.from({length:13},(_,i)=>w*(i/12-.5)),w/2+depth*1.75]
  const g=new T.PlaneGeometry(1,1,xs.length-1,3)
  const {position,uv}=g.attributes
  for(let i=0;i<position.count;i++){
    const j=i%xs.length,row=Math.floor(i/xs.length),x=xs[j]
    const gap=Math.max(0,(w*w/4-x*x)/(2*outer)), r=(depth+gap)*1.75
    position.setXYZ(i,x0+x,y0+(row<2?h/2:-h/2)+[r,0,0,-r][row]-r*.055,hollow(flat,x0+x)+.0022)
    // A thin card starts further out in the falloff than a frame.
    const rim=(n:number)=>n<=0?0:n>=1?1:T.MathUtils.lerp(.5+(n-.5)*1.32,n,strength)
    uv.setXY(i,rim(j===0?0:j===xs.length-1?1:1/3+(j-1)/36),rim(1-row/3))
  }
  // Nothing behind the object itself.
  const at=g.index!
  g.setIndex(Array.from(at.array).filter((_,i)=>{
    const cell=Math.floor(i/6)
    return !(Math.floor(cell/(xs.length-1))===1 && cell%(xs.length-1)>0 && cell%(xs.length-1)<xs.length-2)
  }))
  return g
}

export async function rampWorks(renderer:T.WebGLRenderer,compact:boolean,withLift:boolean){
  const response=await fetch('/collection/ramp.json')
  if(!response.ok)throw Error(response.statusText)
  const list:Work[]=await response.json()
  const works=arrangement.flatMap(s=>s.works).map(code=>{
    const work=list.find(w=>w.code===code)
    if(!work)throw Error('Œuvre absente : '+code)
    return work
  })
  const day={value:1}
  const oak=lit(createSurfaces().oak,day,spotUniforms().lamp)
  const images=new T.ImageLoader(),files=new T.FileLoader().setResponseType('blob')
  // The same frame as in the rooms. Its parts are then gathered, a few works at a time.
  const blank=new T.Texture()
  const frames=works.map(work=>{
    const w=Math.min(work.width,work.height*work.ratio)
    return createFrame(work,blank,w,w/work.ratio,oak,undefined,blank)
  })
  const part=(frame:T.Group,name:string)=>frame.getObjectByName(name) as T.Mesh<T.BufferGeometry,T.MeshBasicMaterial>
  const sizes=frames.map(frame=>{
    const {width:w,height:h}=frame.userData as {width:number;height:number}
    const g=part(frame,'Moulding').geometry
    g.computeBoundingBox()
    return {w,h,depth:g.boundingBox!.max.z,label:part(frame,'Gallery label').position.x-w/2+.08}
  })
  const places=arrange(sizes)
  aimSpots(places)
  const group=new T.Group()
  group.name='Œuvres de la rampe'
  group.add(...fixtures(places))

  // The atlas of a few works: prints on the first row, then labels, then the papers of the mounts.
  const scale=compact?.75:1, pad=8, tile=456, row=[0,tile,tile+264], sheetSize=212
  const [W,H]=[tile*batch,tile+264+sheetSize+2*pad]
  const shadow=part(frames[0],'Wall contact').material.clone()
  Object.assign(shadow,{polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-4})
  const hitBoxes:T.Mesh[]=[]
  const white=new T.DataTexture(new Uint8Array(4).fill(255),1,1)
  white.colorSpace=T.SRGBColorSpace
  white.needsUpdate=true
  const near:{mesh:T.Mesh<T.BufferGeometry,T.MeshBasicMaterial>;blob?:Blob;state:0|1|2}[]=[]
  const groups=await Promise.all(Array.from({length:Math.ceil(works.length/batch)},async (_,g)=>{
    const members=works.slice(g*batch,(g+1)*batch).map((work,j)=>({work,j,i:g*batch+j}))
    const canvas=document.createElement('canvas')
    canvas.width=W*scale
    canvas.height=H*scale
    const ctx=canvas.getContext('2d')!
    ctx.scale(scale,scale)
    ctx.imageSmoothingQuality='high'
    // The edge pixels run on around each image, so that mipmaps stay clean.
    function place(image:CanvasImageSource,sw:number,sh:number,x:number,y:number,w:number,h:number){
      ctx.drawImage(image,0,0,sw,sh,x,y,w+2*pad,h+2*pad)
      ctx.drawImage(image,0,0,sw,1,x+pad,y,w,pad)
      ctx.drawImage(image,0,sh-1,sw,1,x+pad,y+pad+h,w,pad)
      ctx.drawImage(image,0,0,1,sh,x,y+pad,pad,h)
      ctx.drawImage(image,sw-1,0,1,sh,x+pad+w,y+pad,pad,h)
      ctx.drawImage(image,0,0,sw,sh,x+pad,y+pad,w,h)
      return (g:T.BufferGeometry)=>{
        const {uv}=g.attributes
        for(let i=0;i<uv.count;i++)uv.setXY(i,(x+pad+uv.getX(i)*w)/W,1-(y+pad+(1-uv.getY(i))*h)/H)
        return g
      }
    }
    const atlas=new T.CanvasTexture(canvas)
    atlas.colorSpace=T.SRGBColorSpace
    atlas.anisotropy=8
    const paper=new T.MeshBasicMaterial({map:atlas,vertexColors:true,toneMapped:false})
    paper.onBeforeCompile=shader=>{
      shader.vertexShader=shader.vertexShader.replace('#include <color_vertex>',
        `#include <color_vertex>\nvColor.rgb=mix(vColor.rgb,vec3(1.),${melt('2.2','6.')});`)
    }
    const wood:T.BufferGeometry[]=[],prints:T.BufferGeometry[]=[],shades:T.BufferGeometry[]=[]
    await Promise.all(members.map(async ({work,j,i})=>{
      const [thumb,sheet,blob]=await Promise.all([images.loadAsync(asset('thumb-'+work.code)),images.loadAsync(asset('mat-'+work.code)),
        // Close to a work, its print comes from the larger image. Phones never show more than the small one.
        compact?undefined:files.loadAsync(asset('wall-'+work.code)) as Promise<unknown> as Promise<Blob>])
      const frame=frames[i], place3=places[i], {a,y,w,h,depth}=place3
      frame.position.copy(polar(a,back(w)-.001,y))
      frame.rotation.y=a-pi/2
      const [moulding,mount,print,label]=['Moulding','Passe-partout','Artwork','Gallery label'].map(name=>part(frame,name))
      const x=label.position.x
      label.position.z=hollow(w,x)+.0025
      label.rotation.y=-Math.asin(x/outer)
      frame.updateMatrixWorld()
      // The frame's lip shades the paper on the side of the lamp.
      const tone=mount.geometry.attributes.color
      for(let v=0;v<48;v++){
        const side=(v>>2)%4,c=tone.getX(v)
        const s=side===2?c**1.7:side===0?1-(1-c)*.45:c
        tone.setXYZ(v,s,s,s)
      }
      place(sheet,sheet.width,sheet.height,j*(sheetSize+2*pad),row[2],sheetSize,sheetSize)(mount.geometry)
      const zoom=440/Math.max(thumb.width,thumb.height)
      const whole=print.geometry.clone()
      place(thumb,thumb.width,thumb.height,j*tile,row[0],Math.round(thumb.width*zoom),Math.round(thumb.height*zoom))(print.geometry)
      const card=(label.material.map as T.CanvasTexture).image as HTMLCanvasElement
      place(card,card.width,card.height,j*tile,row[1],440,247)(label.geometry)
      for(const [mesh,edge] of [[print,0],[label,1]] as const){
        const {normal}=mesh.geometry.attributes
        const c=Array.from({length:normal.count},(_,k)=>edge?.9+.1*normal.getY(k)-(normal.getZ(k)>.5?0:.1):1)
        mesh.geometry.setAttribute('color',new T.Float32BufferAttribute(c.flatMap(n=>[n,n*(edge?.99:1),n*(edge?.965:1)]),3))
      }
      for(const mesh of [mount,print,label]){
        mesh.geometry.deleteAttribute('normal')
        prints[i%batch*3+[mount,print,label].indexOf(mesh)]=mesh.geometry.applyMatrix4(mesh.matrixWorld)
      }
      const {r,y:top}=lampOver(place3), source=polar(a,r,top).toArray()
      const timber=moulding.geometry.applyMatrix4(moulding.matrixWorld)
      timber.setAttribute('source',new T.Float32BufferAttribute(Array.from({length:timber.attributes.position.count},()=>source).flat(),3))
      wood.push(timber)
      shades.push(...[contact(w,h,depth,0,0,w),contact(.154,.0866,.005,x,label.position.y,w,0)].map(s=>s.applyMatrix4(frame.matrixWorld)))
      const sharp=new T.Mesh(whole.applyMatrix4(print.matrixWorld),
        new T.MeshBasicMaterial({map:white,toneMapped:false,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-2}))
      sharp.visible=false
      near[i]={mesh:sharp,blob,state:0}
      const hit=new T.Mesh(new T.PlaneGeometry(w+.29,h+.075))
      hit.position.copy(polar(a,back(w)-.054,y))
      hit.rotation.y=a-pi/2
      hit.translateX(.104)
      hit.updateMatrixWorld()
      hit.userData.i=i
      hitBoxes[i]=hit
    }))
    const meshes=[new T.Mesh(mergeGeometries(wood),oak),new T.Mesh(mergeGeometries(prints),paper),new T.Mesh(mergeGeometries(shades),shadow)]
    for(const mesh of meshes)mesh.frustumCulled=false
    group.add(...meshes)
    return {meshes,atlas,members:members.map(m=>m.i)}
  }))
  for(const n of near)group.add(n.mesh)

  // Is there a clear line from the eye, over the guards and between the floors?
  const q=new V()
  function solid(p:T.Vector3){
    const r=radius(p)
    if(r<inner-.1||r>outer)return false
    let a=Math.atan2(-p.z,p.x)
    if(a<0)a+=turn
    const base=height(a),k=Math.floor((p.y-base+.43)/(2*pitch)),up=p.y-base-k*2*pitch
    a+=k*turn
    if(a<0||a>end)return false
    return up<-.03 || r<inner+.3 && up<1.03 && !(withLift && Math.abs(a-Math.round(a/pi)*pi)<.14)
  }
  function clear(eye:T.Vector3,p:T.Vector3,inside?:Bay){
    if(inside){
      const t=(inside.origin.x-eye.x)/(p.x-eye.x)
      q.lerpVectors(eye,p,t)
      if(t<0||t>1||Math.abs(q.z)>inside.door.width/2||q.y<inside.y||q.y>inside.y+inside.door.height)return false
    }
    // Both crossings of the guard, then the floors in between.
    const dx=p.x-eye.x,dz=p.z-eye.z,A=dx*dx+dz*dz,B=eye.x*dx+eye.z*dz
    const D=B*B-A*(eye.x**2+eye.z**2-(inner+.05)**2)
    if(D>0)for(const s of [-1,1]){
      const t=(-B+s*Math.sqrt(D))/A
      if(t>0&&t<1&&solid(q.lerpVectors(eye,p,t)))return false
    }
    for(let i=1;i<24;i++)if(solid(q.lerpVectors(eye,p,i/24)))return false
    return true
  }
  const probes=places.map(({a,y,w,h})=>{
    const at=(s:number,t:number)=>polar(a+s*w/2/outer,outer-.06,y+t*h/2)
    return {sphere:new T.Sphere(polar(a,outer,y),Math.hypot(w/2+.25,h/2)),points:[at(0,0),at(-1,1),at(1,1),at(-1,-1),at(1,-1)]}
  })
  let drawn=0
  /** Leave out the works hidden by the building, or behind the visitor. */
  function cull(eye:T.Vector3,frustum:T.Frustum,inside?:Bay){
    drawn=0
    for(const {meshes,members} of groups){
      const seen=members.some(i=>frustum.intersectsSphere(probes[i].sphere) && probes[i].points.some(p=>clear(eye,p,inside)))
      if(seen)drawn+=members.length
      for(const mesh of meshes)mesh.visible=seen
      for(const i of members)near[i].mesh.visible=seen&&near[i].state===2
    }
  }

  /** Keep the large prints on the GPU only around the visitor, and around the next stop. */
  function approach(eye:T.Vector3,ready:()=>void,goal=-1){
    if(compact)return
    for(const [i,item] of near.entries()){
      const d=Math.min(eye.distanceTo(probes[i].sphere.center),goal<0?Infinity:probes[goal].sphere.center.distanceTo(probes[i].sphere.center))
      if(d<6.5 && !item.state){
        item.state=1
        createImageBitmap(item.blob!,{imageOrientation:'flipY',colorSpaceConversion:'none',premultiplyAlpha:'none'}).then(bitmap=>{
          const map=new T.Texture(bitmap)
          map.colorSpace=T.SRGBColorSpace
          map.flipY=false
          map.anisotropy=8
          map.needsUpdate=true
          renderer.initTexture(map)
          item.mesh.material.map=map
          item.state=2
          ready()
        }).catch(()=>{item.state=0})
      }else if(d>10 && item.state===2){
        const map=item.mesh.material.map!
        item.mesh.material.map=white
        map.dispose()
        ;(map.image as ImageBitmap).close()
        item.state=0
        item.mesh.visible=false
      }
    }
  }
  function update(w:Weather){
    const storm=Number(w.kind==='storm'),cover=storm||Number(w.kind==='snow')||w.cover
    day.value=1-.18*cover-.58*storm
    dimSpots(day.value)
  }
  /** Where to stand, square to the work, at the same distance as in the rooms. */
  function pose(i:number,camera:T.PerspectiveCamera){
    const {a,y,w,h}=places[i]
    const fov=2*Math.tan(camera.fov*pi/360)
    const depth=Math.max(h/.63,w/(camera.aspect*.72))/fov
    return {a,r:Math.max(inner+.62,back(w)-Math.min(depth+.06,3.32)),y}
  }
  return {group,works,places,hitBoxes,cull,approach,update,pose,
    prime(scene:T.Scene,camera:T.Camera){
      for(const {atlas} of groups)renderer.initTexture(atlas)
      renderer.compile(scene,camera)
    },
    near:(i:number)=>groups[Math.floor(i/batch)].meshes[0].visible,
    get drawn(){return drawn}}
}
export type RampWorks=Awaited<ReturnType<typeof rampWorks>>
