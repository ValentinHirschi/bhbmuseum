import type { Plan } from './room'
import * as T from 'three'

const f = (n: number) => n.toFixed(5)

/**
 * Le soleil à travers la verrière ronde ou les verrières carrées, calculé plutôt que projeté : une carte
 * d'ombre donnerait un bord crénelé. Chaque point remonte vers le soleil et regarde
 * s'il passe par l'ouverture du plafond, par la vitre et entre les bois. Le flou
 * grandit avec la distance, comme une vraie pénombre derrière un verre à peine dépoli.
 */
const round = ([x, z, radius]: number[]) => /* glsl */ `
        vec2 middle = vec2(${f(x)},${f(z)});
        high -= middle;
        low -= middle;
        float blur = .012 + .017 * glass;
        float open = throughRing(high, ${f(radius - .05)}, blur) * throughRing(low, ${f(radius)}, .01 + .02 * rim);
        return open * (1. - behindBar(high.x, .024, 2. * blur)) * (1. - behindBar(high.y, .024, 2. * blur));`
export function sunThroughOculus(scene:T.Scene, sun:T.DirectionalLight, {room, clear, toSun, roomName}:Plan) {
  // Des carrés aux bords très fondus : la toile de lin diffuse le soleil sans dessiner de rais.
  const squares = `
          float open = 0., soft = .08 + .11 * glass, edge = .07 + .11 * rim;` + room.openings.slice(0, clear).map(([a, b, c, d]) => {
    const middle = `vec2(${f((a + b) / 2)},${f((c + d) / 2)})`
    return `
          open += throughSquare(abs(high - ${middle}), vec2(${f((b - a) / 2 - .04)},${f((d - c) / 2 - .04)}), soft)
            * throughSquare(abs(low - ${middle}), vec2(${f((b - a) / 2)},${f((d - c) / 2)}), edge);`
  }).join('') + `
          return min(open, 1.) * .46;`

  sun.updateMatrixWorld()
  sun.target.updateMatrixWorld()
  sun.shadow.updateMatrices(sun)
  const back = sun.shadow.matrix.clone().invert().elements.map(f).join()
  const slope = `vec2(${f(toSun[0] / toSun[1])},${f(toSun[2] / toSun[1])})`
  const chunks = T.ShaderChunk as Record<string, string>
  const aperture = /* glsl */ `
    #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
      float throughRing(vec2 at, float radius, float blur) {
        return 1. - smoothstep(radius - blur, radius + blur, length(at));
      }
      float throughSquare(vec2 at, vec2 side, float blur) {
        vec2 inside = 1. - smoothstep(side - blur, side + blur, at);
        return inside.x * inside.y;
      }
      float behindBar(float at, float half_, float blur) {
        return clamp((half_ - at) / blur + .5, 0., 1.) - clamp((-half_ - at) / blur + .5, 0., 1.);
      }
      float throughOculus(vec4 coord) {
        vec3 p = (mat4(${back}) * vec4(coord.xyz / coord.w, 1.)).xyz;
        float glass = max(0., ${f(room.top)} - p.y), rim = max(0., ${f(room.height)} - p.y);
        vec2 high = p.xz + glass * ${slope}, low = p.xz + rim * ${slope};
        ${room.oculus ? round(room.oculus) : squares}
      }
    #endif`
  const call = /getShadow\( directionalShadowMap\[ i \][^;]*vDirectionalShadowCoord\[ i \] \)/
  if (!call.test(chunks.lights_fragment_begin)) throw new Error('three : ombre directionnelle introuvable')
  const lighting = chunks.lights_fragment_begin.replace(call, all => `${all} * throughOculus( vDirectionalShadowCoord[ i ] )`)
  // Patch only this room's programs. Several different skylights can share a renderer.
  const seen = new Set<T.Material>()
  scene.traverse(mesh => {
    if (!(mesh instanceof T.Mesh)) return
    for (const m of [mesh.material].flat()) {
      if (seen.has(m) || !(m instanceof T.MeshStandardMaterial || m instanceof T.MeshLambertMaterial)) continue
      seen.add(m)
      const original = m.onBeforeCompile, key = m.customProgramCacheKey()
      m.customProgramCacheKey = () => key + '-oculus-' + roomName
      m.onBeforeCompile = (shader, renderer) => {
        original.call(m, shader, renderer)
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <shadowmap_pars_fragment>', '#include <shadowmap_pars_fragment>\n' + aperture)
          .replace('#include <lights_fragment_begin>', lighting)
      }
    }
  })
}
