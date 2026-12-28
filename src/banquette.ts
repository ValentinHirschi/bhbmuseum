import * as T from 'three'
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'
import { contact } from './garden'

const cushion = .145, rail = .024
/** L'étoffe déployée, en mètres : le long, puis le travers. */
const cloth = [1.7, .8]

/** Étoffe tissée par tools/rug/weave.py, de la même laine que le tapis. */
export function kilim(file: string, cloth: readonly number[]) {
  const loader = new T.TextureLoader().setPath('/rug/')
  const map = loader.load(file + '.webp'), weave = loader.load('weave-normal.webp')
  map.colorSpace = T.SRGBColorSpace
  map.anisotropy = weave.anisotropy = 16
  weave.wrapS = weave.wrapT = T.RepeatWrapping
  weave.repeat.set(cloth[1] / .045, cloth[0] / .045)
  const wool = new T.MeshStandardMaterial({
    name: 'Kilim', map, normalMap: weave, normalScale: new T.Vector2(.5, .5), roughness: 1, vertexColors: true,
  })
  // Même clarté que le tapis à l'ombre ; comme lui, la laine boit le soleil.
  wool.color.setScalar(1.25)
  wool.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <lights_fragment_end>',
      '#include <lights_fragment_end>\nreflectedLight.directDiffuse *= .62;\nreflectedLight.directSpecular *= .2;')
  }
  return wool
}

/** Le chêne fumé des pieds tournés. */
export function darkOak(oak: T.MeshStandardMaterial) {
  const wood = oak.clone()
  wood.name = 'Bois tourné'
  wood.color.set(0x553826)
  wood.roughness = .72
  return wood
}

/** Assise garnie : arêtes rondes, dessus légèrement bombé, kilim qui retombe d'un seul tenant. */
export function upholstery(length: number, depth: number, cushion: number, cloth: readonly number[], crown: number) {
  const hx = length / 2, hy = cushion / 2, hz = depth / 2, round = Math.min(.034, cushion * .42)
  const box = new T.BoxGeometry(length, cushion, depth, 72, 10, 28)
  const at = box.getAttribute('position'), face = box.getAttribute('normal')
  const uv: number[] = [], shade: number[] = []
  const p = new T.Vector3(), inner = new T.Vector3(), way = new T.Vector3()
  for (let i = 0; i < at.count; i++) {
    p.fromBufferAttribute(at, i)
    const drop = hy - p.y
    // Le dessin passe du dessus aux côtés sans couture.
    const x = p.x + Math.abs(face.getX(i)) * Math.sign(p.x) * drop
    const z = p.z + Math.abs(face.getZ(i)) * Math.sign(p.z) * drop
    uv.push(.5 + z / cloth[1], .5 + x / cloth[0])
    shade.push(...Array(3).fill(1 - .4 * T.MathUtils.smoothstep(drop, .03, cushion)))
    inner.set(T.MathUtils.clamp(p.x, round - hx, hx - round), T.MathUtils.clamp(p.y, round - hy, hy - round), T.MathUtils.clamp(p.z, round - hz, hz - round))
    way.subVectors(p, inner)
    if (way.lengthSq() > round * round) way.setLength(round)
    p.addVectors(inner, way)
    const swell = (1 - (p.x / hx) ** 6) * (1 - (p.z / hz) ** 4)
    if (p.y > 0) p.y += crown * swell * p.y / hy
    // Les côtés se gonflent à peine entre le dessus et le châssis.
    const belly = .005 * Math.cos(Math.PI * Math.min(1, Math.abs(p.y) / hy) / 2)
    p.x += Math.sign(p.x) * belly * (Math.abs(p.x) > hx - .01 ? 1 : 0)
    p.z += Math.sign(p.z) * belly * (Math.abs(p.z) > hz - .01 ? 1 : 0)
    at.setXYZ(i, p.x, p.y, p.z)
  }
  // Normales lissées à travers les arêtes, malgré les coordonnées propres à chaque face.
  const skin = new T.BufferGeometry().setAttribute('position', at.clone()).setIndex(box.getIndex())
  const whole = mergeVertices(skin, 1e-5)
  whole.computeVertexNormals()
  const key = (a: T.BufferAttribute | T.InterleavedBufferAttribute, i: number) =>
    [a.getX(i), a.getY(i), a.getZ(i)].map(n => Math.round(n * 2e4)).join()
  const normals = new Map<string, number>()
  const points = whole.getAttribute('position'), smooth = whole.getAttribute('normal')
  for (let i = 0; i < points.count; i++) normals.set(key(points, i), i)
  for (let i = 0; i < at.count; i++) {
    const k = normals.get(key(at, i))
    if (k !== undefined) face.setXYZ(i, smooth.getX(k), smooth.getY(k), smooth.getZ(k))
  }
  box.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  box.setAttribute('color', new T.Float32BufferAttribute(shade, 3))
  return box
}

