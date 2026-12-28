import * as T from 'three'
import {createSky} from './sky'
import {bays,end,height,inner,outer,pitch,polar,radial,roof,sill,tangent,turn} from './spiralPlan'
import type {Weather} from './weather'
import {elevator} from './elevator'
import {matter,matterUniforms} from './spiralMatter'
import {atlas,band,canopy,column,daylight,daylightUniforms,floorRow,glazing,lightWeather,loadLight,oculus,
  plaza,plazaReach,rows,slant,small,wallRow,type Chart} from './spiralLight'
import {spots,spotUniforms} from './spiralSpots'

const V=T.Vector3, pi=Math.PI, up=new V(0,1,0)
/** A corner of a section: radius, height, its row in the atlas, and the radius that rounds it. */
type Corner=[r:number,y:number,row:number,round?:number]
/** A point of the finished section with its normal, in the plane of the section. */
type Edge={r:number,y:number,row:number,nr:number,ny:number}

/** Rounds the corners. Each pair of edges is one face, flat or part of a fillet. */
function profile(corners:Corner[]){
  const edges:Edge[]=[]
  const ways=corners.slice(1).map(([r,y],i)=>{
    const dr=r-corners[i][0], dy=y-corners[i][1], length=Math.hypot(dr,dy)||1
    return {r:dr/length,y:dy/length,length}
  })
  // The air is on the left of the section, all the way round.
  const at=(r:number,y:number,row:number,d:{r:number,y:number})=>({r,y,row,nr:-d.y,ny:d.r})
  let from=at(corners[0][0],corners[0][1],corners[0][2],ways[0])
  for(let i=1;i<corners.length;i++){
    const [r,y,row,round=0]=corners[i], before=ways[i-1], after=ways[i]
    const bend=after?Math.atan2(before.r*after.y-before.y*after.r,before.r*after.r+before.y*after.y):0
    if(!round||!after){
      edges.push(from,at(r,y,row,before))
      if(after)from=at(r,y,row,after)
      continue
    }
    const cut=Math.min(round*Math.tan(Math.abs(bend)/2),before.length*.49,after.length*.49)
    const radius=cut/Math.tan(Math.abs(bend)/2)
    const rowAt=(k:number,way:number)=>row+(corners[k][2]-row)*cut/way
    const start=[r-before.r*cut,y-before.y*cut,rowAt(i-1,before.length)]
    const stop=rowAt(i+1,after.length)
    edges.push(from,from=at(start[0],start[1],start[2],before))
    const steps=Math.max(2,Math.ceil(Math.abs(bend)/.2)), side=Math.sign(bend)
    const cr=start[0]-before.y*radius*side, cy=start[1]+before.r*radius*side
    for(let j=1;j<=steps;j++){
      const t=bend*j/steps, d={r:before.r*Math.cos(t)-before.y*Math.sin(t),y:before.r*Math.sin(t)+before.y*Math.cos(t)}
      const next=at(cr+d.y*radius*side,cy-d.r*radius*side,start[2]+(stop-start[2])*j/steps,d)
      edges.push(from,next)
      from=next
    }
  }
  return edges
}

