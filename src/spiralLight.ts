import * as T from 'three'
import {end,inner,outer,pitch,roof,totem,turn} from './spiralPlan'
import type {IUniform} from 'three'

/*
 * The daylight in the rotunda, computed in Cycles by tools/bake_rotunda.mjs from the geometry
 * of rotunda.ts. The atlas holds three long charts laid out along the ramp (angle × section):
 * the band (soffit, slab edge, parapet), the floor and the wall. The plaza, the ceiling and
 * the door reveals are packed below. The sun's own patches stay analytic, so that they keep
 * the crisp shadow of the glazing bars. Their bounce is baked apart from the light of the sky.
 */
export const atlas={width:2048,height:656}
const data=(withTotem:boolean)=>`/rotunda/light${withTotem?'-totem':''}.dat`
/** First row, rows, and the angle at which the section changes shape. */
export const rows={band:[4,128,Math.PI],floor:[140,72,1e3],wall:[220,128,end-2*Math.PI]} as const
export type Chart=keyof typeof rows
const pad=8, span=end+Math.PI, columns=atlas.width-3*pad
/** Texel column of an angle. 'mid' tells the two sides of a break apart. */
export const column=(chart:Chart,a:number,mid=a)=>4+(a+Math.PI)/span*columns+(mid>rows[chart][2]?pad:0)
export const plaza={x:4,y:356,size:288}, plazaReach=outer+.05
export const canopy={x:304,y:356,width:512,height:80}
export const small={x:304,y:452}
/** The totem: height along x and angle along y for its pole, the other way round for its foot. */
export const pole={x:824,y:360,width:900,height:64}, foot={x:1732,y:360,width:306,height:12}
export const stand={x:1732,y:378,width:306,height:16}, crown={x:1732,y:400,size:32}
const share=(a:number)=>(a-totem.from)/turn
export const poleTexel=(a:number,y:number):[number,number]=>[pole.x+pole.width*(y-totem.rise)/totem.height,pole.y+pole.height*share(a)]
export const footTexel=(a:number,y:number):[number,number]=>[foot.x+foot.width*share(a),foot.y+foot.height*(1-y/totem.rise)]
export const standTexel=(a:number,r:number):[number,number]=>
  [stand.x+stand.width*share(a),stand.y+stand.height*Math.max(0,(r-totem.radius)/(totem.foot-totem.radius))]
export const crownTexel=(x:number,z:number):[number,number]=>
  [crown.x+crown.size*(.5+x/2.9),crown.y+crown.size*(.5+z/2.9)]

// Rows of the band at its corners: wall, slab edge, floor level, cap, cap, foot of the guard.
export const band={soffit:54,level:68,lip:92,back:104}
/** More texels where wall and floor, or wall and soffit, meet. */
const {clamp}=T.MathUtils
export const wallRow=(f:number)=>rows.wall[1]*(.2*clamp(f/.1,0,1)+.6*clamp((f-.1)/.8,0,1)+.2*clamp((f-.9)/.1,0,1))
export const floorRow=(r:number)=>{
  const f=(r-inner)/(outer-inner)
  return rows.floor[1]*(.3*clamp(f/.18,0,1)+.4*clamp((f-.18)/.67,0,1)+.3*clamp((f-.85)/.15,0,1))
}

/** The skylight: clear radius, height of its glazing at a given radius. */
export const oculus={radius:7.14,curb:roof+1.02,slope:.2,rings:[1.6,3.5,5.53]}
export const glazing=(r:number)=>oculus.curb+(oculus.radius-r)*oculus.slope
/** Horizontal shift towards the sun for each metre climbed: 73° above the horizon, a June noon. */
export const slant=[-.239,.182]

export const daylightUniforms=()=>({sun:{value:1},daylight:{value:1},gloom:{value:new T.Vector3(1,1,1)},
  lightMap:{value:null as T.Texture|null},leanMap:{value:null as T.Texture|null}})

