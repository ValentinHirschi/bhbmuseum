import * as T from 'three'
import {crownTexel,daylight,footTexel,poleTexel,type daylightUniforms} from './spiralLight'
import {radial,tangent,totem,turn} from './spiralPlan'
import {spotUniforms} from './spiralSpots'
import {Strips} from './strips'
import type {Work} from './tour'

/*
 * The totem: a print forty times taller than wide, stood up in the middle of the void. Four lengths
 * of it, side by side, make the whole turn of the pole, and its own outline makes the relief: where
 * the drawing widens or steps, so does the wood. tools/prepare_totem.py measures it on the photograph.
 */
type Relief={
  /** Metres below the top. A step of the outline is one height given twice. */
  down:number[]
  /** For each of the four lengths: the angle where it ends, and its radius. */
  seams:number[][]; radii:number[][]
  /** Half of what separates it from the next one, bridged on both sides of the seam. */
  joins:number[][]
  /** The sway of the axis, sideways to the first length and to the second. */
  axis:number[][]
  centres:number[]
  pictures:{whole:[number,number]; near:[number,number]; wide:number; tall:number; pad:number; sharp:number; low:[number,number]
    band:{rows:[number,number]; height:number; half:number; length:number}}
}
export const totemWork:Work={code:'2026-442',title:'Totem',year:'2026',id:450,kind:'Livre',medium:'',support:'papier',detail:'',dimensions:'10 m × 36 cm',
  width:2.4,height:5.8,ratio:.41}

const vertexShader=/*glsl*/`
  attribute vec2 where,above;
  varying vec2 light,picture;
  varying vec3 site,facing,eave;
  void main(){
    light=where;
    picture=uv;
    site=position;
    facing=normal;
    eave=vec3(above.x-position.y,above.y,step(.001,above.y));
    gl_Position=projectionMatrix*viewMatrix*vec4(site,1.);
  }`
const fragmentShader=/*glsl*/`
  #define SELF
  struct Matter {vec3 albedo; vec3 normal; float roughness;};
  // What a wider block overhead leaves of the sun, and of the sky.
  float eaves=1., nook=1.;
  varying vec2 light,picture;
  varying vec3 site,facing,eave;
  uniform sampler2D drawing;
  uniform float lamp;
  ${daylight}
  void main(){
    vec3 n=normalize(facing);
    float grey=texture2D(drawing,picture).r;
    // The ink stands a hair proud of the paper, as on a woodcut.
    vec2 d=1.2/vec2(textureSize(drawing,0));
    vec2 slope=vec2(texture2D(drawing,picture+vec2(d.x,0.)).r-texture2D(drawing,picture-vec2(d.x,0.)).r,
      texture2D(drawing,picture+vec2(0.,d.y)).r-texture2D(drawing,picture-vec2(0.,d.y)).r);
    vec3 along=normalize(vec3(-n.z,0.,n.x)+vec3(1e-5,0.,0.));
    vec3 relief=normalize(n+.16*(-along*slope.x+vec3(0.,1.,0.)*slope.y));
    if(eave.z>.5){
      float drop=eave.x, out_=eave.y;
      vec2 way=normalize(site.xz);
      float gone=dot(SLANT,way)*drop, soft=.01+.004*drop;
      eaves=smoothstep(-soft,soft,gone-out_);
      nook=1.-.62*exp(-drop/(.9*out_+.02));
    }
    vec3 ink=grey*mix(vec3(1.01,.995,1.04),vec3(1.004,1.,.967),grey);
    Matter m=Matter(ink,relief,.85);
    // Projectors hidden in the slabs keep the paper white all the way down, and take over in a storm.
    vec3 lit=incoming(site,n,m,light)+vec3(1.,.94,.85)*(.10+.30*lamp)*mix(.55,1.,nook);
    lit=min(lit,vec3(.82))+.18*(1.-exp(-max(vec3(0.),lit-.82)*5.5));
    gl_FragColor=vec4(m.albedo*lit,1.);
  }`