export class Strips {
  positions:number[]=[]
  normals:number[]=[]
  uvs:number[]=[]
  /** Where each vertex reads the baked light, in texels of the atlas. */
  texels:number[]=[]
  indices:number[]=[]
  vertex(p:T.Vector3,n:T.Vector3,run:[number,number],texel:[number,number]){
    this.positions.push(p.x,p.y,p.z)
    this.normals.push(n.x,n.y,n.z)
    this.uvs.push(...run)
    this.texels.push(...texel)
  }
  /** Four corners in turn, seen from the side of the normal in any order. */
  face(corners:T.Vector3[],n:T.Vector3,texels:[number,number][],runs?:[number,number][]){
    const i=this.positions.length/3, [a,b,c,d]=corners
    const w=a.distanceTo(b), h=a.distanceTo(d)
    const run:[number,number][]=runs??[[0,0],[w,0],[w,h],[0,h]]
    corners.forEach((p,k)=>this.vertex(p,n,run[k],texels[k]))
    const facing=new V().crossVectors(b.clone().sub(a),c.clone().sub(a)).dot(n)>0
    this.indices.push(...(facing?[i,i+1,i+2,i,i+2,i+3]:[i,i+2,i+1,i,i+3,i+2]))
  }
  /** Sweep a section between two angles. 'slope' tilts the normals with the rise of the ramp. */
  sweep(a:number,b:number,section:(t:number)=>Edge[],texel:(t:number,row:number)=>[number,number],slope:(t:number)=>number=()=>0){
    const sides=[a,b].map(t=>({t,edges:section(t),tilt:slope(t)}))
    let v=0
    for(let j=0;j<sides[0].edges.length;j+=2){
      const i=this.positions.length/3
      const {edges}=sides[0], length=Math.hypot(edges[j+1].r-edges[j].r,edges[j+1].y-edges[j].y)
      for(const {t,edges,tilt} of sides)for(const k of [0,1]){
        const e=edges[j+k], n=radial(t).multiplyScalar(e.nr).setY(e.ny)
        n.addScaledVector(tangent(t),-e.ny*tilt/Math.max(e.r,1)).normalize()
        this.vertex(polar(t,e.r,e.y),n,[t*e.r,v+k*length],texel(t,e.row))
      }
      this.indices.push(i,i+3,i+2,i,i+1,i+3)
      v+=length
    }
  }
  mesh(material:T.Material){
    const g=new T.BufferGeometry()
    g.setAttribute('position',new T.Float32BufferAttribute(this.positions,3))
    g.setAttribute('normal',new T.Float32BufferAttribute(this.normals,3))
    g.setAttribute('uv',new T.Float32BufferAttribute(this.uvs,2))
    // Painted parts are negative, recesses keep the light of their neighbour above 1.
    g.setAttribute('where',new T.Float32BufferAttribute(this.texels.map((v,i)=>i%2?
      this.texels[i-1]<0?v:v/atlas.height : v<0?-1:v>=deep?2+(v-deep)/atlas.width:v/atlas.width),2))
    g.setIndex(this.indices)
    return new T.Mesh(g,material)
  }
}
/** Added to a texel's column: a fine recess, much darker than the surface next to it. */
const deep=10000

const vertexShader=/*glsl*/`
  attribute vec2 where;
  varying vec2 light;
  varying vec3 site;
  varying vec3 facing;
  varying vec2 run;
  void main(){
    light=where;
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
    vec3 n=normalize(facing);
    Matter m=matter(site,run,n);
    vec3 colour=m.albedo*(incoming(site,n,m,light)+spots(site,n,m))+mirrored(site,view,m);
    // Soft roll-off through the brightest part of a sun patch.
    colour=min(colour,vec3(.93))+.07*(1.-exp(-max(vec3(0.),colour-.93)*14.3));
    // Break the last bit of the screen: these whites are large and smooth.
    colour+=(hash(gl_FragCoord.xy)+hash(gl_FragCoord.yx+71.3)-1.)*.0045;
    gl_FragColor=vec4(colour,1.);
  }`

// The depth of the shadow gap at the foot of the wall, and its height.
const recess=.018, gapHeight=.022
// The guard and the edge of the slab are one face that leans into the void as it rises.
const lean=(y:number)=>inner-y*.13/1.07

