import * as T from 'three'
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js'
import {end,height,outer,pitch,polar,radial,roof,turn} from './spiralPlan'

/** A work on the ramp's wall: angle and height of its centre, outside of its frame, how far it stands off. */
export type Place={a:number; y:number; w:number; h:number; depth:number}

// Each cell along the unrolled ramp holds the only work whose lamp can reach it:
// row 0 the work (angle, height, half width, half height), row 1 its lamp (radius, height, relief).
const cells=512
const plan=new Float32Array(cells*2*4)
const hung=new T.DataTexture(plan,cells,2,T.RGBAFormat,T.FloatType)
const uniforms={hung:{value:hung},lamp:{value:1}}
// Electric light on the curved wall from the spots over the ramp's works.
export const spotUniforms=()=>uniforms
/** The eye opens as the sky darkens, and the lamps count for more. */
export function dimSpots(daylight:number){
  uniforms.lamp.value=1+.8*(1-daylight)
}

const lean=Math.tan(Math.PI/6), below=.20
/** Under the soffit of the turn above, or on an arm from the high wall of the last turn. */
export function lampOver({a,y}:Place){
  const arm=a+turn>end
  const up=arm?Math.min(y+2.18,roof-.16):height(a+turn)-.43-.21
  return {arm,y:up,r:outer-(up-y+below)*lean}
}

export function aimSpots(places:Place[]){
  for(let i=0;i<cells;i++){
    const a=(i+.5)/cells*end
    const near=places.reduce((p,q)=>Math.abs(q.a-a)<Math.abs(p.a-a)?q:p)
    const {r,y}=lampOver(near)
    plan.set([near.a,near.y,near.w/2,near.h/2],i*4)
    plan.set([r,y,near.depth,1],(cells+i)*4)
  }
  hung.needsUpdate=true
}

/** The fittings: a slim white barrel on a short stem, its lens set back from the lip. */
export function fixtures(places:Place[]){
  const white:T.BufferGeometry[]=[],lenses:T.BufferGeometry[]=[]
  const up=new T.Vector3(0,1,0)
  const rod=(from:T.Vector3,to:T.Vector3,r:number,R=r)=>{
    const d=to.clone().sub(from)
    return new T.CylinderGeometry(R,r,d.length(),20).applyQuaternion(new T.Quaternion().setFromUnitVectors(up,d.clone().normalize()))
      .translate(...from.clone().addScaledVector(d,.5).toArray())
  }
  for(const place of places){
    const {arm,r,y}=lampOver(place), {a}=place
    const pin=polar(a,r,y), out=radial(a)
    const dir=polar(a,outer,place.y-below).sub(pin).normalize()
    const at=(t:number)=>pin.clone().addScaledVector(dir,t)
    white.push(rod(at(-.085),at(.075),.031),rod(at(-.092),at(-.085),.024,.031))
    if(arm){
      const wall=polar(a,outer,y+.05)
      white.push(rod(pin.clone().setY(y+.05),wall,.0075),rod(pin,pin.clone().setY(y+.055),.0075),
        rod(wall.clone().addScaledVector(out,-.016),wall,.043))
    }else white.push(rod(pin,pin.clone().setY(y+.2),.0075),rod(pin.clone().setY(y+.192),pin.clone().setY(y+.212),.043))
    lenses.push(new T.CircleGeometry(.026,20).applyQuaternion(new T.Quaternion().setFromUnitVectors(new T.Vector3(0,0,1),dir))
      .translate(...at(.0755).toArray()))
  }
  const body=new T.Mesh(mergeGeometries(white),new T.MeshStandardMaterial({color:0xf4f3ef,emissive:0x33322f,roughness:.5}))
  const lens=new T.Mesh(mergeGeometries(lenses),new T.MeshBasicMaterial({color:0xfff3dc,toneMapped:false}))
  for(const mesh of [body,lens])mesh.raycast=()=>{}
  return [body,lens]
}

export const spots=/*glsl*/`
  uniform sampler2D hung;
  uniform float lamp;
  /** Added to the daylight, before the albedo. */
  vec3 spots(vec3 site,vec3 n,Matter m){
    float reach=length(site.xz);
    if(reach<10.4)return vec3(0.);
    float a=atan(-site.z,site.x);
    if(a<0.)a+=${turn.toFixed(6)};
    a+=${turn.toFixed(6)}*floor((site.y+.25-a*${(pitch/Math.PI).toFixed(6)})/${(2*pitch).toFixed(1)});
    if(a<0.||a>=${end.toFixed(6)})return vec3(0.);
    int cell=int(a*${(cells/end).toFixed(6)});
    vec4 work=texelFetch(hung,ivec2(cell,0),0), head=texelFetch(hung,ivec2(cell,1),0);
    // Around the work: x along the wall, y up, z towards the void.
    vec3 p=vec3((a-work.x)*${outer.toFixed(1)},site.y-work.y,${outer.toFixed(1)}-reach);
    if(abs(p.x)>work.z+2.4||head.w<.5)return vec3(0.);
    vec3 source=vec3(0.,head.y-work.y,${outer.toFixed(1)}-head.x);
    vec3 axis=vec3(0.,${(-below).toFixed(2)},0.)-source;
    float throwing=length(axis);
    axis/=throwing;
    vec3 ray=p-source;
    float along=max(.01,dot(ray,axis));
    // A lens framed on the work: even over it, then a soft edge, shorter above the frame.
    vec2 off=vec2(ray.x,dot(ray,vec3(0.,-axis.z,axis.y)))/along*throwing;
    vec2 size=vec2(work.z+.24,-axis.z*work.w+(off.y>0.?.09:.24));
    // Nothing behind the lens: the ceiling is only a hand away.
    float beam=along<.03?0.:exp(-1.05*pow(dot(off/size,off/size),1.15));
    vec3 light=normalize(vec3(cos(work.x)*head.x,head.y,-sin(work.x)*head.x)-site);
    float falling=throwing*throwing/dot(ray,ray);
    float grazing=max(0.,dot(m.normal,light))/-axis.z;
    // The frame stands off the hollow of the wall, a little more at its centre.
    float relief=head.z+max(0.,work.z*work.z-p.x*p.x)*${(1/(2*outer)).toFixed(5)};
    float foot=-work.w-relief*ray.y/ray.z;
    float soft=.014+.10*max(0.,-work.w-p.y);
    float shade=smoothstep(foot-soft,foot+soft,p.y)*(1.-smoothstep(work.w-.01,work.w+.01,p.y))
      *(1.-smoothstep(work.z-.012,work.z+.022,abs(p.x)));
    if(p.z>.2)shade=0.;
    float level=beam*falling*grazing*(1.-.93*shade);
    // What the wall and the work send back to the floor beside them.
    vec2 pool=vec2(p.x/(work.z+.9),(p.y+1.5)/1.1);
    level+=.10*exp(-dot(pool,pool)-1.1*p.z);
    return vec3(1.,.915,.80)*level*lamp*.19;
  }`
