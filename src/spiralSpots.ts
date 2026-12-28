// Electric light on the curved wall from the spots over the ramp's works.
export const spotUniforms=()=>({})

export const spots=/*glsl*/`
  /** Added to the daylight, before the albedo. */
  vec3 spots(vec3 site,vec3 n,Matter m){
    return vec3(0.);
  }`