/** All the masonry of the rotunda. tools/bake_rotunda.mjs reads the same strips. */
export function masonry(withLift:boolean){
  const wall=new Strips(), floor=new Strips(), ground=new Strips(), reveals=new Strips()
  const ramp=new Strips(), bars=new Strips()
  const openings:{level:number,corners:number[][]}[]=[], charts:number[][]=[]
  // The stone runs on from the ramp into each opening: the bake joins their light.
  const sills:{chart:number[],a:number,width:number,depth:number}[]=[]
  // Charts for the small flat faces, packed on shelves.
  let shelf:{x:number,y:number}={...small}
  function chart(w:number,h:number):[number,number][]{
    if(shelf.x+w>atlas.width-4)shelf={x:small.x,y:shelf.y+44}
    const {x,y}=shelf
    shelf.x+=w+4
    charts.push([x,y,w,h])
    return [[x,y],[x+w,y],[x+w,y+h],[x,y+h]]
  }
  // The plaza is one flat floor, with a planar chart.
  const flat=(t:number,r:number):[number,number]=>{
    const p=polar(t,r)
    return [plaza.x+plaza.size/2*(1+p.x/plazaReach),plaza.y+plaza.size/2*(1+p.z/plazaReach)]
  }
  // Add exact sample stations at both jambs, and at each break in the parapet.
  const angles=new Set<number>()
  const count=Math.round(end/pi)
  const join=Math.asin(.95/inner)
  const half=(k:number)=>Math.asin((bays[k-1]?.door.width??2.4)/2/outer)
  for(let i=-180;i<=180*count;i++)angles.add(pi*(i/180))
  for(let k=1;k<=count;k++){
    for(const sign of [-1,1]){
      if(k<count)angles.add(k*pi+sign*half(k))
      if(withLift && k<=bays.length)angles.add(k*pi+sign*join)
    }
  }
  const slope=(t:number)=>(height(t+.001)-height(t-.001))/.002
  const stations=[...angles].sort((a,b)=>a-b).filter(a=>a<=end)
  for(let i=1;i<stations.length;i++){
    const a=stations[i-1],b=stations[i],mid=(a+b)/2
    if(b-a<1e-9)continue
    const k=Math.round(mid/pi), bay=bays[k-1]
    const crossing=withLift && !!bay && Math.abs(mid-k*pi)<join
    const gap=k>0 && k<count && Math.abs(mid-k*pi)<half(k)
    // The shadow gap borrows the light of the floor next to it: the floor that runs under
    // the wall, the back of the recess and the underside of the plaster.
    const hollow=(t:number):[number,number]=>{
      const [x,y]=mid<0?flat(t,outer-.1):[column('floor',t),rows.floor[0]+floorRow(outer-.1)]
      return [deep+x,y]
    }
    const texel=(chart:Chart)=>(t:number,row:number):[number,number]=>[column(chart,t,mid),rows[chart][0]+row]
    if(mid>=0){
      // Where a bridge arrives there is no guard to darken the edge of the floor.
      const near=crossing?floorRow(8.7):0
      floor.sweep(a,b,t=>profile([inner+(crossing?0:.32),8.6,11.4,11.85,outer]
        .map(r=>[r,height(t),Math.max(near,floorRow(r))])),texel('floor'),slope)
      // The first half turn sits on a solid plinth. Higher turns cantilever into the void.
      wall.sweep(a,b,t=>{
        const h=height(t)
        return profile(mid<pi ? [[lean(-h),0,0],[inner,h,band.level]] :
          [[outer,h-.43,0],[11,h-.43,band.soffit*.32],[inner+.4,h-.43,band.soffit*.98],
            [lean(-.4),h-.40,band.soffit+3,.24],[inner,h,band.level]])
      },texel('band'),slope)
      // Its cap is cast with a hand's softness: no edge is sharper than a few centimetres.
      if(!crossing)ramp.sweep(a,b,t=>{
        const h=height(t)
        return profile([[inner,h,band.level],[inner-.13,h+1.07,band.lip,.052],[inner+.24,h+1.07,band.back,.06],
          [inner+.33,h,rows.band[1]]])
      },texel('band'),slope)
    }
    // On the last turn the tall wall continues up to the annular roof.
    const top=(t:number)=>(mid>end-turn ? roof : height(t+turn)-.43)-height(t)
    const foot=gap?bay?.door.height??3:gapHeight
    wall.sweep(a,b,t=>{
      const h=height(t), H=top(t), f0=foot/H
      return profile([f0,...[.1,.5,.9].filter(f=>f>f0+.01),1].map(f=>[outer,h+f*H,wallRow(f)]))
    },texel('wall'))
    if(gap)continue
    ;(mid<0?ground:floor).sweep(a,b,t=>profile([[outer,height(t),0],[outer+recess,height(t),0]]),hollow,mid<0?undefined:slope)
    wall.sweep(a,b,t=>{
      const h=height(t)
      return profile([[outer+recess,h,0],[outer+recess,h+gapHeight,0],[outer,h+gapHeight,0]])
    },hollow)
    // It stops at both ends of the wall and at each jamb.
    const beside=(t:number)=>k>0 && k<count && Math.abs(Math.abs(t-k*pi)-half(k))<1e-9
    for(const [t,side] of [[a,1],[b,-1]])if(t===stations[0]||t===stations[stations.length-1]||beside(t)){
      const h=height(t), q=(r:number,y:number)=>polar(t,r,h+y)
      wall.face([q(outer,0),q(outer+recess,0),q(outer+recess,gapHeight),q(outer,gapHeight)],
        tangent(t).multiplyScalar(side),Array(4).fill(hollow(t)))
    }
  }
  for(let i=-180;i<180;i++){
    // It stops at the foot of the wall on one side, at the leaning plinth of the ramp on the other.
    const [a,b]=[i,i+1].map(j=>j*pi/180)
    const [A,B]=[a,b].map(t=>[0,3,6,7.75,...(i<0?[9.5,11.5,outer]:[lean(-height(t))])])
    for(let j=1;j<A.length;j++)
      ground.face([polar(a,A[j-1]),polar(a,A[j]),polar(b,B[j]),polar(b,B[j-1])],up,
        [flat(a,A[j-1]),flat(a,A[j]),flat(b,B[j]),flat(b,B[j-1])],
        [[a*A[j-1],A[j-1]],[a*A[j],A[j]],[b*B[j],B[j]],[b*B[j-1],B[j-1]]])
  }
  // Bare openings. Two of them wait for a gallery and end on a recessed panel.
  for(let k=1;k<count;k++){
    const bay=bays[k-1], y=pitch*k, h=bay?.door.height??3, w=bay?.door.width??2.4
    const depth=bay?sill:outer+.22, out=radial(k*pi), along=tangent(k*pi)
    const p=(s:number,d:number,rise:number)=>out.clone().multiplyScalar(d).addScaledVector(along,s).setY(y+rise)
    const face=(s:number)=>Math.sqrt(outer*outer-s*s)
    for(const rise of [0,h]){
      const [c0,,c2]=chart(32,14)
      if(!rise)sills.push({chart:[...c0,32,14],a:k*pi,width:w,depth})
      const cuts=stations.filter(t=>Math.abs(t-k*pi)<half(k)+1e-6).map(t=>outer*Math.sin(t-k*pi))
      const at=(s:number,d:number):[number,number]=>[c0[0]+(s/w+.5)*32,c0[1]+(c2[1]-c0[1])*(d-face(w/2))/(depth-face(w/2))]
      for(let i=1;i<cuts.length;i++){
        const [s,S]=[cuts[i-1],cuts[i]]
        ;(rise?wall:reveals).face([p(s,face(s),rise),p(S,face(S),rise),p(S,depth,rise),p(s,depth,rise)],
          rise?up.clone().negate():up,[at(s,face(s)),at(S,face(S)),at(S,depth),at(s,depth)])
      }
    }
    for(const side of [-1,1]){
      const s=side*w/2
      wall.face([p(s,face(s),0),p(s,depth,0),p(s,depth,h),p(s,face(s),h)],along.clone().multiplyScalar(-side),chart(12,40))
    }
    const panel=[p(-w/2,depth,0),p(w/2,depth,0),p(w/2,depth,h),p(-w/2,depth,h)]
    if(!bay)wall.face(panel,out.clone().negate(),chart(32,40))
    else openings.push({level:k,corners:panel.map(q=>q.toArray())})
  }
  // End faces of the plinth, guard and the cuts for the bridges.
  function cap(t:number,side:number,rim:[r:number,y:number][]){
    const [c,,C]=chart(64,40), low=rim[0][1], high=rim[rim.length-1][1]
    const at=(r:number,y:number):[number,number]=>[c[0]+64*(r-7.6)/(outer-7.6),c[1]+(C[1]-c[1])*(y-low)/(high-low)]
    for(let i=1;i<rim.length;i++){
      const [[r,y],[R,Y]]=[rim[i-1],rim[i]]
      if(Y>y)wall.face([polar(t,r,y),polar(t,outer,y),polar(t,outer,Y),polar(t,R,Y)],tangent(t).multiplyScalar(side),
        [at(r,y),at(outer,y),at(outer,Y),at(R,Y)])
    }
  }
  cap(pi,1,[[lean(-pitch),0],[lean(-.18),pitch-.18]])
  const post=(t:number,side:number)=>{
    // Only the first one is in the bake. The cuts for the bridges borrow the light of the guard.
    const h=height(t), own=t===0?chart(8,24)[0]:undefined
    const cell=(x:number,y:number):[number,number]=>own?[own[0]+x*8,own[1]+y*24]
      :[column('band',t-side*.03),rows.band[0]+T.MathUtils.lerp(band.level,band.lip-1,y)]
    const n=tangent(t).multiplyScalar(side)
    // Follow the rounded cap, so that no corner sticks out of it.
    const edges=profile([[inner,h,0],[inner-.13,h+1.07,0,.052],[inner+.24,h+1.07,0,.06],[inner+.33,h,0]])
    const q=(e:Edge)=>polar(t,e.r,e.y), c=(e:Edge)=>cell((e.r-inner+.13)/.46,(e.y-h)/1.07)
    const middle={r:inner+.08,y:h+.5,row:0,nr:0,ny:0}
    for(let j=0;j<edges.length;j+=2)wall.face([q(middle),q(edges[j]),q(edges[j+1]),q(edges[j+1])],n,
      [c(middle),c(edges[j]),c(edges[j+1]),c(edges[j+1])])
    const foot=[edges[0],edges[edges.length-1]]
    wall.face([q(middle),q(foot[0]),q(foot[1]),q(foot[1])],n,[c(middle),c(foot[0]),c(foot[1]),c(foot[1])])
  }
  post(0,-1)
  // The ramp dies into a full-height wall, thick enough to be lit on both sides.
  const last=height(end), back=end+.03
  const rim:[number,number][]=[[inner+.28,last-.43],[lean(-.2),last-.2],[inner-.13,last+1.07],[inner-.13,roof]]
  cap(end,-1,[[inner,last],...rim.slice(2)])
  cap(back,1,rim)
  for(let i=1;i<rim.length;i++){
    const [[r,y],[R,Y]]=[rim[i-1],rim[i]]
    wall.face([polar(end,r,y),polar(back,r,y),polar(back,R,Y),polar(end,R,Y)],
      radial(end).multiplyScalar(y-Y).setY(R-r).normalize(),chart(6,20))
  }
  // It carries on the soffit of the last turn: the bake joins their light, like at the thresholds.
  const under=chart(64,6)
  wall.face([polar(end,inner+.28,last-.43),polar(end,outer,last-.43),polar(back,outer,last-.43),polar(back,inner+.28,last-.43)],
    up.clone().negate(),under)
  const soffit=Array.from({length:64},(_,i)=>T.MathUtils.lerp(inner+.28,outer,(i+.5)/64))
    .map(r=>band.soffit*(r>11?.32*(outer-r)/(outer-11):Math.min(.98,.32+.66*(11-r)/(11-inner-.4))))
  if(withLift)for(const b of bays){post(b.a-join,1);post(b.a+join,-1)}
  // Ceiling, splayed reveal and the curb that carries the glass.
  const R=oculus.radius, tall=canopy.height
  const vault=profile([[outer,roof,0],[9.4,roof,tall*.3],[inner-.08,roof,tall*.56,.35],[R,roof+.52,tall*.74,.4],[R,oculus.curb,tall]])
  for(let i=0;i<360;i++){
    const [a,b]=[i,i+1].map(j=>j*turn/360)
    wall.sweep(a,b,()=>vault,(t,row)=>[canopy.x+4+t/turn*(canopy.width-8),canopy.y+row])
  }
  // Glazing bars: deep steel sections, bright on their flanks and dim underneath.
  const lit=(n:T.Vector3,low:number):[number,number]=>[-1,n.y<-.5?.09:n.y>.5?.6:low?.12:.24]
  for(let i=0;i<16;i++){
    const t=i*turn/16, main=i%2===0, w=main?.045:.024, deepness=main?.26:.15
    const out=radial(t), side=tangent(t)
    const from=1.6,to=R
    const p=(r:number,s:number,y:number)=>out.clone().multiplyScalar(r).addScaledVector(side,s*w).setY(glazing(r)+y)
    for(const s of [-1,1])bars.face([p(from,s,-deepness),p(to,s,-deepness),p(to,s,0),p(from,s,0)],side.clone().multiplyScalar(s),
      [1,1,0,0].map(low=>lit(side,low)))
    bars.face([p(from,-1,-deepness),p(to,-1,-deepness),p(to,1,-deepness),p(from,1,-deepness)],up.clone().negate(),Array(4).fill(lit(up.clone().negate(),1)))
  }
  for(const [r,w,d] of [[1.6,.07,.30],[3.5,.03,.17],[5.53,.03,.17],[R-.05,.05,.28]]){
    const y=glazing(r), section=[[r+w,y,0],[r+w,y-d,0,.012],[r-w,y-d,0,.012],[r-w,y,0]] as Corner[]
    const edges=profile(section)
    for(let i=0;i<120;i++)bars.sweep(i*turn/120,(i+1)*turn/120,()=>edges,()=>[-1,0])
    // Levels by the direction each face looks, brighter towards the glass.
    const total=edges.length*2*120, first=bars.texels.length/2-total
    for(let j=first;j<first+total;j++){
      const ny=bars.normals[j*3+1], low=(y-bars.positions[j*3+1])/d
      bars.texels[j*2+1]=T.MathUtils.lerp(T.MathUtils.lerp(.24,.12,low),.09,Math.max(0,-ny))
    }
  }
  return {wall,floor,ground,reveals,ramp,bars,openings,charts,sills,lintel:{chart:[...under[0],64,6],rows:soffit}}
}

