// What the rotunda is made of. Everything here is in metres: 'site' is the position in the
// rotunda, 'run' unrolls a curved face (distance along the ramp, distance across the section).
// STONE is defined on floors and thresholds; without it the surface is plaster.
export const matterUniforms=()=>({})

export const matter=/*glsl*/`
  struct Matter {
    vec3 albedo;     // multiplies the light, 1. = the white of the finish
    vec3 normal;     // with the relief of the finish
    float roughness;
  };
  Matter matter(vec3 site,vec2 run,vec3 n){
    vec3 albedo=vec3(1.);
    // A fine mineral surface, with the pores fading at grazing angles.
    vec2 uv=vec2(site.x+site.z*.37,site.y+site.z*.41);
    float grain=hash(floor(uv*165.))-.5;
    albedo+=grain*.034*(1.-smoothstep(.003,.02,length(fwidth(uv))));
    #ifdef STONE
      vec2 p=site.xz;
      vec2 pix=max(fwidth(p),vec2(.00001));
      vec2 edge=abs(fract(p/1.6+.5)-.5)*1.6;
      vec2 joint=(1.-smoothstep(.001-pix*.6,.001+pix*.6,edge))*min(vec2(1.),.002/pix);
      vec2 cell=p*92.;
      float chip=hash(floor(cell));
      float speckle=(1.-smoothstep(.0,.5,length(fract(cell)-.5)))*(chip-.62);
      float sharp=1.-smoothstep(.002,.024,max(pix.x,pix.y));
      albedo*=vec3(1.,.997,.98)*(1.+sharp*speckle*.45-.27*max(joint.x,joint.y));
      return Matter(albedo,n,.35);
    #endif
    return Matter(albedo,n,.9);
  }`
