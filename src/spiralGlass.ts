import * as T from 'three'
import {inner,roof} from './spiralPlan'
import type {Weather} from './weather'
import {daylight} from './spiralLight'
import {matter} from './spiralMatter'

// The landing and cabin leaves telescope together into the pockets at that stop.
const vertexShader=/*glsl*/`
  uniform vec3 ride;
  attribute vec4 part;
  varying vec3 p, n, detail, local;
  varying vec2 st;
  void main(){
    local=position;
    detail=part.xyz;
    st=uv;
    mat4 world=modelMatrix;
    #ifdef USE_INSTANCING
      world*=instanceMatrix;
    #endif
    n=mat3(world)*normal;
    p=(world*vec4(position,1.)).xyz;
    if(part.w>0. && sign(p.x)==ride.x && abs(p.y-ride.y-1.14)<1.15){
      p.z+=sign(p.z)*.91*ride.z*min(1.,(.978-abs(p.z))/.948);
    }
    gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
  }`

// Project the reflected ray onto the inner drum, floor or skylight. Reproject
// that same point from both probes before interpolating up the shaft.
const hall=/*glsl*/`
  uniform vec3 ride;
  uniform samplerCube plaza, middle, upper;
  varying vec3 p, n, detail;
  varying vec2 st;
  float hash(vec2 v){
    vec3 q=fract(v.xyx*vec3(.1031,.103,.0973));
    q+=dot(q,q.yzx+33.33);
    return fract((q.x+q.y)*q.z);
  }
  vec3 surroundings(vec3 ray,float blur){
    float a=max(.00001,dot(ray.xz,ray.xz)), b=dot(p.xz,ray.xz);
    float t=(sqrt(max(0.,b*b+a*(${(inner*inner).toFixed(3)}-dot(p.xz,p.xz))))-b)/a;
    float limit=ray.y>0. ? ${(roof+1.6).toFixed(2)}-p.y : p.y;
    vec3 hit=p+ray*min(t,limit/max(abs(ray.y),.00001));
    vec3 q=hit-vec3(0.,7.5,0.);
    vec3 centre=textureLod(middle,q,blur).rgb;
    if(p.y<7.5) return mix(textureLod(plaza,q+vec3(0.,6.,0.),blur).rgb,centre,smoothstep(1.5,7.5,p.y));
    return mix(centre,textureLod(upper,q-vec3(0.,6.,0.),blur).rgb,smoothstep(7.5,13.5,p.y));
  }`

const glazing=/*glsl*/`
  ${hall}
  void main(){
    vec3 v=normalize(cameraPosition-p);
    float c=clamp(dot(v,n),0.,1.);
    vec3 ray=reflect(-v,n);
    vec3 reflected=surroundings(ray,.62+.55*smoothstep(.74,.95,ray.y));
    // The skylight is much brighter than painted plaster, even though
    // both have already been compressed for display in the hall.
    reflected+=max(0.,reflected.b-reflected.r)*.55;
    // A closed solid with back-face culling. Account for both interfaces
    // once, on the visible face, including when seen from inside the car.
    float f=.034+.966*pow(1.-c,5.);
    float fresnel=2.*f/(1.+f);
    vec2 d=(.5-abs(st-.5))*detail.xy;
    float edge=min(d.x,d.y);
    float px=max(fwidth(edge),.0001);
    float polish=1.-smoothstep(.0008-px*.5,.0015+px*.5,edge);
    polish*=min(1.,.0015/px);
    // The long optical path is only visible through a sawn edge. The
    // narrow line down its centre is the interlayer of the laminate.
    if(detail.z<0.){
      float seam=1.-smoothstep(.00035,.0011+px,abs(st.x-.5)*-detail.z);
      vec3 green=mix(vec3(.29,.49,.435),vec3(.56,.74,.675),c);
      gl_FragColor=vec4(mix(green-.14*seam,reflected,.22+.6*f)+.16*polish,.81);
    }else{
      float bevel=polish*.45;
      vec3 tint=vec3(.005,.002,.003);
      gl_FragColor=vec4(mix(reflected-tint/max(.06,fresnel),vec3(.34,.59,.51),bevel),fresnel+bevel*(1.-fresnel));
    }
  }`

