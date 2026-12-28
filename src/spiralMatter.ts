import {LinearMipmapLinearFilter, RepeatWrapping, TextureLoader} from 'three'
import {inner,sill} from './spiralPlan'

// The maps store slopes and unlit colour in the rotunda's display space.
export function matterUniforms(){
  const loader=new TextureLoader()
  function surface(name:string){
    const map=loader.load('/surfaces/spiral-'+name)
    map.flipY=false
    map.wrapS=map.wrapT=RepeatWrapping
    map.minFilter=LinearMipmapLinearFilter
    map.anisotropy=4
    return {value:map}
  }
  return {lime:surface('lime.jpg'),floatMarks:surface('float.jpg'),
    terrazzo:surface('terrazzo.webp'),polish:surface('polish.jpg')}
}

export const matter=/*glsl*/`
  struct Matter {
    vec3 albedo;     // multiplies the light, 1. = the white of the finish
    vec3 normal;     // with the relief of the finish
    float roughness;
  };
  uniform sampler2D floatMarks;
  // Project the two map slopes onto the actual plane, including the ramp pitch.
  vec3 relief(vec3 n,vec3 slope){
    return normalize(n+slope-dot(slope,n)*n);
  }

  #ifdef STONE
  uniform sampler2D terrazzo,polish;
  // Integral of a one-pixel tent. A narrow strip keeps its total weight as it
  // moves between pixels. Filter the full width and the brass core together.
  vec2 edgeIntegral(vec2 x){
    x=clamp(x,-1.,1.);
    return x*(1.-.5*abs(x));
  }
  vec2 strip(float d,float pixel,float width){
    float w=max(.00001,pixel);
    vec2 halfWidth=width*vec2(.5,.38);
    return edgeIntegral((d+halfWidth)/w)-edgeIntegral((d-halfWidth)/w);
  }
  vec2 dividers(vec2 p){
    // The outer two bays continue from the plaza up the ramp. Leave the centre open.
    float r=length(p);
    float arc=min(min(abs(r-2.7),abs(r-4.5)),min(abs(r-6.3),abs(r-8.1)));
    vec2 metal=strip(min(arc,abs(r-10.2)),fwidth(r),.004);
    // Thirteen bays per half turn put a full panel in front of each doorway.
    // Every other joint continues inwards to the first circle.
    float a=atan(p.y,p.x+.000001);
    float phase=r<4.5?6.5*a+.78539816:13.*a;
    float ray=r*abs(cos(phase))/(r<4.5?6.5:13.);
    vec2 t=vec2(-p.y,p.x)/max(.001,r);
    float pixel=abs(dot(t,dFdx(p)))+abs(dot(t,dFdy(p)));
    metal=max(metal,strip(ray,pixel,.004)*step(2.7,r));
    // One straight strip, flush with the room side of the sill.
    return max(metal,strip(abs(abs(p.x)-${(sill-.004).toFixed(3)}),fwidth(p.x),.008));
  }
  Matter matter(vec3 site,vec2 run,vec3 n){
    // World coordinates carry the same pour through the flat jambs. Slightly
    // vary the sample spacing so the larger chips don't recur in straight rows.
    vec2 p=site.xz;
    vec2 uv=p+.08*sin(1.15*p+1.81*p.yx)+site.y*vec2(.27,.19);
    vec3 stone=texture2D(terrazzo,uv).rgb*1.12;
    vec3 cut=texture2D(polish,uv).rgb-.5;
    vec3 wave=texture2D(floatMarks,p/6.7).rgb-.5;
    vec2 metal=dividers(p);
    float rough=.31+.31*cut.b+.085*wave.b;
    vec2 slope=(cut.rg*.051+wave.rg*.023)*(1.-metal.x);
    vec3 brass=vec3(.8,.749,.646)+.09*wave.b;
    vec3 albedo=stone*(1.-metal.x)+vec3(.39,.36,.32)*(metal.x-metal.y)+brass*metal.y;
    return Matter(albedo,relief(n,vec3(slope.x,0.,slope.y)),mix(rough,.20,metal.y));
  }
  #else
  uniform sampler2D lime;
  Matter matter(vec3 site,vec2 run,vec3 n){
    // Keep the plaster continuous across the tops of doors and the tapered guard.
    // run.x is angle times local radius, which changes across the moulding.
    float r=length(site.xz);
    vec2 radial=site.xz/r;
    bool planar=abs(n.y)>.7;
    bool jamb=abs(dot(n.xz,radial))<.55;
    float along=r<8.6?run.x*${inner.toFixed(2)}/r:run.x;
    vec2 uv=planar?site.xz+site.y*vec2(.19,.32):vec2(jamb?site.x:along,site.y);
    vec3 u=planar||jamb?vec3(1.,0.,0.):vec3(radial.y,0.,-radial.x);
    vec3 v=planar?vec3(0.,0.,1.):vec3(0.,1.,0.);
    // The rotated, long pass and the finer coats have unrelated periods.
    const mat2 turn=mat2(.8,.6,-.6,.8);
    vec3 swell=texture2D(floatMarks,turn*uv/9.37+vec2(.32,.17)).rgb-.5;
    uv+=.24*sin(uv*vec2(.71,.69)+uv.yx*vec2(.81,-.98));
    vec3 blade=texture2D(floatMarks,uv/4.8).rgb-.5;
    vec3 sand=texture2D(lime,uv/.78).rgb-.5;
    float cap=smoothstep(.58,.96,n.y);
    float soffit=smoothstep(.45,.93,-n.y);
    vec2 slope=(.054*(swell.rg*turn)+.094*blade.rg)*(1.-.47*soffit)
      +.23*sand.rg*(1.-.47*cap);
    vec3 colour=vec3(1.,.998,.991)+vec3(.014,.0056,-.0052)*swell.b;
    colour+=(vec3(.034,.031,.027)*blade.b+.096*sand.b)*(1.-.36*cap-.44*soffit);
    float rough=.86-.16*cap+.065*soffit-.14*blade.b-.09*sand.b;
    return Matter(colour,relief(n,u*slope.x+v*slope.y),min(.98,rough));
  }
  #endif`
