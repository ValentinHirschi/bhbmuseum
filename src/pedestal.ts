import * as T from 'three'
import {daylight,type daylightUniforms} from './spiralLight'
import {totem,turn} from './spiralPlan'
import {spotUniforms} from './spiralSpots'
import type {Strips} from './strips'

/*
 * The foot of the totem: a block of grey concrete with drawings of the totem carved in its side.
 * tools/prepare_totem.py turns the ink into the depth of the cut, down to 34 mm, and works out how much
 * of the skylight reaches the bottom of it. The shader looks into the cut along the line of sight.
 */
const n=(x:number)=>x.toFixed(4)
const vertexShader=/*glsl*/`
  attribute vec2 where;
  varying vec2 light,run;
  varying vec3 site,facing;
  void main(){
    light=where;
    run=uv;
    site=position;
    facing=normal;
    gl_Position=projectionMatrix*viewMatrix*vec4(site,1.);
  }`
const fragmentShader=/*glsl*/`
  struct Matter {vec3 albedo; vec3 normal; float roughness;};
  float eaves=1., nook=1.;
  varying vec2 light,run;
  varying vec3 site,facing;
  uniform sampler2D concrete,cut,carving,shade;
  uniform float lamp;
  ${daylight}
  const vec2 SIDE=vec2(${n(turn*totem.foot)},${n(totem.rise)});
  const float DEPTH=.034;
  /** Two unrelated passes of one tile, so that its clouds do not come back around the block. */
  vec3 poured(vec2 p){
    const mat2 aside=mat2(.8,.6,-.6,.8);
    vec3 a=texture2D(concrete,p/1.43).rgb-.5, b=texture2D(concrete,aside*p/3.1+vec2(.37,.61)).rgb-.5;
    return vec3(a.xy+.35*(b.xy*aside),.5*a.z+.75*b.z);
  }
  float hash(vec2 p){
    vec3 q=fract(p.xyx*vec3(.1031,.103,.0973));
    q+=dot(q,q.yzx+33.33);
    return fract((q.x+q.y)*q.z);
  }
  void main(){
    vec3 n=normalize(facing), normal=n;
    vec3 colour;
    float gone=0.;
    #ifdef SELF
      // Along the block, up, and out of it.
      vec3 along=vec3(n.z,0.,-n.x);
      vec2 at=vec2((run.x/${n(totem.foot)}-(${n(totem.from)}))/${n(turn)},site.y/SIDE.y);
      vec2 dx=dFdx(at), dy=dFdy(at);
      #define DEEP(p) (1.-textureGrad(carving,p,dx,dy).r)
      vec3 view=normalize(cameraPosition-site);
      // The way of the sight for a full depth, held back at grazing angles.
      vec2 slant_=-vec2(dot(view,along),view.y)/max(.14,dot(view,n))*DEPTH/SIDE;
      float pixel=length(fwidth(site));
      if(pixel<.012 && light.x<1.5){
        const int STEPS=26;
        float level=0., last=0., before=0.;
        for(int i=1;i<=STEPS;i++){
          level=float(i)/float(STEPS);
          float ground=DEEP(at+slant_*level);
          if(ground<=level){
            float over=level-ground, under=before-last;
            level=mix(last,level,under/max(1e-4,under+over));
            break;
          }
          last=level;
          before=ground;
        }
        at+=slant_*level*smoothstep(.012,.006,pixel);
      }
      // One texel of the carving, or one pixel when it is wider.
      vec2 d=max(vec2(1.)/vec2(textureSize(carving,0)),.7*vec2(length(vec2(dx.x,dy.x)),length(vec2(dx.y,dy.y))));
      gone=DEEP(at);
      vec2 slope=DEPTH*vec2(DEEP(at+vec2(d.x,0.))-DEEP(at-vec2(d.x,0.)),DEEP(at+vec2(0.,d.y))-DEEP(at-vec2(0.,d.y)))/(2.*d*SIDE);
      // Chiselled sides lose their steepness to the wear of the edge.
      slope*=1.6/max(1.6,length(slope));
      vec2 p=at*SIDE;
      vec3 skin=poured(p), broken=texture2D(cut,p/.92).rgb-.5;
      // Struck concrete outside, torn by the point inside.
      float torn=smoothstep(.03,.2,gone);
      vec2 grain=mix(.34*skin.xy,1.05*broken.xy,torn);
      normal=normalize(n+along*(slope.x+grain.x)+vec3(0.,1.,0.)*(slope.y-grain.y));
      nook=textureGrad(shade,at,dx,dy).r;
      nook*=mix(1.,.93+.5*broken.z,torn);
      // The sun comes from high up: each edge throws its shadow down the wall.
      vec3 toSun=normalize(vec3(SLANT.x,1.,SLANT.y));
      float facingSun=dot(n,toSun);
      if(sun>.001 && facingSun>.01 && pixel<.012){
        vec2 climb_=vec2(dot(toSun,along),toSun.y)/facingSun*DEPTH/SIDE;
        for(int i=1;i<=18;i++){
          float t=(float(i)-.5+.6*(hash(gl_FragCoord.xy)-.5))/18.;
          float over=gone*(1.-t)-DEEP(at+climb_*gone*t);
          eaves=min(eaves,1.-smoothstep(.0,.1,over));
        }
      }
      colour=mix(vec3(.665,.662,.647)+vec3(.24,.235,.225)*skin.z,vec3(.54,.536,.522)+.34*broken.z+.1*skin.z,torn);
      // Rain and hands: a little darker towards the floor and under the rim.
      colour*=1.-.07*smoothstep(.25,0.,site.y);
    #else
      vec3 skin=poured(site.xz);
      normal=normalize(n+.34*vec3(skin.x,0.,-skin.y));
      colour=vec3(.665,.662,.647)+vec3(.24,.235,.225)*skin.z;
    #endif
    Matter m=Matter(colour,normal,.8);
    // The projectors of the totem brush its foot too.
    vec3 lit=incoming(site,n,m,light)+vec3(1.,.94,.85)*(.03+.26*lamp)*nook*max(0.,.7+.5*normal.y);
    lit=min(lit,vec3(.93))+.07*(1.-exp(-max(vec3(0.),lit-.93)*14.3));
    colour=m.albedo*lit+(hash(gl_FragCoord.xy)+hash(gl_FragCoord.yx+71.3)-1.)*.0045;
    gl_FragColor=vec4(colour,1.);
  }`

export function createPedestal(light:ReturnType<typeof daylightUniforms>,top:Strips,side:Strips){
  const small=matchMedia('(pointer:coarse)').matches?'-small':'', loader=new T.TextureLoader()
  const load=(path:string,tile:boolean)=>{
    const map=loader.load(path)
    map.wrapS=T.RepeatWrapping
    if(tile)map.wrapT=T.RepeatWrapping
    else map.format=T.RedFormat
    map.anisotropy=8
    return {value:map}
  }
  const uniforms={...light,lamp:spotUniforms().lamp,
    concrete:load('/surfaces/spiral-concrete.jpg',true),cut:load('/surfaces/spiral-cut.jpg',true),
    carving:load(`/totem/carving${small}.webp`,false),shade:load(`/totem/shade${small}.webp`,false)}
  const group=new T.Group()
  group.name='Pedestal'
  for(const [part,defines] of [[top,{TOTEM:1}],[side,{SELF:1}]] as const){
    const mesh=part.mesh(new T.ShaderMaterial({vertexShader,fragmentShader,uniforms,defines}))
    mesh.raycast=()=>{}
    group.add(mesh)
  }
  return group
}
