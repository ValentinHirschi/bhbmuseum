import type { Plan } from './room'
import * as T from 'three'

/** Épaisseur de la laine : ce qui est posé dessus se relève d'autant. */
export const pile = .006
const fringe = .085

const load = (name: string, colour = true) => {
  const map = new T.TextureLoader().load(`/rug/${name}.webp`)
  if (colour) map.colorSpace = T.SRGBColorSpace
  map.anisotropy = 16
  return map
}

/**
 * Sofreh carré tissé à plat, à franges sur deux côtés. Il reçoit la lumière
 * cuite du sol, à l'endroit où il est posé, et le soleil en direct.
 */
export function createRug(ceiling: T.MeshStandardMaterial, x: number, z: number, size: number, {room}: Plan) {
  const group = new T.Group()
  group.name = 'Sofreh'
  const { o, u, v, atlas } = room.faces.find(face => face.kind === 'floor')!
  const lit = (geometry: T.BufferGeometry) => {
    const at = geometry.getAttribute('position')
    const light = Array.from({ length: at.count }, (_, i) => [
      atlas[0] + atlas[2] * (at.getX(i) - o![0]) / u[0],
      atlas[1] + atlas[3] * (at.getZ(i) - o![2]) / v[2],
    ]).flat()
    return geometry.setAttribute('uv1', new T.Float32BufferAttribute(light, 2))
  }
  // La matière du plafond apporte déjà la lumière cuite et la météo.
  const compile = ceiling.onBeforeCompile
  const wool = (map: T.Texture) => {
    const m = ceiling.clone()
    // La laine boit le soleil et garde ses couleurs à l'ombre : rien ne doit éclater.
    m.onBeforeCompile = (shader, renderer) => {
      compile.call(ceiling, shader, renderer)
      shader.fragmentShader = shader.fragmentShader.replace('#include <lights_fragment_end>',
        '#include <lights_fragment_end>\nreflectedLight.directDiffuse *= .62;\nreflectedLight.directSpecular *= .2;')
    }
    m.customProgramCacheKey = () => 'daylight-laine'
    m.color.set(0xffffff)
    m.map = map
    m.normalMap = m.roughnessMap = null
    m.roughness = 1
    m.lightMapIntensity = 4 * Math.PI * 1.15
    return m
  }

  // Le bord ondule d'un bon centimètre, comme sur une pièce ancienne, et retombe jusqu'au parquet.
  const n = 96, half = size / 2
  const cloth = new T.PlaneGeometry(size, size, n, n).rotateX(-Math.PI / 2)
  const at = cloth.getAttribute('position') as T.BufferAttribute
  const sway = (t: number, k: number) => .009 * Math.sin(t * 2.7 + k) + .004 * Math.sin(t * 7.7 + k * 2)
  for (let i = 0; i < at.count; i++) {
    const a = at.getX(i), b = at.getZ(i)
    const edge = Math.max(Math.abs(a), Math.abs(b)) > half - 1e-4
    at.setXYZ(i,
      x + a + sway(b, a > 0 ? 1 : 4) * (Math.abs(a) / half) ** 6,
      edge ? .0008 : pile,
      z + b + sway(a, b > 0 ? 2 : 5) * (Math.abs(b) / half) ** 6)
  }
  // Le léger arrondi du bord ne doit pas incliner la normale de toute une maille.
  const face = wool(load('sofreh'))
  face.normalMap = load('weave-normal', false)
  face.normalMap.wrapS = face.normalMap.wrapT = T.RepeatWrapping
  face.normalMap.repeat.setScalar(size / .045)
  face.normalScale.setScalar(.55)
  const rug = new T.Mesh(lit(cloth), face)
  rug.name = 'Kilim'

  const ends = wool(load('fringe'))
  ends.transparent = true
  ends.depthWrite = false
  for (const side of [-1, 1]) {
    const strip = new T.PlaneGeometry(size, fringe, n, 1).rotateX(-Math.PI / 2)
    if (side < 0) strip.rotateY(Math.PI)
    const p = strip.getAttribute('position') as T.BufferAttribute
    for (let i = 0; i < p.count; i++) {
      const a = p.getX(i)
      p.setXYZ(i, x + a, .0016, z + p.getZ(i) + side * (half + fringe / 2 - .003) + sway(a, side > 0 ? 2 : 5))
    }
    const tassels = new T.Mesh(lit(strip), ends)
    tassels.name = 'Franges'
    tassels.receiveShadow = true
    group.add(tassels)
  }

  // Une ombre très fine ancre l'épaisseur du tapis au parquet.
  const rim = .035, points: number[] = [], shade: number[] = [], index: number[] = []
  const corners = [[-1, -1], [-1, 1], [1, 1], [1, -1]]
  for (const [r, alpha] of [[half - .02, .36], [half + .009, .2], [half + rim, 0]])
    for (const [a, b] of corners) { points.push(x + a * r, .0006, z + b * r); shade.push(0, 0, 0, alpha) }
  for (const ring of [0, 4]) for (let k = 0; k < 4; k++) {
    const a = ring + k, b = ring + (k + 1) % 4
    index.push(a, a + 4, b + 4, a, b + 4, b)
  }
  const ring = new T.BufferGeometry().setIndex(index)
  ring.setAttribute('position', new T.Float32BufferAttribute(points, 3))
  ring.setAttribute('color', new T.Float32BufferAttribute(shade, 4))
  const contact = new T.Mesh(ring, new T.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: T.DoubleSide }))
  contact.name = 'Ombre du tapis'
  contact.renderOrder = -1

  rug.receiveShadow = true
  group.add(contact, rug)
  return group
}