export function rotunda(withLift:boolean){
  const scene=new T.Scene()
  const sky=createSky(scene,[slant[0]*24,24,slant[1]*24])
  const uniforms={...matterUniforms(),...daylightUniforms(),...spotUniforms()}
  loadLight(uniforms)
  // Some phones cannot reduce half-float maps: read them at full size there.
  scene.onBeforeRender=renderer=>{
    const map=uniforms.lightMap.value
    if(!map)return
    if(!['EXT_color_buffer_float','EXT_color_buffer_half_float'].some(e=>renderer.extensions.has(e))){
      map.generateMipmaps=false
      map.minFilter=T.LinearFilter
    }
    scene.onBeforeRender=()=>{}
  }
  const defines=withLift?{SHAFT:1}:{}
  const plaster=new T.ShaderMaterial({vertexShader,fragmentShader,uniforms,defines})
  const stone=new T.ShaderMaterial({vertexShader,fragmentShader,uniforms,defines:{STONE:1,...defines}})
  const parts=masonry(withLift)
  // The panes: almost nothing, a cool film that thickens at grazing angles.
  const panes=new T.Mesh(new T.CylinderGeometry(1.6,oculus.radius,glazing(1.6)-oculus.curb,96,1,true)
    .translate(0,(glazing(1.6)+oculus.curb)/2,0),new T.ShaderMaterial({transparent:true,depthWrite:false,side:T.DoubleSide,uniforms,
    vertexShader:`
      varying vec3 p,n;
      void main(){
        p=position;n=normal;
        gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
      }`,
    fragmentShader:`
      uniform float daylight;
      varying vec3 p,n;
      void main(){
        float c=abs(dot(normalize(cameraPosition-p),normalize(n)));
        float veil=.05+.6*pow(1.-c,5.);
        gl_FragColor=vec4(vec3(.90,.95,.96)*mix(.35,1.,min(1.,daylight)),veil);
      }`}))
  panes.raycast=()=>{}
  const lid=new T.Mesh(new T.CircleGeometry(1.6,64).rotateX(pi/2).translate(0,glazing(1.6),0),panes.material)
  lid.raycast=()=>{}
  const hemi=new T.HemisphereLight(0xf5f9ff,0xbdb8ac,2.4),sun=new T.DirectionalLight(0xfff6e2,2)
  sun.position.set(slant[0]*9,9,slant[1]*9)
  scene.add(hemi,sun)
  const climb=parts.floor.mesh(stone), base=parts.ground.mesh(stone), ledge=parts.ramp.mesh(plaster)
  const cuts=parts.reveals.mesh(stone),shell=parts.wall.mesh(plaster),bars=parts.bars.mesh(plaster)
  scene.add(base,climb,ledge,cuts,shell,bars,panes,lid)
  const lift=withLift?elevator(scene):undefined
  let time=0
  function update(dt:number,w:Weather){
    time+=dt
    const storm=Number(w.kind==='storm'),snow=Number(w.kind==='snow'),cover=storm||snow||w.cover
    hemi.intensity=2.4*Math.min(1,lightWeather(uniforms,cover,storm))
    sun.intensity=2*(1-cover)
    sky(time,cover,storm,snow,0)
  }
  return {scene,update,base,climb,ledge,cuts,shell,lift}
}