const brushed=/*glsl*/`
  ${hall}
  varying vec3 local;
  void main(){
    vec3 v=normalize(cameraPosition-p), normal=normalize(n);
    float facing=clamp(dot(v,normal),0.,1.);
    vec3 axis=detail.y<.5?vec3(1,0,0):detail.y<1.5?vec3(0,1,0):vec3(0,0,1);
    vec3 across=cross(normal,axis);
    vec3 ray=reflect(-v,normal);
    // The lobe spreads across the brushing, retaining detail along it.
    vec3 spread=across*.11;
    vec3 image=.5*surroundings(ray,1.85)+.25*(surroundings(ray+spread,2.25)+surroundings(ray-spread,2.25));
    float line=dot(local,across);
    float hair=(hash(vec2(floor(2200.*line),floor(470.*line)))-.5)*.081;
    hair*=1.-smoothstep(.0003,.002,fwidth(line));
    image=mix(image,vec3(dot(image,vec3(.26,.61,.13))),.45);
    vec3 satin=max(vec3(.092),image*1.35-.418)+.068*normal.y+hair;
    if(detail.z>.5 && abs(normal.z)>.98){
      vec2 q=st-.5;
      float r=length(q);
      vec2 radial=q/max(.0001,r);
      vec3 lathe=surroundings(ray+vec3(radial,0.)*.48,2.);
      satin=mix(satin,lathe,.46)-.19*exp(-r*8.)-.16*smoothstep(.45,.51,r);
    }
    satin=mix(satin,image,.62*pow(1.-facing,4.));
    vec3 steel=satin*vec3(.987,.995,1.)*detail.x;
    // At a distance the bead below the cap and the highlight on the
    // rounded lip cover only part of a pixel. Blend into the brushed body.
    if(detail.z<0.){
      float pixel=length(cameraPosition-p)*max(length(dFdx(v)),length(dFdy(v)));
      float scale=abs(v.z)/max(.00001,pixel*length(v.yz));
      float coverage=smoothstep(.25,2.3,-detail.z*scale);
      // Preserve the broad reflections while the flat of the cap still resolves.
      float flatFace=1.-smoothstep(.03,.22,length(fwidth(normal)));
      coverage=max(coverage,.62*flatFace*smoothstep(.6,2.5,.011*scale));
      vec3 mean=surroundings(vec3(-v.x,.18,sign(p.z)),4.);
      steel=mix(max(vec3(.12),mean*.95-.1),steel,coverage);
    }
    float y=p.y-ride.y;
    float lamp=exp(-9.*abs(y-2.35))*(1.-smoothstep(1.09,1.26,max(abs(p.x),abs(p.z)+.11)));
    steel+=vec3(.32,.29,.235)*lamp;
    if(detail.x>1.5){
      float border=min(1.-abs(p.x),.86-abs(p.z));
      steel=vec3(1.,.986,.932)-.08*exp(-max(0.,border)*19.);
    }
    gl_FragColor=vec4(steel,1.);
  }`

