import * as T from 'three'
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js'
import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js'
import {bays,inner,pitch} from './spiralPlan'
import {finishes} from './spiralGlass'
import {atlas,column,floorRow,rows} from './spiralLight'
import type {Weather} from './weather'

export const jamb=1.25, deck=.95
const top=bays.length*pitch+2.79
const halfDepth=1.13, door=1.115, wall=.99
const signs=[-1,1]

// A small backlit touch plate. Redraw just when the floor indicator changes.
function controls(cabin:T.Group){
  const canvas=document.createElement('canvas')
  canvas.width=160
  canvas.height=768
  const ctx=canvas.getContext('2d')!
  const map=new T.CanvasTexture(canvas)
  map.colorSpace=T.SRGBColorSpace
  const panel=new T.Mesh(new T.PlaneGeometry(.096,.461),new T.MeshBasicMaterial({map,toneMapped:false}))
  panel.rotation.y=Math.PI
  panel.position.set(.69,1.322,.955)
  cabin.add(panel)
  let previous=-1
  return (floor:number)=>{
    if(previous===floor)return
    previous=floor
    const gradient=ctx.createLinearGradient(0,0,160,768)
    gradient.addColorStop(0,'#4b5153')
    gradient.addColorStop(.44,'#26292a')
    gradient.addColorStop(1,'#121619')
    ctx.fillStyle=gradient
    ctx.fillRect(0,0,160,768)
    ctx.textAlign='center'
    ctx.textBaseline='middle'
    ctx.font='62px sans-serif'
    ctx.fillStyle='#fff9eb'
    ctx.fillText(String(floor),80,80)
    for(let i=0;i<=bays.length;i++){
      const y=684-i*118, active=i===floor
      ctx.beginPath()
      ctx.arc(80,y,40,0,2*Math.PI)
      ctx.lineWidth=active?4:2
      ctx.strokeStyle=active?'#fff4cf':'#afb2b0'
      ctx.shadowBlur=active?13:0
      ctx.shadowColor='#fff5c8'
      ctx.stroke()
      ctx.font='36px sans-serif'
      ctx.fillText(String(i),80,y+2)
      ctx.shadowBlur=0
    }
    map.needsUpdate=true
  }
}

function describe(g:T.BufferGeometry,x:number,y:number,z:number,gate=false){
  const part=new T.BufferAttribute(new Float32Array(4*g.attributes.position.count),4)
  for(let i=0;i<part.count;i++)part.setXYZW(i,x,y,z,Number(gate))
  g.setAttribute('part',part)
  return g
}