/** The mipmaps of a one-channel picture, averaged as light: from afar, fine hatching keeps its true grey. */
function average(renderer:T.WebGLRenderer,map:T.Texture){
  renderer.initTexture(map)
  const gl=renderer.getContext() as WebGL2RenderingContext
  const {width,height}=map.image as HTMLImageElement
  const program=gl.createProgram()!
  for(const [type,source] of [[gl.VERTEX_SHADER,`#version 300 es
    void main(){gl_Position=vec4(vec2(gl_VertexID&1,gl_VertexID>>1)*4.-1.,0.,1.);}`],[gl.FRAGMENT_SHADER,`#version 300 es
    precision highp float;
    uniform sampler2D map;
    out vec4 colour;
    void main(){
      ivec2 p=2*ivec2(gl_FragCoord.xy), last=textureSize(map,0)-1;
      float sum=0.;
      for(int i=0;i<4;i++)sum+=pow(texelFetch(map,min(p+ivec2(i&1,i>>1),last),0).r,2.2);
      colour=vec4(pow(sum*.25,1./2.2));
    }`]] as const){
    const shader=gl.createShader(type)!
    gl.shaderSource(shader,source)
    gl.compileShader(shader)
    gl.attachShader(program,shader)
    gl.deleteShader(shader)
  }
  gl.linkProgram(program)
  gl.useProgram(program)
  gl.bindVertexArray(null)
  for(const state of [gl.DEPTH_TEST,gl.STENCIL_TEST,gl.SCISSOR_TEST,gl.BLEND,gl.CULL_FACE])gl.disable(state)
  gl.colorMask(true,true,true,true)
  gl.activeTexture(gl.TEXTURE0)
  const texture=(renderer.properties.get(map) as {__webglTexture:WebGLTexture}).__webglTexture
  gl.bindTexture(gl.TEXTURE_2D,texture)
  const target=gl.createFramebuffer()
  gl.bindFramebuffer(gl.FRAMEBUFFER,target)
  for(let level=1;Math.max(width,height)>>level;level++){
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_BASE_LEVEL,level-1)
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAX_LEVEL,level-1)
    gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,texture,level)
    gl.viewport(0,0,Math.max(1,width>>level),Math.max(1,height>>level))
    gl.drawArrays(gl.TRIANGLES,0,3)
  }
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_BASE_LEVEL,0)
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAX_LEVEL,1000)
  gl.deleteFramebuffer(target)
  gl.deleteProgram(program)
  renderer.resetState()
}

type Point={p:T.Vector3; n:T.Vector3; uv:[number,number]; texel:[number,number]; above?:[number,number]}

