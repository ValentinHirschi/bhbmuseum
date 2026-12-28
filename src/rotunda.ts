import * as T from 'three'
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js'
import {createSky} from './sky'
import {bays,end,height,inner,outer,pitch,polar,radius,roof,sill,tangent,turn} from './spiralPlan'
import type {Weather} from './weather'
import {elevator} from './elevator'
import {matter,matterUniforms} from './spiralMatter'
import {daylight,daylightUniforms,lightWeather} from './spiralLight'
import {spots,spotUniforms} from './spiralSpots'

const V=T.Vector3, pi=Math.PI, up=new V(0,1,0)
// Shading sampled along the moulded section. Keep the edge highlights narrow
// even where the rise eases out into a level landing.
type Point=[T.Vector3, number, number?]
class Strips {
  positions:number[]=[]
  tones:number[]=[]
  normals:number[]=[]
  uvs:number[]=[]
  indices:number[]=[]
  /**
   * a and b lie on one edge along the run, d and c on the next edge of the section.
   * v is the distance in metres across the section at each edge. Give the two stations
   * for a curved face, so that its normals turn smoothly around the drum.
   */
  quad(a:Point,b:Point,c:Point,d:Point,v=[0,d[0].distanceTo(a[0])],stations?:[number,number]){
    const i=this.positions.length/3
    const n=new V().crossVectors(b[0].clone().sub(a[0]).add(c[0]).sub(d[0]),d[0].clone().sub(a[0]).add(c[0]).sub(b[0])).normalize()
    const mid=stations?(stations[0]+stations[1])/2:0
    for(const [k,[p,value,sun=0]] of [a,b,c,d].entries()){
      this.positions.push(...p.toArray())
      this.tones.push(value,sun)
      const at=stations?.[Number(k===1||k===2)]
      this.normals.push(...(at===undefined?n:n.clone().applyAxisAngle(up,at-mid)).toArray())
      this.uvs.push(at===undefined?(k===1||k===2?a[0].distanceTo(b[0]):0):at*radius(p),v[Number(k>1)])
    }
    this.indices.push(i,i+1,i+2,i,i+2,i+3)
  }
  mesh(material:T.Material){
    const g=new T.BufferGeometry()
    g.setAttribute('position',new T.Float32BufferAttribute(this.positions,3))
    g.setAttribute('tone',new T.Float32BufferAttribute(this.tones,2))
    g.setAttribute('normal',new T.Float32BufferAttribute(this.normals,3))
    g.setAttribute('uv',new T.Float32BufferAttribute(this.uvs,2))
    g.setIndex(this.indices)
    return new T.Mesh(g,material)
  }
}

const vertexShader=/*glsl*/`
  attribute vec2 tone;
  varying vec2 light;
  varying vec3 site;
  varying vec3 facing;
  varying vec2 run;
  void main(){
    light=tone;
    site=position;
    facing=normal;
    run=uv;
    gl_Position=projectionMatrix*viewMatrix*vec4(site,1.);
  }`
// Each concern lives in its own module: what the surface is (spiralMatter), the
// daylight that reaches it (spiralLight) and the lamps over the works (spiralSpots).
const fragmentShader=/*glsl*/`
  varying vec2 light;
  varying vec3 site;
  varying vec3 facing;
  varying vec2 run;
  float hash(vec2 p){
    vec3 q=fract(p.xyx*vec3(.1031,.103,.0973));
    q+=dot(q,q.yzx+33.33);
    return fract((q.x+q.y)*q.z);
  }
  ${matter}
  ${daylight}
  ${spots}
  void main(){
    vec3 view=normalize(cameraPosition-site);
    // Every surface is the skin of a solid, so the visible side faces the visitor.
    vec3 n=normalize(facing);
    if(dot(n,view)<0.)n=-n;
    Matter m=matter(site,run,n);
    vec3 colour=m.albedo*(incoming(site,n,m,light)+spots(site,n,m))+mirrored(site,view,m);
    // Soft roll-off through the brightest part of a sun patch.
    colour=min(colour,vec3(.89))+.115*(1.-exp(-max(vec3(0.),colour-.89)*8.695));
    colour+=(hash(gl_FragCoord.xy)-.5)*.011;
    gl_FragColor=vec4(colour,1.);
  }`

