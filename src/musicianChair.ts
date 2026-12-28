import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { darkOak, kilim, upholstery } from './banquette'
import { contact } from './garden'

type Profile = readonly (readonly [radius: number, at: number])[]

const legProfile: Profile = [
  [.0115, 0], [.0145, .012], [.0125, .03], [.0165, .06], [.0212, .14], [.0222, .20], [.0170, .30], [.0125, .36],
  [.0182, .385], [.0185, .40], [.0125, .425], [.0135, .47], [.0205, .60], [.0230, .70], [.0210, .78], [.0145, .84],
  [.0215, .87], [.0215, .90], [.0160, .93], [.0190, 1],
]
const postProfile: Profile = [
  [.0170, 0], [.0170, .04], [.0115, .07], [.0135, .11], [.0165, .20], [.0145, .30], [.0115, .345], [.0165, .365],
  [.0165, .385], [.0115, .405], [.0130, .50], [.0155, .65], [.0145, .80], [.0120, .875], [.0165, .895], [.0120, .915],
  [.0165, .95], [.0130, .985], [.0010, 1],
]
const spindleProfile: Profile = [
  [.0050, 0], [.0060, .08], [.0095, .20], [.0110, .30], [.0075, .42], [.0055, .47], [.0092, .50], [.0055, .53],
  [.0075, .58], [.0110, .70], [.0095, .80], [.0060, .92], [.0050, 1],
]
const stretcherProfile: Profile = [
  [.0070, 0], [.0080, .06], [.0125, .25], [.0090, .40], [.0080, .44], [.0145, .50], [.0080, .56], [.0090, .60],
  [.0125, .75], [.0080, .94], [.0070, 1],
]

/** Une pièce tournée entre deux points. */
function turn(profile: Profile, from: T.Vector3, to: T.Vector3) {
  const axis = to.clone().sub(from), length = axis.length()
  const curve = new T.SplineCurve(profile.map(([r, t]) => new T.Vector2(r, t * length)))
  const part = new T.LatheGeometry(curve.getPoints(profile.length * 5), 24)
  const uv = part.getAttribute('uv'), at = part.getAttribute('position')
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * .12, at.getY(i) + from.x + from.z * 3)
  part.applyQuaternion(new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), axis.normalize()))
  return part.translate(from.x, from.y, from.z)
}

const v = (x: number, y: number, z: number) => new T.Vector3(x, y, z)
/** Dossier légèrement renversé : profondeur à une hauteur donnée. */
const rake = .1392
const lean = (y: number) => -.2 - (y - .39) * rake

/**
 * Chaise de musicien en bois tourné, assise en kilim. L'avant regarde +Z.
 * Le violoncelle s'y couche par la gauche : hanche contre l'assise, épaule contre le dossier.
 */
export function createMusicianChair(oak: T.MeshStandardMaterial) {
  const group = new T.Group()
  group.name = 'Chaise du musicien'
  const pieces: T.BufferGeometry[] = []
  const box = (w: number, h: number, d: number, r: number) => {
    const part = new RoundedBoxGeometry(w, h, d, 3, r)
    const uv = part.getAttribute('uv'), at = part.getAttribute('position')
    // Le fil du bois suit la plus grande longueur.
    for (let i = 0; i < uv.count; i++) uv.setXY(i, at.getY(i) + (w > d ? at.getZ(i) : at.getX(i)), w > d ? at.getX(i) : at.getZ(i))
    return part
  }
  for (const s of [-1, 1]) {
    pieces.push(
      turn(legProfile, v(s * .2, 0, .19), v(s * .2, .33, .19)),
      turn(legProfile, v(s * .2, 0, -.228), v(s * .2, .33, -.2)),
      turn(postProfile, v(s * .2, .39, lean(.39)), v(s * .2, .9, lean(.9))),
      box(.042, .068, .042, .004).translate(s * .2, .36, .19),
      box(.042, .068, .042, .004).translate(s * .2, .36, -.2),
      box(.022, .05, .36, .003).translate(s * .2, .358, 0),
      turn(stretcherProfile, v(s * .2, .115, .182), v(s * .2, .115, -.212)),
    )
  }
  for (const z of [.19, -.2]) pieces.push(box(.37, .05, .022, .003).translate(0, .358, z))
  pieces.push(
    turn(stretcherProfile, v(-.19, .165, .19), v(.19, .165, .19)),
    turn(stretcherProfile, v(-.19, .19, -.212), v(.19, .19, -.212)),
    turn(stretcherProfile, v(-.192, .52, lean(.52)), v(.192, .52, lean(.52))),
  )
  for (let i = -2; i <= 2; i++) pieces.push(turn(spindleProfile, v(i * .064, .526, lean(.526)), v(i * .064, .775, lean(.775))))
  // Traverse haute, doucement cintrée.
  const crest = new T.Shape()
  crest.moveTo(-.19, -.026).lineTo(.19, -.026).lineTo(.19, .016).quadraticCurveTo(.12, .020, .08, .032)
  crest.quadraticCurveTo(0, .050, -.08, .032).quadraticCurveTo(-.12, .020, -.19, .016).lineTo(-.19, -.026)
  const rail = new T.ExtrudeGeometry(crest, { depth: .012, bevelSize: .003, bevelThickness: .003, bevelSegments: 3, curveSegments: 12 })
  const uv = rail.getAttribute('uv'), at = rail.getAttribute('position')
  for (let i = 0; i < uv.count; i++) uv.setXY(i, at.getY(i) + at.getZ(i), at.getX(i))
  pieces.push(rail.translate(0, 0, -.006).rotateX(-Math.atan(rake)).translate(0, .795, lean(.795)))

  const part = (name: string, geometry: T.BufferGeometry, material: T.Material) => {
    const mesh = new T.Mesh(geometry, material)
    mesh.name = name
    mesh.castShadow = mesh.receiveShadow = true
    group.add(mesh)
  }
  part('Bois tourné', mergeGeometries(pieces.map(piece => piece.index ? piece.toNonIndexed() : piece)), darkOak(oak))
  const cloth = [.56, .62], cushion = .07
  part('Assise', upholstery(.41, .46, cushion, cloth, .012).rotateY(-Math.PI / 2).translate(0, .418, .02), kilim('chaise', cloth))

  // Ombres de la chaise et de la pique sur le tapis.
  const shade = contact(group, 1.9, 1.2, .0012)
  shade(0, 0, .22, .22, .3, .12, .12)
  shade(-.46, -.02, .3, .24, .26)
  for (const [x, z] of [[-.2, .19], [.2, .19], [-.2, -.228], [.2, -.228]]) shade(x, z, .045, .045, .6)
  shade(-.649, .118, .035, .035, .65)
  return group
}
