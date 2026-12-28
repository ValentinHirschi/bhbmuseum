import type { Scene } from 'three'
import type { Barrier } from './walk'
import plan from './jewel-arrangement.json'
import { createLinen } from './linen'
import { createIndiscret } from './indiscret'
import { createWoodwork } from './woodwork'
import type { SurfaceSet } from './architecture'

/** Côté extérieur des cadres, tous carrés. */
export const frame = plan.frame

/** L'écrin : murs de velours rubis et, au centre, un indiscret. */
export function install(scene: Scene, surfaces: SurfaceSet): { obstacles: Barrier[] } {
  scene.add(createWoodwork(surfaces.oak, surfaces.ceiling), createLinen(), createIndiscret(plan.sofa))
  const { x, z, seat } = plan.sofa, reach = 2 * seat - .04
  return { obstacles: [{ minX: x - reach, maxX: x + reach, minZ: z - reach, maxZ: z + reach }] }
}