/** The surfaces of the pole and of its foot: those drawn from the whole picture, those from the sharp one. */
function carve(relief:Relief){
  const {down,seams,radii,joins,axis,centres,pictures:{whole,near,wide,tall,pad,sharp,low,band}}=relief
  const {height,rise,from,foot}=totem, top=rise+height, last=down.length-1
  const upper=new Strips(), lower=new Strips(), eaves=new Map<Strips,number[]>([[upper,[]],[lower,[]]])
  const up=new T.Vector3(0,1,0)
  const first=from+T.MathUtils.degToRad(centres[0])
  const sway=down.map((_,j)=>tangent(first).multiplyScalar(axis[0][j]).addScaledVector(radial(first),-axis[1][j]))
  const step=(j:number)=>j>=0 && j<last && down[j+1]-down[j]<1e-6
  const seam=(i:number,j:number)=>from+(i<0?seams[3][j]-turn:seams[i][j])
  const at=(a:number,r:number,j:number)=>radial(a).multiplyScalar(r).add(sway[j]).setY(top-down[j])
  const bridge=(s:number)=>T.MathUtils.smoothstep(s,.5,1)
  const width=(i:number,s:number,j:number)=>radii[i][j]+joins[i][j]*bridge(s)-joins[(i+3)%4][j]*bridge(1-s)
  const on=(i:number,s:number,j:number)=>at(T.MathUtils.lerp(seam(i-1,j),seam(i,j),s),width(i,s,j),j)
  function add(part:Strips,q:Point){
    part.vertex(q.p,q.n,q.uv,q.texel)
    eaves.get(part)!.push(...q.above??[0,0])
  }
  function quad(part:Strips,corners:Point[]){
    const i=part.positions.length/3
    for(const q of corners)add(part,q)
    part.indices.push(i,i+1,i+2,i,i+2,i+3)
  }
  // Plain ink, from the unused corner of the sharp picture.
  const ink:[number,number]=[1-20/near[0],1-(band.rows[0]+band.height/2)/near[1]]
  const cells=18, split=down.findIndex(d=>d>height*(1-sharp)+.03)
  for(let i=0;i<4;i++){
    const r=radii[i]
    for(const [part,start,stop] of [[upper,0,split],[lower,split,last]] as const){
      const base=part.positions.length/3
      let edge=-1
      for(let j=0;j<start;j++)if(step(j)&&r[j]>r[j+1]+.004)edge=j
      for(let j=start;j<=stop;j++){
        if(step(j-1)&&r[j-1]>r[j]+.004)edge=j-1
        // The slope of the face, without looking across a step.
        let j0=j, j1=j
        for(let k=0;k<2;k++){
          if(j0>0&&!step(j0-1))j0--
          if(j1<last&&!step(j1))j1++
        }
        const above:[number,number]=edge<0?[0,0]:[top-down[edge],Math.max(.001,r[edge]-r[j])]
        for(let k=0;k<=cells;k++){
          const s=k/cells, a=T.MathUtils.lerp(seam(i-1,j),seam(i,j),s), p=on(i,s,j)
          const n=on(i,s+.02,j).sub(on(i,s-.02,j)).cross(on(i,s,j0).sub(on(i,s,j1))).normalize()
          const uv:[number,number]=part===upper
            ? [(i*(wide+2*pad)+pad+s*wide)/whole[0],1-(pad+down[j]/height*tall)/whole[1]]
            : [(i*(low[0]+2*pad)+pad+s*low[0])/near[0],1-(pad+low[1]-(1-down[j]/height)/sharp*low[1])/near[1]]
          add(part,{p,n,uv,texel:poleTexel(a,p.y),above})
        }
        if(j<stop&&!step(j))for(let k=0;k<cells;k++){
          const v=base+(j-start)*(cells+1)+k
          part.indices.push(v,v+cells+1,v+1,v+1,v+cells+1,v+cells+2)
        }
      }
    }
    const plain=(a:number,r:number,j:number,n:T.Vector3):Point=>{
      const p=at(a,r,j)
      return {p,n,uv:ink,texel:poleTexel(a,p.y)}
    }
    // The flank between two lengths of different radius.
    const next=(i+1)%4, mine=(j:number)=>width(i,1,j), other=(j:number)=>width(next,0,j)
    for(let j=0;j<last;j++){
      if(step(j))continue
      const [a,b]=[seam(i,j),seam(i,j+1)]
      const n=tangent(a).multiplyScalar(mine(j)+mine(j+1)>other(j)+other(j+1)?1:-1)
      quad(lower,[plain(a,mine(j),j,n),plain(a,other(j),j,n),plain(b,other(j+1),j+1,n),plain(b,mine(j+1),j+1,n)])
    }
    // Ledges at the steps, then the top.
    for(let j=0;j<last;j++)if(step(j)&&Math.abs(r[j]-r[j+1])>.002){
      const n=up.clone().multiplyScalar(r[j+1]>r[j]?1:-1)
      for(let k=0;k<cells;k++){
        const [s,S]=[k,k+1].map(c=>c/cells), [a,b]=[s,S].map(s=>T.MathUtils.lerp(seam(i-1,j),seam(i,j),s))
        quad(lower,[plain(a,width(i,s,j),j,n),plain(b,width(i,S,j),j,n),plain(b,width(i,S,j+1),j,n),plain(a,width(i,s,j+1),j,n)])
      }
    }
    for(let k=0;k<cells;k++){
      const [a,b,hub]=[on(i,k/cells,0),on(i,(k+1)/cells,0),at(0,0,0)].map((p):Point=>({p,n:up,uv:ink,texel:crownTexel(p.x,p.z)}))
      quad(lower,[hub,a,b,b])
    }
  }
  // The frieze around the foot, above a fine dark joint.
  const joint=.02, slices=[...Array.from({length:97},(_,i)=>i/96),band.half/band.length].sort((a,b)=>a-b)
  for(let k=1;k<slices.length;k++){
    const [f,F]=[slices[k-1],slices[k]]
    if(F-f<1e-6)continue
    const second=(f+F)/2>band.half/band.length?1:0
    const side=(f:number,y:number):Point=>{
      const a=from+f*turn, t=(y-joint)/(rise-joint)
      return {p:radial(a).multiplyScalar(foot).setY(y),n:radial(a),texel:footTexel(a,y),
        uv:[(pad+f*band.length-second*band.half)/near[0],1-(band.rows[second]+(1-t)*band.height)/near[1]]}
    }
    quad(lower,[side(f,joint),side(F,joint),side(F,rise-.011),side(f,rise-.011)])
    const under=(f:number,y:number):Point=>({...side(f,y),p:radial(from+f*turn).multiplyScalar(foot-.02).setY(y),uv:ink})
    quad(lower,[under(f,0),under(F,0),under(F,joint+.01),under(f,joint+.01)])
  }
  return {upper,lower,eaves}
}

export function createTotem(light:ReturnType<typeof daylightUniforms>){
  const small=matchMedia('(pointer:coarse)').matches?'-small':''
  const group=new T.Group()
  group.name='Totem'
  const pictures=['whole','near'].map(name=>{
    const map=new T.TextureLoader().load(`/totem/${name}${small}.webp`)
    map.format=T.RedFormat
    map.anisotropy=8
    return map
  })
  new T.FileLoader().setResponseType('json').load('/totem/relief.json',data=>{
    const {upper,lower,eaves}=carve(data as unknown as Relief)
    for(const [i,part] of [upper,lower].entries()){
      const material=new T.ShaderMaterial({vertexShader,fragmentShader,side:T.DoubleSide,
        uniforms:{...light,lamp:spotUniforms().lamp,drawing:{value:pictures[i]}}})
      const mesh=part.mesh(material)
      mesh.geometry.setAttribute('above',new T.Float32BufferAttribute(eaves.get(part)!,2))
      mesh.raycast=()=>{}
      group.add(mesh)
    }
  })
  // Plain drums to aim at.
  const {radius,foot,rise,height}=totem
  const body=[[radius+.05,height,rise],[foot,rise,0]].map(([r,h,y])=>
    new T.Mesh(new T.CylinderGeometry(r,r,h,48).translate(0,y+h/2,0)))
  return {group,body,prime(renderer:T.WebGLRenderer){for(const map of pictures)average(renderer,map)}}
}