/** Pied tourné : tore, gorge, balustre et boule, du châssis au sol. */
function leg(height: number) {
  const profile: [number, number][] = [
    [0, 0], [.0125, 0], [.0155, .003], [.0165, .010], [.0145, .018], [.0105, .023],
    [.0115, .027], [.0185, .035], [.0235, .046], [.0245, .057], [.0215, .069], [.0155, .080], [.0120, .088],
    [.0118, .092], [.0175, .096], [.0190, .100], [.0175, .104], [.0125, .108],
    [.0128, .114], [.0170, .126], [.0215, .140], [.0232, .151], [.0222, .159], [.0195, .164],
    [.0240, .167], [.0255, .171], [.0240, .175], [.0225, .177], [.0225, .191],
  ]
  const curve = new T.SplineCurve(profile.slice(1).map(([r, y]) => new T.Vector2(r, y * height / .191)))
  const turned = new T.LatheGeometry([new T.Vector2(0, 0), ...curve.getPoints(110)], 32)
  const uv = turned.getAttribute('uv'), at = turned.getAttribute('position')
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * .13, at.getY(i))
  return turned
}

/** Banquette basse, garnie d'un kilim assorti au tapis, sur quatre pieds en bois tourné. */
export function createBanquette(oak: T.MeshStandardMaterial, { x, z, length, depth, height }: Record<'x' | 'z' | 'length' | 'depth' | 'height', number>) {
  const group = new T.Group()
  group.name = 'Banquette'
  const part = (name: string, geometry: T.BufferGeometry, material: T.Material) => {
    const mesh = new T.Mesh(geometry, material)
    mesh.name = name
    mesh.castShadow = mesh.receiveShadow = true
    group.add(mesh)
    return mesh
  }
  part('Assise', upholstery(length, depth, cushion, cloth, .017), kilim('banquette', cloth)).position.y = height - .017 - cushion / 2

  const legs = height - .017 - cushion - rail
  const pieces: T.BufferGeometry[] = []
  const add = (geometry: T.BufferGeometry, px: number, py: number, pz: number) => pieces.push(geometry.translate(px, py, pz))
  // Châssis en léger retrait, coins ronds, dont on ne voit qu'un filet.
  const w = length / 2 - .02, d = depth / 2 - .02, r = .022
  const outline = new T.Shape()
  outline.moveTo(-w + r, -d).lineTo(w - r, -d).absarc(w - r, -d + r, r, -Math.PI / 2, 0)
  outline.lineTo(w, d - r).absarc(w - r, d - r, r, 0, Math.PI / 2)
  outline.lineTo(-w + r, d).absarc(-w + r, d - r, r, Math.PI / 2, Math.PI)
  outline.lineTo(-w, -d + r).absarc(-w + r, -d + r, r, Math.PI, Math.PI * 1.5)
  const frame = new T.ExtrudeGeometry(outline, { depth: rail - .006, bevelSize: .003, bevelThickness: .003, bevelSegments: 3, curveSegments: 8 })
  frame.rotateX(-Math.PI / 2)
  const grain = frame.getAttribute('uv'), where = frame.getAttribute('position')
  for (let i = 0; i < grain.count; i++) grain.setXY(i, where.getY(i) + where.getZ(i), where.getX(i))
  add(mergeVertices(frame), 0, legs + .003, 0)
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) add(leg(legs), sx * (length / 2 - .075), 0, sz * (depth / 2 - .07))
  part('Pieds tournés', mergeGeometries(pieces), darkOak(oak))

  const shade = contact(group, length + .5, depth + .5, .001)
  shade(0, 0, .22, .2, .3, length / 2 - .12, depth / 2 - .12)
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) shade(sx * (length / 2 - .075), sz * (depth / 2 - .07), .045, .045, .6)
  group.position.set(x, 0, z)
  return group
}