const paving=/*glsl*/`
  ${hall}
  #ifdef STONE
    ${matter}
    ${daylight}
  #endif
  void main(){
    vec2 q=p.xz;
    bool cabin=abs(p.x)<1.15;
    float landing=${inner.toFixed(2)}-length(q);
    float width=max(.0001,fwidth(landing));
    float lip=1.-smoothstep(.018-width,.018+width,landing);
    #ifdef STONE
    if(!cabin && n.y>.5){
      // The deck lies inside IN, clear of the guard test in sunlight().
      Matter m=matter(p,st,n);
      vec3 view=normalize(cameraPosition-p);
      // The probes see the open landing without a parapet in the way.
      vec3 glint=surroundings(reflect(-view,m.normal),2.+3.*m.roughness);
      float angle=1.-clamp(dot(m.normal,view),0.,1.);
      float shine=.022+.22*(1.-m.roughness)*pow(angle,5.);
      vec3 colour=m.albedo*incoming(p,n,m,st)+shine*glint;
      colour=min(colour,vec3(.93))+.07*(1.-exp(-max(vec3(0.),colour-.93)*14.3));
      float foot=max(0.,.93-abs(p.z));
      float threshold=max(0.,abs(p.x)-1.27);
      colour*=1.-.18*exp(-foot*18.)-.22*exp(-threshold*5.);
      gl_FragColor=vec4(colour*(1.-.35*lip),1.);
      return;
    }
    #endif
    float z=(cabin?.98:.94)-abs(p.z);
    float x=cabin?1.12-abs(p.x):min(abs(p.x)-1.27,${inner.toFixed(2)}-abs(p.x));
    float trim=1.-.19*exp(-max(z,0.)*14.)-.17*exp(-max(x,0.)*6.);
    float joint=abs(fract((abs(q.x)-1.27)/1.3+.5)-.5)*1.3;
    float px=max(.0001,fwidth(q.x));
    float line=(1.-smoothstep(.001-px*.5,.001+px*.5,joint))*min(1.,.002/px);
    vec2 cell=mat2(.87,.5,-.5,.87)*q*94.;
    vec2 offset=vec2(hash(floor(cell)+8.),hash(floor(cell)-3.))-.5;
    float fleck=(hash(floor(cell))-.63)*(1.-smoothstep(.02,.32,length(fract(cell)-.5-offset*.68)));
    float grain=hash(floor(q*560.))-.5;
    float tone=.847+fleck*.29*(1.-smoothstep(.003,.019,length(fwidth(q))));
    tone+=grain*.06*(1.-smoothstep(.001,.004,length(fwidth(q))));
    if(!cabin)tone-=.31*line;
    vec3 sky=surroundings(vec3(0.,1.,0.),4.);
    float light=dot(sky,vec3(.2,.6,.2));
    vec3 stone=vec3(1.,.992,.965)*tone*trim*(.57+.57*light);
    if(cabin)stone=mix(stone,vec3(.94,.919,.88)*trim,.45);
    if(n.y<.5){
      float bounce=.93+.07*n.y+.054*abs(p.z)-.06*exp(-x*1.6)-.09*line;
      stone=vec3(.84,.828,.813)*bounce*trim*(.68+.38*light);
      stone*=mix(vec3(.73,.86,.98),vec3(1.),smoothstep(.08,.48,light));
    }else{
      vec3 ray=reflect(normalize(p-cameraPosition),n);
      vec3 glint=surroundings(ray,2.85);
      stone+=.16*(glint-.68)*smoothstep(.0,.4,ray.y);
      stone=mix(stone,glint*.73,lip);
    }
    gl_FragColor=vec4(stone,1.);
  }`

export function finishes(scene:T.Scene,structure:T.Group){
  const size=matchMedia('(pointer:coarse)').matches?96:192
  const probes=[1.5,7.5,13.5].map(y=>{
    const target=new T.WebGLCubeRenderTarget(size,{generateMipmaps:true,minFilter:T.LinearMipmapLinearFilter})
    const camera=new T.CubeCamera(.05,80,target)
    camera.position.y=y
    return camera
  })
  const ride=new T.Vector3()
  const [plaza,middle,upper]=probes.map(p=>({value:p.renderTarget.texture}))
  const uniforms={plaza,middle,upper,ride:{value:ride}}
  const glass=new T.ShaderMaterial({vertexShader,fragmentShader:glazing,uniforms,transparent:true,depthWrite:false})
  const steel=new T.ShaderMaterial({vertexShader,fragmentShader:brushed,uniforms})
  // Borrow the existing atlas, surface maps and live weather uniforms.
  const floor=scene.children.find((o):o is T.Mesh<T.BufferGeometry,T.ShaderMaterial> =>
    o instanceof T.Mesh && o.material instanceof T.ShaderMaterial && o.material.defines.STONE===1)?.material
  const stone=new T.ShaderMaterial({vertexShader,fragmentShader:paving,
    defines:floor?.defines??{},uniforms:{...floor?.uniforms,...uniforms}})
  let sky='',requested='',timer=0
  function invalidate(){
    clearTimeout(timer)
    sky=requested=''
  }
  function capture(renderer:T.WebGLRenderer,weather:Weather,redraw:()=>void){
    const key=weather.kind+weather.cover
    if(requested===key)return
    requested=key
    clearTimeout(timer)
    if(sky===key)return
    // Dragging the cloud slider should only trigger a capture on settling.
    if(sky && weather.kind==='clouds'){
      timer=window.setTimeout(()=>{invalidate();redraw()},125)
      return
    }
    const clear=renderer.autoClear
    structure.visible=false
    renderer.autoClear=true
    try{
      for(const probe of probes)probe.update(renderer,scene)
      sky=key
    }finally{
      structure.visible=true
      renderer.autoClear=clear
    }
  }
  return {glass,steel,stone,ride,capture,invalidate}
}