/** Clouds hide the sun, a storm darkens the sky. Returns the level of the sky, 1 on a clear day. */
export function lightWeather(uniforms:Record<'sun'|'daylight',IUniform<number>>&{gloom:IUniform<T.Vector3>},cover:number,storm:number){
  uniforms.sun.value=(1-cover)**1.3
  // The eye adapts to a storm, and slate clouds take the warmth away.
  uniforms.gloom.value.set(1-.035*cover-.08*storm,1-.008*cover-.045*storm,1+.018*cover)
  // A white sky is brighter than a blue one, and makes up for part of the lost sun.
  return uniforms.daylight.value=1+.45*cover-.74*storm
}

/** Load the baked maps. Three's loading manager waits for them like for any texture. */
export function loadLight(uniforms:ReturnType<typeof daylightUniforms>,withTotem:boolean){
  const file=data(withTotem), manager=T.DefaultLoadingManager, {width,height:tall}=atlas, count=width*tall
  manager.itemStart(file)
  const decode=async()=>{
    const response=await fetch(file)
    if(!response.ok||!response.body)throw Error(response.statusText)
    // Safari only has the native decoder since 16.4.
    const bytes='DecompressionStream' in globalThis
      ? new Uint8Array(await new Response(response.body.pipeThrough(new DecompressionStream('deflate'))).arrayBuffer())
      : (await import('three/addons/libs/fflate.module.js')).unzlibSync(new Uint8Array(await response.arrayBuffer()))
    const head=new Float32Array(bytes.slice(0,16).buffer), w=width/4, h=tall/4
    let at=16
    const next=(size:number)=>bytes.subarray(at,at+=size)
    // 12 bits on a square-root scale, stored as differences with the neighbouring texels.
    const plane=(scale:number,out:Uint16Array,channel:number,tint?:Uint8Array)=>{
      const low=next(count),high=next(count),row=new Uint16Array(width+1)
      for(let y=0,i=0;y<tall;y++)for(let x=0,left=0,corner=0;x<width;x++,i++){
        const above=row[x], v=(low[i]+(high[i]<<8)+left+above-corner)&65535
        corner=above;left=v;row[x]=v
        const value=(v/4095)**2*scale
        if(!tint)out[i*4+channel]=half(value)
        else{
          const j=(y>>2)*w+(x>>2)
          out[i*4]=half(value*(.75+tint[j]/510))
          out[i*4+1]=half(value)
          out[i*4+2]=half(value*(.75+tint[j+w*h]/510))
        }
      }
    }
    const data=new Uint16Array(count*4), tint=next(2*w*h)
    plane(head[0],data,0,tint)
    plane(head[1],data,3)
    const map=new T.DataTexture(data,width,tall,T.RGBAFormat,T.HalfFloatType)
    map.magFilter=T.LinearFilter
    map.minFilter=T.LinearMipmapLinearFilter
    map.generateMipmaps=true
    const lean=new T.DataTexture(next(4*w*h).slice(),w,h)
    lean.magFilter=lean.minFilter=T.LinearFilter
    map.needsUpdate=lean.needsUpdate=true
    uniforms.lightMap.value=map
    uniforms.leanMap.value=lean
  }
  decode().catch(()=>manager.itemError(file)).finally(()=>manager.itemEnd(file))
}
const half=T.DataUtils.toHalfFloat

