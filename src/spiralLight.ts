import {roof} from './spiralPlan'
import type {IUniform} from 'three'

// The daylight in the rotunda. 'tone' carries the shading painted along each section by
// rotunda.ts: x the ambient level, y how much of the skylight's sun may land there.
export const daylightUniforms=()=>({sun:{value:1},daylight:{value:1}})
/** Clouds hide the sun, a storm darkens the sky. Returns the level of the sky, 0 to 1. */
export function lightWeather(uniforms:Record<'sun'|'daylight',IUniform<number>>,cover:number,storm:number){
  uniforms.sun.value=1-cover
  return uniforms.daylight.value=1-.18*cover-.58*storm
}

export const daylight=/*glsl*/`
  uniform float sun, daylight;
  // Project the roof bars onto the drum. Penumbra widens with distance.
  float beam(vec2 q,float b) {
    float r=length(q);
    float bar=abs(sin(8.*atan(q.y,q.x)))*r*.125;
    float circular=min(abs(r-3.5),min(abs(r-5.53),abs(r-1.6)));
    float shade=(1.-smoothstep(.01,b,min(bar,circular)))*min(1.,.115/b);
    return (1.-shade)*(1.-smoothstep(7.13-b,7.13+b,r));
  }
  /** Light landing on a point, multiplied by the albedo afterwards. */
  vec3 incoming(vec3 site,vec3 n,Matter m,vec2 tone){
    float radius=length(site.xz);
    float height=${roof.toFixed(2)}-site.y;
    vec2 under=site.xz+height*vec2(-.125,.095);
    float direct=beam(under,.047+.0053*height)*max(0.,tone.y)*sun;
    float orientation=.5+.5*dot(site.xz/max(.01,radius),vec2(.78,-.62));
    float level=tone.x*(.865+.145*orientation+.09*site.y/${roof.toFixed(2)});
    vec3 colour=mix(vec3(1.,.955,.90),vec3(.985,.994,1.),smoothstep(.25,.96,level))*level;
    colour*=mix(vec3(.52,.60,.71),vec3(1.),daylight);
    colour+=direct*vec3(.255,.228,.196);
    #ifdef SHAFT
      float near=max(abs(site.x)-1.3,abs(site.z)-1.18);
      if(site.y<.01){
        colour*=1.-.29*exp(-max(0.,near)*3.3);
        float shadow=smoothstep(.88,1.28,abs(site.z+site.x*.17));
        colour*=1.-.08*(1.-shadow)*(1.-smoothstep(6.,7.7,radius));
      }
    #endif
    return colour;
  }
  /** Reflection added on top, whatever the albedo. */
  vec3 mirrored(vec3 site,vec3 view,Matter m){
    #ifdef STONE
      float height=${roof.toFixed(2)}-site.y;
      vec3 ray=reflect(-view,vec3(0.,1.,0.));
      float glitter=1.-smoothstep(3.,12.,length(site.xz+ray.xz*height/max(.01,ray.y)));
      return vec3(.14,.16,.19)*glitter*daylight;
    #else
      return vec3(0.);
    #endif
  }`
