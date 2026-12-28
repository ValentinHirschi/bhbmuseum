import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { contact } from './garden'

type Point = [number, number, number]
const V = T.Vector3
const TUBE = .011

/** Tube cintré : segments droits reliés par des coudes. */
function bent(points: Point[], bend: number, radius = TUBE) {
  const p = points.map(point => new V(...point)), path = new T.CurvePath<T.Vector3>()
  let from = p[0]
  for (let i = 1; i < p.length - 1; i++) {
    const before = p[i].clone().sub(p[i - 1]).setLength(bend), after = p[i + 1].clone().sub(p[i]).setLength(bend)
    const start = p[i].clone().sub(before), end = p[i].clone().add(after)
    path.add(new T.LineCurve3(from, start))
    // Proche d'un quart de cercle, comme un tube passé à la cintreuse.
    path.add(new T.CubicBezierCurve3(start, start.clone().addScaledVector(before, .56), end.clone().addScaledVector(after, -.56), end))
    from = end
  }
  path.add(new T.LineCurve3(from, p.at(-1)!))
  path.arcLengthDivisions = 400
  const tube = new T.TubeGeometry(path as unknown as T.Curve<T.Vector3>, Math.ceil(path.getLength() / .012), radius, 12)
  const caps = [0, 1].map(t => new T.SphereGeometry(radius, 12, 6).translate(...path.getPointAt(t).toArray()))
  return [tube, ...caps]
}

/** Tôle mince et galbée. `at` donne le milieu de la tôle, u et v vont de 0 à 1. */
function plate(at: (u: number, v: number) => T.Vector3, nu: number, nv: number, thick = .0032) {
  const position: number[] = [], normal: number[] = [], index: number[] = []
  const e = 1e-3
  const face = (u: number, v: number) => {
    const across = at(Math.min(1, u + e), v).sub(at(Math.max(0, u - e), v))
    return across.cross(at(u, Math.min(1, v + e)).sub(at(u, Math.max(0, v - e)))).normalize()
  }
  const put = (p: T.Vector3, n: T.Vector3) => {
    position.push(...p.toArray())
    normal.push(...n.toArray())
    return position.length / 3 - 1
  }
  for (const side of [1, -1]) {
    const first = position.length / 3
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
      const n = face(i / nu, j / nv).multiplyScalar(side)
      put(at(i / nu, j / nv).addScaledVector(n, thick / 2), n)
    }
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const a = first + j * (nu + 1) + i, b = a + 1, c = a + nu + 1, d = c + 1
      index.push(...side > 0 ? [a, b, d, a, d, c] : [a, d, b, a, c, d])
    }
  }
  // La tranche suit le contour dans le sens direct.
  const rim: [number, number][] = []
  for (let i = 0; i < nu; i++) rim.push([i / nu, 0])
  for (let j = 0; j < nv; j++) rim.push([1, j / nv])
  for (let i = nu; i > 0; i--) rim.push([i / nu, 1])
  for (let j = nv; j > 0; j--) rim.push([0, j / nv])
  rim.forEach(([u, v], k) => {
    const [s, t] = rim[(k + 1) % rim.length]
    const p = at(u, v), q = at(s, t), up = face(u, v), next = face(s, t)
    const out = q.clone().sub(p).cross(up).normalize()
    const [a, b, c, d] = [put(p.clone().addScaledVector(up, thick / 2), out), put(q.clone().addScaledVector(next, thick / 2), out),
      put(p.clone().addScaledVector(up, -thick / 2), out), put(q.clone().addScaledVector(next, -thick / 2), out)]
    index.push(a, c, b, b, c, d)
  })
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.Float32BufferAttribute(position, 3))
  geometry.setAttribute('normal', new T.Float32BufferAttribute(normal, 3))
  geometry.setIndex(index)
  return geometry
}

function build() {
  const parts: T.BufferGeometry[] = []
  for (const x of [-1, 1]) {
    // Pied arrière, rive de l'assise et pied avant ne font qu'un seul tube.
    parts.push(...bent([[x * .226, .012, -.262], [x * .2, .434, -.196], [x * .2, .438, .192], [x * .226, .012, .246]], .075))
    // Le montant du dossier descend, se couche et longe la rive.
    parts.push(...bent([[x * .1795, .787, -.3074], [x * .1795, .441, -.176], [x * .1795, .439, .15]], .07))
  }
  for (const z of [-.1, .13]) parts.push(...bent([[-.178, .437, z], [0, .433, z], [.178, .437, z]], .03, .008))

  // Quatre lattes galbées qui plongent à l'avant de l'assise.
  const profile = new T.CatmullRomCurve3([[-.212, .476], [-.12, .462], [0, .456], [.1, .461], [.168, .463], [.208, .446], [.224, .412]]
    .map(([z, y]) => new V(0, y, z)), false, 'centripetal')
  const width = .0885, gap = .0095
  for (let i = 0; i < 4; i++) {
    const left = (i - 1.5) * (width + gap) - width / 2
    parts.push(plate((u, v) => profile.getPointAt(v).setX(left + width * u), 2, 34))
  }

  // Deux larges lattes creusées pour le dos, aux coins arrondis.
  const rise = new V(0, .374, -.142).normalize(), front = new V(0, .142, .374).normalize()
  const foot = new V(0, .441, -.176)
  for (const middle of [.252, .347]) {
    const half = .211, tall = .083, corner = .016
    parts.push(plate((u, v) => {
      // Les colonnes se resserrent aux bouts pour bien tracer l'arrondi.
      const x = half * Math.sin((u - .5) * Math.PI)
      const end = Math.max(0, Math.abs(x) - (half - corner)) / corner
      const height = tall / 2 - corner * (1 - Math.sqrt(Math.max(0, 1 - Math.min(1, end) ** 2)))
      const hollow = TUBE + .002 - .024 * (1 - (x / .1795) ** 2)
      return foot.clone().addScaledVector(rise, middle + (v - .5) * 2 * height).addScaledVector(front, hollow).setX(x)
    }, 44, 4))
  }
  for (const part of parts) part.deleteAttribute('uv')
  return mergeGeometries(parts)
}

/**
 * La chaise du jardin du Luxembourg, dessin de 1923 : acier laqué, 45 cm d'assise.
 * L'avant regarde +Z. Vert des feuilles de l'érable de la salle.
 */
export function createParkChairs(places: number[][]) {
  const lacquer = new T.MeshStandardMaterial({ name: 'Laque verte', color: 0x4a6d1c, roughness: .44 })
  const rubber = new T.MeshStandardMaterial({ color: 0x24261f, roughness: .8 })
  const frame = build()
  const feet = mergeGeometries([[-.226, -.262], [.226, -.262], [-.226, .246], [.226, .246]]
    .map(([x, z]) => new T.CylinderGeometry(.0135, .0145, .024, 16).translate(x, .012, z)))
  return places.map(([x, z, yaw]) => {
    const chair = new T.Group()
    chair.name = 'Chaise du Luxembourg'
    for (const [geometry, material] of [[frame, lacquer], [feet, rubber]] as const) {
      const mesh = new T.Mesh(geometry, material)
      mesh.castShadow = mesh.receiveShadow = true
      chair.add(mesh)
    }
    const shade = contact(chair, 1, 1, .001)
    shade(0, 0, .36, .36, .2, .06, .08)
    for (const [fx, fz] of [[-.226, -.262], [.226, -.262], [-.226, .246], [.226, .246]]) shade(fx, fz, .04, .04, .55)
    chair.position.set(x, 0, z)
    chair.rotation.y = yaw
    return chair
  })
}