export function rotunda(withLift:boolean){
  const scene=new T.Scene()
  const sky=createSky(scene,[-3,24,2.28])
  const uniforms={...matterUniforms(),...daylightUniforms(),...spotUniforms()}
  const plaster=new T.ShaderMaterial({vertexShader,fragmentShader,uniforms,side:T.DoubleSide})
  const stone=new T.ShaderMaterial({vertexShader,fragmentShader,uniforms,side:T.DoubleSide,defines:withLift?{STONE:1,SHAFT:1}:{STONE:1}})
  const wall=new Strips(), floor=new Strips(), ground=new Strips(), reveals=new Strips()
  const ramp=new Strips()
  // Add exact sample stations at both jambs, and at each break in the parapet.
  const angles=new Set<number>()
  const count=Math.round(end/pi)
  const join=Math.asin(.95/inner)
  for(let i=-180;i<=180*count;i++)angles.add(pi*(i/180))
  for(let k=1;k<=count;k++){
    const delta=Math.asin((bays[k-1]?.door.width??2.4)/2/outer)
    for(const sign of [-1,1]){
      angles.add(k*pi+sign*delta)
      if(withLift && k<=bays.length)angles.add(k*pi+sign*join)
    }
  }
  const stations=[...angles].sort((a,b)=>a-b).filter(a=>a<=end)
  for(let i=1;i<stations.length;i++){
    const a=stations[i-1],b=stations[i],mid=(a+b)/2
    const k=Math.round(mid/pi), bay=bays[k-1]
    const crossing=withLift && !!bay && Math.abs(mid-k*pi)<join
    const gap=k>0 && k<count && Math.abs(mid-k*pi)<Math.asin((bay?.door.width??2.4)/2/outer)
    const strip=(batch:Strips,section:(at:number)=>Point[])=>{
      const left=section(a),right=section(b)
      for(let j=1,v=0;j<left.length;j++){
        const w=v+left[j][0].distanceTo(left[j-1][0])
        batch.quad(left[j-1],right[j-1],right[j],left[j],[v,w],[a,b])
        v=w
      }
    }
    if(mid>=-pi && mid<pi){
      strip(ground,t=>{
        const edge=mid<0?outer:inner
        const sun=mid<0?1:.72
        const f=Math.max(0,1-Math.abs(t)*4)
        const d=mid<0?f:1
        return [[new V(),.815,1],[polar(t,6),.81,1],[polar(t,7.45),.737,sun],
          [polar(t,inner-.04),.74-.19*d,sun*(1-d)],[polar(t,inner),.74-.36*d,sun*(1-d)],
          ...(mid<0?[[polar(t,inner+.32),.74-.28*f,.69*(1-f)],[polar(t,inner+.38),.74-.12*f,.6*(1-f)],
            [polar(t,inner+.72),.76,.14+.32*(1-f)],[polar(t,9.5),.79,.14],
            [polar(t,edge-.45),.73],[polar(t,edge-.07),.57],[polar(t,edge),.35]] as Point[]:[])]
      })
    }
    if(mid>=0){
      strip(floor,t=>{
        const p=(r:number,value:number,sun=0):Point=>[polar(t,r,height(t)),value,sun]
        const door=gap?.65:.35
        return [p(inner,crossing?.8:.38),p(inner+.32,crossing?.8:.46),
          p(inner+.38,crossing?.8:.62),p(inner+.72,.76,.14),p(9.5,.79,.14),
          p(outer-.45,.73),p(outer-.07,gap?.68:.57),p(outer,door)]
      })
      // The first half turn sits on a solid plinth. Higher turns cantilever into the void.
      strip(wall,t=>{
        const h=height(t)
        const p=(r:number,y:number,l:number,s=0):Point=>[polar(t,r,h+y),l,s]
        const soffit=mid<pi ? [p(inner,-h,.41),p(inner,Math.min(0,.1-h),.65)] :
          [p(outer,-.43,.42),p(outer-.32,-.43,.61),p(10,-.43,.69),
            p(inner+.38,-.43,.74),p(inner+.16,-.40,.77),p(inner+.05,-.34,.83),p(inner,-.29,.71)]
        return [...soffit,p(inner,0,.8,.14)]
      })
      if(!crossing){
        strip(ramp,t=>{
          const h=height(t), top=1.07
          const p=(r:number,y:number,l:number,s=0):Point=>[polar(t,r,h+y),l,s]
          return [p(inner,0,.8,.14),p(inner-.128,top-.08,.926,.58),p(inner-.13,top-.045,.93,.58),
            p(inner-.126,top-.013,.99,.8),p(inner-.11,top,1,.8),p(inner+.225,top,.99,.5),
            p(inner+.24,top-.012,.91,.4),p(inner+.24,top-.034,.8,.35),
            p(inner+.25,top-.07,.75,.27),p(inner+.316,.26,.77),p(inner+.33,.04,.62),p(inner+.33,0,.39)]
        })
      }
    }
    // On the last turn the tall wall continues up to the annular roof.
    strip(wall,t=>{
      const h=height(t), high=mid>end-turn ? roof : height(t+turn)-.43
      const p=(y:number,l:number):Point=>[polar(t,outer,y),l]
      const top=high-h
      const section=[[h,.32],[h+.045,.65],[h+.42,.8],[h+top*.33,.89],[h+top*.55,.84],
        [high-.96,.71],[high-.45,.77],[high-.11,.91],[high-.05,1.13],[high-.02,.69],[high,.42]]
      if(gap){
        const foot=h+(bay?.door.height??3)
        while(section[1][0]<=foot)section.shift()
        const [[y0,l0],[y1,l1]]=section
        section[0]=[foot,T.MathUtils.lerp(l0,l1,(foot-y0)/(y1-y0))]
      }
      return section.map(([y,l])=>p(y,l))
    })
    if(gap){
      const y=pitch*k, h=bay?.door.height??3, depth=bay?sill:outer+.22
      const point=(t:number,d:number,rise:number,l:number):Point=>
        [polar(k*pi,d,y+rise).addScaledVector(tangent(k*pi),outer*Math.sin(t-k*pi)),l]
      const face=(t:number)=>outer*Math.cos(t-k*pi)
      for(const rise of [0,h]){
        const batch=rise?wall:reveals
        batch.quad(point(a,face(a),rise,.65),point(b,face(b),rise,.65),
          point(b,depth,rise,.45),point(a,depth,rise,.45))
      }
      if(!bay)wall.quad(point(a,depth,0,.44),point(b,depth,0,.44),point(b,depth,h,.68),point(a,depth,h,.68))
      for(const t of [a,b])if(Math.abs(Math.abs(t-k*pi)-Math.asin((bay?.door.width??2.4)/2/outer))<1e-6){
        wall.quad(point(t,face(t),0,.7),point(t,depth,0,.46),point(t,depth,h,.54),point(t,face(t),h,.81))
      }
    }
  }
  // End faces of the plinth, guard and the cuts for the bridges.
  function cap(t:number,r:number,R:number,h:number,H:number){
    const p=(d:number,y:number,c:number):Point=>[polar(t,d,y),c]
    wall.quad(p(r,h,.65),p(R,h,.59),p(R,H,.8),p(r,H,.9))
  }
  cap(pi,inner,outer,0,pitch-.43)
  for(const t of [0,...(withLift?bays.flatMap(b=>[b.a-join,b.a+join]):[]),end]){
    const h=height(t), p=(r:number,y:number,c:number):Point=>[polar(t,r,h+y),c]
    wall.quad(p(inner,0,.75),p(inner+.33,0,.63),p(inner+.24,1.07,.87),p(inner-.13,1.07,.9))
  }
  cap(end,inner,outer,height(end)-.43,height(end)+1.07)
  cap(end,inner,outer,height(end)+1.07,roof)
  // Glazed lantern, concentric ribs and deep splayed reveal.
  for(let i=0;i<288;i++){
    const section=(t:number):Point[]=>[[outer,.56],[10,.78],[8,.94],[7.4,1],[7.14,.88],[7.14,.61]]
      .map(([r,c],j)=>[polar(t,r,roof+[-.002,0,0,.12,.48,.76][j]),c])
    const left=section(i*turn/288),right=section((i+1)*turn/288)
    for(let j=1;j<left.length;j++)wall.quad(left[j-1],right[j-1],right[j],left[j],undefined,[i*turn/288,(i+1)*turn/288])
  }
  const ribs:T.BufferGeometry[]=[]
  const rise=(r:number)=>roof+.72+(7.14-r)*.22
  for(const r of [1.6,3.5,5.53,7.14]){
    ribs.push(new T.TorusGeometry(r,r===1.6?.115:.073,8,144).rotateX(pi/2).translate(0,rise(r),0))
  }
  for(let i=0;i<16;i++){
    const a=i*turn/16, p=polar(a,4.37,rise(4.37))
    ribs.push(new T.BoxGeometry(5.77,i%2?.13:.27,i%2?.063:.14).rotateZ(-.217).rotateY(a).translate(...p.toArray()))
  }
  scene.add(new T.Mesh(mergeGeometries(ribs),new T.MeshStandardMaterial({color:0xe6e3dc,roughness:.43})))
  const hemi=new T.HemisphereLight(0xf5f9ff,0xbdb8ac,2.4),sun=new T.DirectionalLight(0xfff6e2,2)
  sun.position.set(-3,9,4)
  scene.add(hemi,sun)
  const climb=floor.mesh(stone), base=ground.mesh(stone), ledge=ramp.mesh(plaster)
  const cuts=reveals.mesh(stone),shell=wall.mesh(plaster)
  scene.add(base,climb,ledge,cuts,shell)
  const lift=withLift?elevator(scene):undefined
  let time=0
  function update(dt:number,w:Weather){
    time+=dt
    const storm=Number(w.kind==='storm'),snow=Number(w.kind==='snow'),cover=storm||snow||w.cover
    hemi.intensity=2.4*lightWeather(uniforms,cover,storm)
    sun.intensity=2*(1-cover)
    sky(time,cover,storm,snow,0)
  }
  return {scene,update,base,climb,ledge,cuts,shell,lift}
}
