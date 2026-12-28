import type { Plan } from './room'
import type { MeshStandardMaterial } from 'three'

const glsl = (...n: number[]) => n.map(value => value.toFixed(5)).join()

/**
 * La peinture du plafond pour ce qui y est accroché. Chaque point reçoit la
 * lumière cuite du plafond juste au-dessus de lui, et s'y fond par tous les temps.
 */
export function ceilingPaint(ceiling: MeshStandardMaterial, {room}: Plan) {
  // Chaque panneau du plafond : son rectangle au sol et sa place dans la texture de lumière.
  const panels = room.faces.filter(face => face.kind === 'ceiling').map(({ o, u, v, atlas }) => {
    const corner = o ? [o[0], o[2]] : [-room.x, -room.z]
    const along = o ? [u[0], u[2]] : [u[0], 0], across = o ? [v[0], v[2]] : [0, v[1]]
    return `panel(vec2(${glsl(...corner)}),vec2(${glsl(...along)}),vec2(${glsl(...across)}),vec4(${glsl(...atlas)}),best,roof);`
  })

  const paint = ceiling.clone()
  const compile = ceiling.onBeforeCompile
  paint.name = 'Peinture du plafond'
  paint.onBeforeCompile = (shader, renderer) => {
    compile.call(ceiling, shader, renderer)
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        void panel(vec2 corner, vec2 along, vec2 across, vec4 atlas, inout float best, inout vec2 roof) {
          vec2 p = vSite.xz - corner;
          vec2 at = vec2(dot(p,along)/dot(along,along), dot(p,across)/dot(across,across));
          vec2 near = clamp(at,.004,.996);
          float away = length((near-at)*vec2(length(along),length(across)));
          if (away < best) { best = away; roof = atlas.xy + near*atlas.zw; }
        }`)
      .replace('#include <lights_fragment_begin>', `
        float best = 1e9;
        vec2 roof = vec2(0.);
        ${panels.join('\n        ')}
        #define vLightMapUv roof
        #include <lights_fragment_begin>`)
  }
  paint.customProgramCacheKey = () => ceiling.customProgramCacheKey()+'-rampe'
  return paint
}