export function elevator(scene:T.Scene){
  const structure=new T.Group(),cabin=new T.Group()
  const ropes=new T.Group(),weight=new T.Group(),returnLine=new T.Group()
  scene.add(structure)
  structure.add(cabin,ropes,weight,returnLine)
  const {glass,steel,stone,ride,capture,invalidate}=finishes(scene,structure)
  const display=controls(cabin)
  const platforms:T.Mesh[]=[]
  const metal=new Map<T.Group,T.BufferGeometry[]>()
  // Positive for turned steel, negative for a fine line of this width in metres.
  function add(parent:T.Group,g:T.BufferGeometry,tone:number,axis:number,gate=false,feature=0){
    if(!metal.has(parent))metal.set(parent,[])
    metal.get(parent)!.push(describe(g.index?g.toNonIndexed():g,tone,axis,feature,gate))
  }
  function bar(parent:T.Group,x:number,y:number,z:number,w:number,h:number,d:number,tone=1,r=.002,gate=false,lineWidth=0){
    const g=r?new RoundedBoxGeometry(w,h,d,1,r):new T.BoxGeometry(w,h,d)
    add(parent,g.translate(x,y,z),tone,w>h && w>d?0:h>d?1:2,gate,-lineWidth)
  }
  function pin(parent:T.Group,x:number,y:number,z:number,r:number,length:number,axis:number,tone=1,sides=16){
    const g=new T.CylinderGeometry(r,r,length,sides)
    if(axis===0)g.rotateZ(Math.PI/2)
    if(axis===2)g.rotateX(Math.PI/2)
    add(parent,g.translate(x,y,z),tone,axis)
  }

  // All coplanar panes form a single draw. The two bridges on each side
  // are entirely outside the shaft, which in turn encloses the car.
  const planes=new Map<string,{parent:T.Group; pieces:T.BufferGeometry[]; order:(eye:T.Vector3)=>number}>()
  function pane(parent:T.Group,x:number,y:number,z:number,w:number,h:number,d:number,gate=false){
    const across=w>d,normal=across?z:x,sign=Math.sign(normal)
    const wing=Math.abs(x)>jamb?Math.sign(x):0
    const key=[wing,across,normal].join('/')
    if(!planes.has(key)){
      const order=(eye:T.Vector3)=>{
        const front=sign*(across?eye.z:eye.x)>Math.abs(normal)
        if(wing)return (wing*eye.x>jamb?8:1)+Number(front)
        if(parent===cabin)return front?5:4
        return front?6:3
      }
      planes.set(key,{parent,pieces:[],order})
    }
    const g=new T.BoxGeometry(w,h,d),thickness=Math.min(w,d)
    describe(g,Math.max(w,d),h,thickness,gate)
    for(let i=0;i<g.attributes.position.count;i++){
      // UVs on horizontal cuts run across the thickness in V.
      const {normal,part,uv}=g.attributes
      if(Math.abs(across?normal.getZ(i):normal.getX(i))>.5)continue
      if(across && normal.getY(i))uv.setXY(i,uv.getY(i),uv.getX(i))
      part.setXYZ(i,thickness,normal.getY(i)?Math.max(w,d):h,-thickness)
    }
    planes.get(key)!.pieces.push(g.translate(x,y,z))
  }

  // A single turned fitting, repeated at each four-way intersection.
  const socket=new T.Group()
  pin(socket,0,0,-.018,.014,.054,2,.82)
  pin(socket,0,0,-.01,.022,.006,2,.75,20)
  pin(socket,0,0,.008,.027,.0025,2,.29,24)
  const cap=new T.CylinderGeometry(.022,.025,.005,32).rotateX(Math.PI/2)
  add(socket,cap.translate(0,0,.012),1.06,2,false,1)
  pin(socket,0,0,.015,.007,.0013,2,.44)
  pin(socket,0,0,.016,.0055,.0013,2,1.05)
  pin(socket,0,0,.0168,.003,.001,2,.16,6)
  const bolts=new T.InstancedMesh(mergeGeometries(metal.get(socket)!),steel,(1+bays.length)*8)
  metal.delete(socket)
  structure.add(bolts)
  let bolt=0

  for(const s of signs){
    for(const t of signs){
      bar(structure,s*jamb,top/2,t*halfDepth,.068,top,.068,1,.009)
      bar(structure,s*jamb,.06,t*halfDepth,.085,.12,.085,.83,.005)
      bar(cabin,s*door,1.18,t*wall,.041,2.36,.043,.99,.006)
    }
    // Paired T guides between the cabin and the central glass joint.
    bar(structure,0,top/2,s*1.075,.068,top,.014,.74)
    bar(structure,0,top/2,s*1.044,.014,top,.05,1)
    for(const y of [.18,2.28])bar(cabin,0,y,s*1.016,.114,.103,.055,.59,.004)
    pane(cabin,0,1.19,s*wall,2.21,2.29,.012)
    bar(cabin,0,.055,s*wall,2.23,.109,.035,.95)
    bar(cabin,0,.114,s*wall,2.23,.009,.023,.52,.001)
    pin(cabin,0,.934,s*.901,.018,2.08,0,1.04,28)
    for(const x of [-.88,.88]){
      pin(cabin,x,.911,s*.94,.009,.085,2)
      pin(cabin,x,.911,s*.977,.024,.009,2,.9)
      pin(cabin,x,.915,s*.901,.009,.031,1)
    }
    bar(cabin,0,2.317,s*.982,2.24,.074,.05,.95)
    bar(cabin,s*1.103,2.317,0,.055,.074,1.98,.95)
  }
  // Flush base, recessed pit and a shallow, lipped machinery cover.
  bar(structure,0,.002,0,2.49,.003,2.26,.34,0)
  for(const s of signs){
    bar(structure,s*.562,.004,0,1.113,.002,2.06,.49,0)
    bar(structure,0,.017,s*1.07,.24,.026,.091,.65)
  }
  bar(structure,0,top-.032,0,2.5,.073,2.25,.68,.009)
  bar(structure,0,top+.011,0,2.55,.024,2.305,.35,.005)
  bar(structure,0,top+.046,0,2.597,.048,2.36,1.09,.013)
  for(const s of signs){
    bar(structure,s*.47,top+.071,0,.006,.003,2.27,.66,0)
    bar(structure,0,top+.071,s*1.025,2.32,.003,.006,.66,0)
  }
  for(const x of [-.038,.038]){
    pin(ropes,x,.5,-.59,.005,1,1,.61,8)
    pin(cabin,x,2.51,-.59,.012,.083,1,.72)
  }
  bar(cabin,0,2.485,-.59,.195,.041,.072,.85)
  // The return and narrow balance weight run inside the rear corner rail.
  for(const s of signs)bar(structure,-.965+s*.109,top/2,-1.076,.014,top,.035,.73)
  pin(returnLine,-.965,.5,-1.076,.006,1,1,.61,8)
  bar(weight,-.965,0,-1.076,.21,2.14,.061,.84,.006)
  for(const s of signs)bar(weight,-.965,s*1.065,-1.076,.229,.046,.068,.59)
  bar(cabin,0,-.074,0,2.303,.132,2.065,.92,.014)
  bar(cabin,0,-.14,0,2.234,.015,2.005,.49)
  bar(cabin,0,2.405,0,2.285,.105,2.053,1,.012)
  bar(cabin,0,2.462,0,2.217,.018,1.994,.68,.005)
  bar(cabin,0,2.345,0,2.048,.023,1.77,.64,.009)
  bar(cabin,0,2.332,0,2.004,.012,1.724,2,.006)
  bar(cabin,.69,1.322,.971,.128,.5,.03,.89,.008)
  for(const y of [1.12,1.52])pin(cabin,.69,y,.991,.013,.021,2,.76)
  const floor=new T.Mesh(describe(new T.BoxGeometry(2.145,.024,1.94),0,0,0),stone)
  floor.position.y=-.011
  cabin.add(floor)

  function doors(parent:T.Group,x:number,y:number){
    for(const s of signs){
      pane(parent,x,y+1.14,s*.464,.013,2.218,.902,true)
      for(const z of [.014,.917])bar(parent,x,y+1.14,s*z,.026,2.26,.021,1,.002,true)
      bar(parent,x,y+1.14,s*.0025,.021,2.25,.003,.28,0,true)
      for(const h of [.032,2.25])bar(parent,x,y+h,s*.465,.026,.047,.922,.89,.002,true)
      bar(parent,x,y+1.14,s*.954,.05,2.28,.037,.85,.004)
    }
    bar(parent,x,y+2.309,0,.07,.073,1.925,1.01,.005)
    bar(parent,x,y+2.268,0,.047,.009,1.855,.32,0)
    bar(parent,x,y-.009,0,.104,.026,1.934,.95)
    for(const t of [-.025,0,.025])bar(parent,x+t,y+.004,0,.006,.001,1.893,.35,0)
  }
  for(const s of signs)doors(cabin,s*door,0)

  for(let i=0;i<=bays.length;i++){
    const y=i*pitch,side=i%2?-1:1
    const high=i===bays.length?top:y+pitch
    doors(structure,side*jamb,y)
    for(const s of signs){
      bar(structure,0,y+(i?-.028:.039),s*halfDepth,2*jamb,i?.059:.078,.047,.97,.005)
      if(!i && s===side)continue
      bar(structure,s*jamb,y+(i?-.038:.039),0,.055,i?.059:.078,2*halfDepth,.95,.005)
      if(s!==side)pane(structure,s*jamb,(y+high)/2,0,.015,high-y-.01,2.196)
    }
    pane(structure,side*jamb,(y+2.35+high)/2,0,.015,high-y-2.356,2.196)
    for(const t of signs){
      bar(structure,side*jamb,y+1.15,t*1.04,.036,2.3,.135,.82)
      for(const s of signs){
        const mid=(y+high)/2
        for(const [bottom,upper] of [[y,mid],[mid,high]]){
          pane(structure,t*.611,(bottom+upper)/2,s*halfDepth,1.211,upper-bottom-.009,.015)
        }
        for(const rise of [-.073,.073]){
          bar(structure,t*.046,mid+rise,s*1.087,.09,.022,.016,.86,.004)
          const place=new T.Matrix4().makeRotationY(s<0?Math.PI:0)
          bolts.setMatrixAt(bolt++,place.setPosition(t*.074,mid+rise,s*halfDepth))
        }
      }
    }
    if(!i)continue
    const length=inner-jamb,x=side*(jamb+length/2)
    // Scribe the outer end to the drum, avoiding coplanar faces on the landing.
    const slab=new T.BoxGeometry(length,.119,deck*2,1,1,16)
    const {position:pos,uv}=slab.attributes
    for(let k=0;k<pos.count;k++){
      const z=pos.getZ(k)
      if(side*pos.getX(k)>0)pos.setX(k,side*Math.sqrt(inner*inner-z*z)-x)
      // Extend the landing's baked light from the open edge across the span.
      const angle=i*Math.PI-Math.asin(side*z/inner)
      uv.setXY(k,column('floor',angle)/atlas.width,(rows.floor[0]+floorRow(8.7))/atlas.height)
    }
    const bridge=new T.Mesh(describe(slab,0,0,0),stone)
    bridge.position.set(x,y-.0595,0)
    bridge.userData.level=i
    platforms.push(bridge)
    structure.add(bridge)
    bar(structure,side*1.214,y-.021,0,.084,.041,deck*2,.7)
    for(const s of signs){
      const z=s*deck
      bar(structure,x,y-.035,z,length,.094,.06,.88,.005)
      bar(structure,x,y-.09,z,length,.015,.047,.46,.002)
      bar(structure,x,y+.016,z,length,.009,.034,.38)
      bar(structure,x,y+1.053,z,length,.029,.042,1.03,.009,false,.0012)
      bar(structure,x,y+1.036,z,length,.005,.027,.52,.001,false,.005)
      const span=(length-.065)/5
      for(let j=0;j<5;j++){
        pane(structure,side*(jamb+.047+span*(j+.5)),y+.524,z,span-.009,1.033,.022)
      }
    }
  }
  for(const [parent,pieces] of metal)parent.add(new T.Mesh(mergeGeometries(pieces),steel))
  const groups=[...planes.values()].map(({parent,pieces,order})=>{
    const mesh=new T.Mesh(mergeGeometries(pieces),glass)
    parent.add(mesh)
    return {mesh,order}
  })
  function reflect(renderer:T.WebGLRenderer,weather:Weather,eye:T.Vector3,redraw:()=>void){
    for(const {mesh,order} of groups)mesh.renderOrder=order(eye)
    capture(renderer,weather,redraw)
  }
  function set(y:number,open:number){
    cabin.position.y=y+.009
    weight.position.y=top-1.33-y
    returnLine.position.y=weight.position.y+1.08
    returnLine.scale.y=top-returnLine.position.y
    ropes.position.y=cabin.position.y+2.53
    ropes.scale.y=top-ropes.position.y
    const level=Math.round(y/pitch)
    ride.set(level%2?-1:1,y,Math.abs(y-level*pitch)<.001?open:0)
    display(level)
  }
  set(0,1)
  return {set,platforms,reflect,invalidate}
}