const n=(x:number)=>x.toFixed(4)
export const daylight=/*glsl*/`
  uniform float sun, daylight;
  uniform vec3 gloom;
  uniform sampler2D lightMap, leanMap;
  const float PI=3.14159265, IN=${n(inner)}, OUT=${n(outer)}, ROOF=${n(roof)}, END=${n(end)};
  const vec2 SLANT=vec2(${slant.map(n).join()});
  const vec2 ATLAS=vec2(${n(atlas.width)},${n(atlas.height)});

  const float POLE=${n(totem.radius)}, FOOT=${n(totem.foot)}, RISE=${n(totem.rise)}, CROWN=${n(totem.rise+totem.height)}, FROM=${n(totem.from)};

  // The balance of the photograph. In the bake, 1 is the brightness of the sky itself.
  // MIDTONE sets how bright an average wall prints, CONTRAST how far shade falls from it.
  const float CONTRAST=1.8, MIDTONE=.0033;
  const vec3 SUN=vec3(.6,.561,.504), SUN_BOUNCE=vec3(.65,.62,.575);
  // The stone of the floors, next to the white of the walls.
  const vec3 PALE=vec3(.80,.778,.74);

  // The plan's ramp: level landings every half turn, eased slopes in between.
  float climb(float a){
    float stop=floor(a/PI+.5), d=a-stop*PI, x=max(0.,abs(d)-.14);
    return a<=0.?0.:${n(pitch)}*(stop+sign(d)*(x<.14?x*x/.28:x-.07)/(PI-.42));
  }
  /** The angle along the ramp of the turn just under a point. */
  float winding(vec2 p,float y){
    float a=atan(-p.y,p.x);
    return a+2.*PI*floor((y*PI/${n(pitch)}-.3-a)/(2.*PI)+.5);
  }
  // How much of a bar of half-width w hides a sun of half-width b, at a distance d.
  float hides(float d,float w,float b){
    return smoothstep(-b,b,w-d)-smoothstep(-b,b,-w-d);
  }
  /** Sun through the skylight: its rim, its bars, then the guards and turns in the way. */
  float sunlight(vec3 site){
    vec2 q=site.xz+SLANT*(${n(oculus.curb)}+.6-site.y);
    float r=length(q);
    float rise=${n(oculus.curb)}+max(0.,${n(oculus.radius)}-r)*${n(oculus.slope)}-site.y;
    q=site.xz+SLANT*rise;
    r=length(q);
    // Half the true blur of the sun, so that the wheel of the skylight still reads on the plaza.
    float b=.01+.0026*rise;
    // The aperture is a short tube, the sun has to clear both of its ends.
    float lit=1.-smoothstep(${n(oculus.radius)}-b,${n(oculus.radius)}+b,r);
    vec2 low=site.xz+SLANT*(${n(roof+.5)}-site.y);
    lit*=1.-smoothstep(${n(oculus.radius)}-b,${n(oculus.radius)}+b,length(low));
    if(lit<.002)return 0.;
    // Bars are deeper than wide: across the sun, their flanks widen the shadow.
    vec2 way=q/max(r,.01), az=normalize(SLANT);
    float t=8.*atan(q.y,q.x), bar=abs(sin(t))*r*.125, main=step(0.,cos(t));
    float broad=abs(way.x*az.y-way.y*az.x), along=abs(dot(way,az));
    float shade=hides(bar,mix(.024,.045,main)+mix(.022,.039,main)*broad,b)*step(1.6,r);
    float ring=min(abs(r-3.5),abs(r-5.53));
    shade=max(shade,max(hides(ring,.03+.025*along,b),hides(abs(r-1.6),.07+.045*along,b)));
    lit*=1.-shade;
    #if defined(TOTEM) && !defined(SELF)
      // The totem and its foot, as two upright drums.
      vec2 way2=normalize(SLANT);
      float ahead=-dot(site.xz,way2), aside=abs(site.x*way2.y-site.z*way2.x);
      for(int i=0;i<2;i++){
        float R=i==0?POLE:FOOT, top=(i==0?CROWN:RISE)-site.y, half_=sqrt(max(0.,R*R-aside*aside));
        if(ahead+half_<=0. || top<.03)continue;
        float up=max(0.,ahead-half_)/length(SLANT), soft=.006+.0046*up;
        lit*=1.-smoothstep(-soft,soft,R-aside)*smoothstep(-soft,soft,top-up);
      }
    #endif
    float d=length(site.xz);
    float from=winding(site.xz,site.y);
    // Leaving the ramp, the ray passes above its guard, then below the rounded edge of the next turn.
    for(int i=0;i<2;i++){
      float R=i==0?8.04:IN;
      if(d<=R+.002)continue;
      float A=dot(SLANT,SLANT), B=dot(site.xz,SLANT), D=B*B-A*(d*d-R*R);
      if(D<=0. || B>=0.)return 0.;
      float up=(-B-sqrt(D))/A;
      vec2 at=site.xz+SLANT*up;
      float a=atan(-at.y,at.x);
      a=from+atan(sin(a-from),cos(a-from));
      float y=site.y+up, soft=.006+.017*up;
      if(i==0){
        float guard=smoothstep(-soft,soft,a*7.8);
        lit*=mix(1.,smoothstep(-soft,soft,y-climb(a)-1.06),guard);
      }
      else if(a+2.*PI<END)lit*=1.-smoothstep(-soft,soft,y-climb(a+2.*PI)+.2);
    }
    return lit;
  }
  // From the light of the bake to the screen: the shoulder of a photographic print. The
  // exposure follows the visitor a little, as an eye does, from the plaza up to the skylight.
  vec3 develop(vec3 light){
    float open=mix(.72,.54,smoothstep(1.,22.,cameraPosition.y));
    vec3 x=pow(max(light,vec3(0.))*open,vec3(CONTRAST));
    return x/(x+MIDTONE);
  }
  vec3 baked(vec2 uv){
    vec4 light=texture2D(lightMap,uv);
    return light.rgb*vec3(.955,1.,1.08)*daylight+light.a*SUN_BOUNCE*sun;
  }
  #ifdef STONE
  /** The plaza and the foot of the ramp have a chart each: fade one into the other. */
  vec3 joined(vec3 site,vec3 light,float deep){
    float share=.5*(1.-smoothstep(0.,.75,abs(site.z)))*(1.-deep);
    if(share<.002 || site.x<8.14 || site.y>.004)return light;
    float f=(length(site.xz)-IN)/(OUT-IN);
    float row=${n(rows.floor[1])}*(.3*clamp(f/.18,0.,1.)+.4*clamp((f-.18)/.67,0.,1.)+.3*clamp((f-.85)/.15,0.,1.));
    vec2 other=site.z>0. ? vec2(4.5+PI/(END+PI)*${n(columns)},${n(rows.floor[0])}+row)
      : vec2(${n(plaza.x+plaza.size/2)}+vec2(site.x,.05)*${n(plaza.size/2/plazaReach)}+vec2(0.,${n(plaza.y-plaza.x)}));
    vec4 there=textureLod(lightMap,other/ATLAS,0.);
    return mix(light,there.rgb*vec3(.955,1.,1.08)*daylight+there.a*SUN_BOUNCE*sun,share);
  }
  #endif
  /** Light landing on a point, multiplied by the albedo afterwards. 'where' is its texel in the atlas. */
  vec3 incoming(vec3 site,vec3 n,Matter m,vec2 where){
    vec3 toSun=normalize(vec3(SLANT.x,1.,SLANT.y));
    float deep=step(1.5,where.x), pixel=length(fwidth(site));
    vec2 texel=vec2(where.x-2.*deep,where.y);
    // The reads come before any branch, where their level of detail is well defined.
    vec3 light=baked(texel), lean=(texture2D(leanMap,texel).xyz-.5)*4.;
    // Glazing bars are painted: their level travels in y.
    if(where.x<0.)return develop(vec3(where.y*daylight))*gloom;
    #ifdef STONE
      light=joined(site,light,deep);
    #endif
    // Far away, the gap is finer than a pixel and must not break into dots.
    light*=1.-.82*deep*(1.-smoothstep(.02,.07,pixel));
    // The relief of the finish leans towards or away from where the light comes from.
    light*=max(.2,1.+dot(lean,m.normal-n));
    #ifdef SELF
      light*=nook;
    #endif
    float facingSun=dot(m.normal,toSun);
    if(sun>.001 && facingSun>0. && dot(n,toSun)>0.)
    {
      float shine=sunlight(site);
      #ifdef SELF
        shine*=eaves;
      #endif
      light+=SUN*facingSun*shine*sun*(1.-deep);
    }
    #ifdef STONE
      light*=PALE;
    #endif
    return develop(light)*gloom;
  }
  #ifdef STONE
  vec2 cell(float a,float brk,float top,float row){
    return vec2(4.+(a+PI)/(END+PI)*${n(columns)}+(a>brk?${n(pad)}:0.),top+row)/ATLAS;
  }
  vec3 seen(vec2 uv,float blur){
    vec4 light=textureLod(lightMap,uv,blur);
    return light.rgb*vec3(.955,1.,1.08)*daylight+light.a*SUN_BOUNCE*sun;
  }
  float wallRow(float f){
    return ${n(rows.wall[1])}*(.2*clamp(f/.1,0.,1.)+.6*clamp((f-.1)/.8,0.,1.)+.2*clamp((f-.9)/.1,0.,1.));
  }
  vec3 wallSeen(vec2 p,float y,float a,float blur){
    a=max(-PI,a);
    float base=climb(a), top=a+2.*PI<END?climb(a+2.*PI)-.43:ROOF;
    return seen(cell(min(a,END),${n(rows.wall[2])},${n(rows.wall[0])},clamp(wallRow((y-base)/(top-base)),1.,${n(rows.wall[1]-1)})),blur);
  }
  float near(float a,float from){return from+atan(sin(a-from),cos(a-from));}
  float exits(vec2 p,vec2 d,float R){
    float A=max(dot(d,d),1e-6),B=dot(p,d);
    return (-B+sqrt(max(0.,B*B-A*(dot(p,p)-R*R))))/A;
  }
  float lid(float a){return a+2.*PI<END?climb(a+2.*PI)-.43:ROOF;}
  /** The soffit of the next turn, or the ceiling around the skylight. */
  vec3 overhead(vec2 p,float a,float blur){
    float in_=OUT-clamp(length(p),7.9,OUT);
    if(a+2.*PI<END)return seen(cell(a+2.*PI,${n(rows.band[2])},${n(rows.band[0])},
      in_<1.3?1.+in_/1.3*${n(band.soffit*.32-1)}:mix(${n(band.soffit*.32)},${n(band.soffit*.98)},min(1.,(in_-1.3)/2.8))),blur);
    return seen((vec2(${n(canopy.x+4)},${n(canopy.y+1)})+vec2(fract(a/(2.*PI))*${n(canopy.width-8)},in_*${n(canopy.height*.12)}))/ATLAS,min(blur,2.));
  }
  /** The ray heads outwards in one turn: it ends on the wall or on what is overhead. */
  vec3 outwards(vec3 from,vec3 d,float a,float wide,float gone){
    float t=exits(from.xz,d.xz,OUT);
    vec3 p=from+d*t;
    float at=near(atan(-p.z,p.x),a), edge=.05+(gone+t)*wide*.6, low=climb(at+2.*PI)-.43;
    // Where the last turn stops overhead, the wall goes on up to the ceiling.
    const float STEP=END-2.*PI;
    float tall=smoothstep(-edge,edge,(at-STEP)*OUT);
    bool slab=tall<.5 || tall<.99 && p.y<ROOF-edge;
    float top=slab?low:ROOF, high=smoothstep(-edge,edge,p.y-top)*(slab?1.-tall:1.);
    float blur=clamp(1.+log2(1.+(gone+t)*wide*8.),0.,3.);
    vec3 light=wallSeen(p.xz,min(p.y,ROOF),p.y>low&&tall>.01?max(at,STEP+.01):at,blur);
    if(high>.01){
      vec3 q=from+d*clamp((top-from.y)/max(d.y,.001),0.,t);
      float over=near(atan(-q.z,q.x),a);
      light=mix(light,overhead(q.xz,slab?min(over,STEP-.01):over,blur),high);
    }
    return light;
  }
  #ifdef TOTEM
  /** The totem in the way of a ray across the void: its light, and how much of the ray it stops. */
  vec4 standing(vec3 site,vec3 d,float wide){
    vec4 seen_=vec4(0.);
    float A=max(length(d.xz),1e-3), ahead=-dot(site.xz,d.xz)/A, aside=abs(site.x*d.z-site.z*d.x)/A;
    if(ahead<=0.)return seen_;
    for(int i=0;i<2;i++){
      float R=i==0?POLE:FOOT;
      float t=max(0.,ahead-sqrt(max(0.,R*R-aside*aside)))/A, soft=.02+t*wide*.6;
      vec3 p=site+d*t;
      float cover=smoothstep(-soft,soft,R-aside)*smoothstep(-soft,soft,(i==0?CROWN:RISE)-p.y);
      if(cover<.01)continue;
      float part=fract((atan(-p.z,p.x)-FROM)/(2.*PI));
      vec2 at=i==0 ? vec2(${n(pole.x)}+clamp((p.y-RISE)/${n(totem.height)},0.,1.)*${n(pole.width)},${n(pole.y)}+part*${n(pole.height)})
        : vec2(${n(foot.x)}+part*${n(foot.width)},${n(foot.y)}+clamp(1.-p.y/RISE,0.,1.)*${n(foot.height)});
      // Half ink, half paper: at this distance the drawing melts into one grey.
      seen_=mix(seen_,vec4(seen(at/ATLAS,1.)*.24,1.),cover);
    }
    return seen_;
  }
  #endif
  vec3 beyond(vec3 site,vec3 d,float wide){
    float go=max(0.,exits(site.xz,d.xz,7.67)), high=(${n(oculus.curb)}-site.y)/max(d.y,.001);
    vec2 q=site.xz+d.xz*high;
    float R=length(q), s=8.*atan(q.y,q.x), soft=.02+high*wide*.6;
    float disc=1.-smoothstep(-1.,1.,(R-7.14)/(.25+high*wide));
    float bars=max(hides(abs(sin(s))*R*.125,.05,soft)*step(1.6,R),
      max(hides(min(abs(R-3.5),abs(R-5.53)),.034,soft),hides(abs(R-1.6),.075,soft)));
    vec3 glass=vec3(.86,.95,1.04)*1.15*daylight*(1.-.8*bars);
    if(disc>.995)return glass;
    vec3 p=site+d*go;
    p.y=min(p.y,ROOF-.05);
    // The turn whose slab and guard are nearest. Between two of them, the ray goes on outwards.
    float turn=atan(-p.z,p.x), at=turn+2.*PI*floor(((p.y-.32)*PI/${n(pitch)}-turn)/(2.*PI)+.5);
    if(at<0. && (turn>0.||p.x<0.))at+=2.*PI;
    float over=p.y-climb(at), edge=min(.6,.05+go*wide), blur=clamp(1.+log2(1.+go*wide*7.),0.,3.);
    // Under the slab, the plinth fills the first half turn and ends on an upright edge.
    float plinth=at<1.5*PI?smoothstep(-edge,edge,p.x>0.?edge:-p.z):0.;
    float guard=max(plinth,smoothstep(-edge,edge,over+.43))*(1.-smoothstep(-edge,edge,over-1.07))
      *smoothstep(-edge,edge,at*8.)*smoothstep(-edge,edge,(END-at)*8.);
    // Nothing lies under the plaza, nor under the start of the ramp.
    vec3 light=guard<.99?outwards(p,d,over>.3||at<.5*PI?at:at-2.*PI,wide,go):vec3(0.);
    if(guard>.01){
      float rise=clamp(over/1.07,0.,1.)*${n(band.lip-2-band.level)};
      vec3 face=plinth<.99?seen(cell(clamp(at,PI+.01,END),${n(rows.band[2])},${n(rows.band[0])},
        rise+mix(${n(band.soffit+3)},${n(band.level)},clamp(1.+over/.43,0.,1.))),blur):vec3(0.);
      if(plinth>.01)face=mix(face,seen(cell(clamp(at,0.,PI-.01),${n(rows.band[2])},${n(rows.band[0])},
        rise+${n(band.level)}*clamp((p.y+.3)/(climb(clamp(at,0.,PI))+.3),0.,1.)),blur),plinth);
      light=mix(light,face,guard);
    }
    return mix(light,glass,disc);
  }
  /** The ray crosses the void: skylight and bars, else a guard or the turn behind it. */
  vec3 across(vec3 site,vec3 d,float wide){
    #ifdef TOTEM
      vec4 near_=standing(site,d,wide);
      return near_.a>.99?near_.rgb:mix(beyond(site,d,wide),near_.rgb,near_.a);
    #else
      return beyond(site,d,wide);
    #endif
  }
  /** What a ray leaving a floor meets, on the ramp or on the plaza. */
  vec3 reflected(vec3 site,vec3 d,float rough){
    float r=length(site.xz), wide=.01+rough*rough;
    if(r<8.05)return across(site,d,wide);
    float a=winding(site.xz,site.y), out1=exits(site.xz,d.xz,OUT);
    float A=max(dot(d.xz,d.xz),1e-6),B=dot(site.xz,d.xz),D=B*B-A*(r*r-64.64);
    float in1=B<0.&&D>0.?(-B-sqrt(D))/A:1e5;
    vec3 light;
    vec3 p=site+d*min(in1,out1);
    float at=near(atan(-p.z,p.x),a);
    if(in1>out1)light=outwards(site,d,a,wide,0.);
    else{
      float edge=.04+in1*wide, over=p.y-climb(at)-1.07, blur=clamp(1.+log2(1.+in1*wide*8.),0.,3.);
      float guard=smoothstep(-edge,edge,at*8.)*(1.-smoothstep(-edge,edge,over)), high=smoothstep(-edge,edge,p.y-lid(at));
      light=guard+high<.99?across(site,d,wide):vec3(0.);
      if(guard>.01)light=mix(light,seen(cell(clamp(at,0.,END),${n(rows.band[2])},${n(rows.band[0])},
        mix(${n(rows.band[1]-2)},${n(band.back+2)},clamp(over/1.07+1.,0.,1.))),blur),guard);
      if(high>.01){
        vec3 q=site+d*clamp((lid(at)-site.y)/max(d.y,.001),0.,in1);
        light=mix(light,overhead(q.xz,near(atan(-q.z,q.x),a),blur),high);
      }
    }
    // The wall that closes the top of the ramp.
    float shut=smoothstep(END-.02,END+.02,at);
    return shut>0.?mix(light,seen(cell(END-.05,${n(rows.wall[2])},${n(rows.wall[0])},wallRow(.4)),3.),shut):light;
  }
  #endif
  /** Reflection added on top, whatever the albedo. */
  vec3 mirrored(vec3 site,vec3 view,Matter m){
    float c=clamp(dot(view,m.normal),.02,1.);
    #ifdef STONE
      vec3 d=reflect(-view,m.normal);
      d.y=max(d.y,.015);
      // Schlick, held back by the roughness at grazing angles.
      float f=.04+max(0.,1.-m.roughness-.04)*pow(1.-c,5.);
      vec3 light=reflected(site,normalize(d),m.roughness);
      // The print compresses light: weigh the reflection as if it joined a floor in half shade.
      return (develop(vec3(.09)+f*light)-develop(vec3(.09)))*gloom;
    #else
      // Matt plaster: a breath of light at the very edge of the curves.
      return vec3(.02*pow(1.-c,4.)*(1.-m.roughness)*min(1.,daylight))*gloom;
    #endif
  }`
