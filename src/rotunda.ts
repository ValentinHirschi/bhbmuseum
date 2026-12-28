import * as T from 'three'
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js'
import {createSky} from './sky'
import {bays,end,height,inner,outer,pitch,polar,roof,sill,tangent,turn} from './spiralPlan'
import type {Weather} from './weather'
import {elevator} from './elevator'

const V=T.Vector3, pi=Math.PI
// Shading sampled along the moulded section. Keep the edge highlights narrow
// even where the rise eases out into a level landing.
type Point=[T.Vector3, number, number?]
class Strips {
  positions:number[]=[]
  tones:number[]=[]
  indices:number[]=[]
  quad(a:Point,b:Point,c:Point,d:Point){
    const i=this.positions.length/3
    for(const [p,value,sun=0] of [a,b,c,d]){
      this.positions.push(...p.toArray())
      this.tones.push(value,sun)
    }
    this.indices.push(i,i+1,i+2,i,i+2,i+3)
  }
  mesh(material:T.Material){
    const g=new T.BufferGeometry()
    g.setAttribute('position',new T.Float32BufferAttribute(this.positions,3))
    g.setAttribute('tone',new T.Float32BufferAttribute(this.tones,2))
    g.setIndex(this.indices)
    return new T.Mesh(g,material)
  }
}

const vertexShader=/*glsl*/`
  attribute vec2 tone;
  varying vec2 light;
  varying vec3 site;
  void main(){
    light=tone;
    site=position;
    gl_Position=projectionMatrix*viewMatrix*vec4(site,1.);
  }`
const fragmentShader=/*glsl*/`
  varying vec2 light;
  varying vec3 site;
  uniform float sun, daylight;
  float hash(vec2 p){
    vec3 q=fract(p.xyx*vec3(.1031,.103,.0973));
    q+=dot(q,q.yzx+33.33);
    return fract((q.x+q.y)*q.z);
  }
  // Project the roof bars onto the drum. Penumbra widens with distance.
  float beam(vec2 q,float b) {
    float r=length(q);
    float bar=abs(sin(8.*atan(q.y,q.x)))*r*.125;
    float circular=min(abs(r-3.5),min(abs(r-5.53),abs(r-1.6)));
    float shade=(1.-smoothstep(.01,b,min(bar,circular)))*min(1.,.115/b);
    return (1.-shade)*(1.-smoothstep(7.13-b,7.13+b,r));
  }
  void main(){
    float radius=length(site.xz);
    float height=${roof.toFixed(2)}-site.y;
    vec2 under=site.xz+height*vec2(-.125,.095);
    float direct=beam(under,.047+.0053*height)*max(0.,light.y)*sun;
    float orientation=.5+.5*dot(site.xz/max(.01,radius),vec2(.78,-.62));
    float level=light.x*(.865+.145*orientation+.09*site.y/${roof.toFixed(2)});
    vec3 colour=mix(vec3(1.,.955,.90),vec3(.985,.994,1.),smoothstep(.25,.96,level))*level;
    colour*=mix(vec3(.52,.60,.71),vec3(1.),daylight);
    colour+=direct*vec3(.255,.228,.196);
    // A fine mineral surface, with the pores fading at grazing angles.
    vec2 uv=vec2(site.x+site.z*.37,site.y+site.z*.41);
    float grain=hash(floor(uv*165.))-.5;
    colour+=grain*.027*(1.-smoothstep(.003,.02,length(fwidth(uv))));
    #ifdef SHAFT
      float near=max(abs(site.x)-1.3,abs(site.z)-1.18);
      if(site.y<.01){
        colour*=1.-.29*exp(-max(0.,near)*3.3);
        float shadow=smoothstep(.88,1.28,abs(site.z+site.x*.17));
        colour*=1.-.08*(1.-shadow)*(1.-smoothstep(6.,7.7,radius));
      }
    #endif
    #ifdef STONE
      vec2 p=site.xz;
      vec2 pix=max(fwidth(p),vec2(.00001));
      vec2 edge=abs(fract(p/1.6+.5)-.5)*1.6;
      vec2 joint=(1.-smoothstep(.001-pix*.6,.001+pix*.6,edge))*min(vec2(1.),.002/pix);
      vec2 cell=p*92.;
      float chip=hash(floor(cell));
      float speckle=(1.-smoothstep(.0,.5,length(fract(cell)-.5)))*(chip-.62);
      float sharp=1.-smoothstep(.002,.024,max(pix.x,pix.y));
      colour*=vec3(1.,.997,.98)*(1.+sharp*speckle*.45-.27*max(joint.x,joint.y));
      vec3 ray=reflect(normalize(site-cameraPosition),vec3(0.,1.,0.));
      float glitter=1.-smoothstep(3.,12.,length(p+ray.xz*height/max(.01,ray.y)));
      colour+=vec3(.14,.16,.19)*glitter*daylight;
    #endif
    // Soft roll-off through the brightest part of a sun patch.
    colour=min(colour,vec3(.89))+.115*(1.-exp(-max(vec3(0.),colour-.89)*8.695));
    colour+=(hash(gl_FragCoord.xy)-.5)*.011;
    gl_FragColor=vec4(colour,1.);
  }`

export function rotunda(withLift:boolean){
  const scene=new T.Scene()
  const sky=createSky(scene,[-3,24,2.28])
  const uniforms={sun:{value:1},daylight:{value:1}}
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
      for(let j=1;j<left.length;j++)batch.quad(left[j-1],right[j-1],right[j],left[j])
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
    for(let j=1;j<left.length;j++)wall.quad(left[j-1],right[j-1],right[j],left[j])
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
    uniforms.sun.value=1-cover
    uniforms.daylight.value=1-.18*cover-.58*storm
    hemi.intensity=2.4*uniforms.daylight.value
    sun.intensity=2*(1-cover)
    sky(time,cover,storm,snow,0)
  }
  return {scene,update,base,climb,ledge,cuts,shell,lift}
}
