import * as T from 'three'
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'
import { contact } from './garden'
import { sheen, velvet } from './velvet'

const { PI, sin, cos, abs, exp, hypot, max, min, sqrt } = Math
const { smoothstep, lerp } = T.MathUtils

/** Demi-épaisseur des dossiers, et hauteurs : assise, dossier, bout du dossier, haut de la frange. */
const half = .045, seatTop = .408, backTop = .722, armTop = .568, hem = .232
/** Capiton : écart des boutons le long du dossier, demi-écart des rangs, premier rang. */
const gapX = .112, gapY = .068, row0 = .486

type Point = [x: number, y: number, z: number]

/** Une nappe de points reliés en grille, avec coordonnées en mètres et teinte. */
function cloth(rows: { p: Point; u: number; v: number; shade: number }[][], close = false) {
  const across = rows[0].length, index: number[] = []
  const all = rows.flat()
  for (let i = 0; i + 1 < rows.length; i++) for (let j = 0; j + 1 < across; j++) {
    const a = i * across + j, b = a + across
    index.push(a, b, a + 1, a + 1, b, b + 1)
  }
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.Float32BufferAttribute(all.flatMap(q => q.p), 3))
  geometry.setAttribute('uv', new T.Float32BufferAttribute(all.flatMap(q => [q.u, q.v]), 2))
  geometry.setAttribute('color', new T.Float32BufferAttribute(all.flatMap(q => [q.shade, q.shade, q.shade]), 3))
  geometry.setIndex(index)
  geometry.computeVertexNormals()
  if (close) {
    // La première et la dernière rangée se touchent : mêmes normales.
    const normal = geometry.getAttribute('normal'), last = (rows.length - 1) * across
    for (let j = 0; j < across; j++) {
      const n = new T.Vector3().fromBufferAttribute(normal, j).add(new T.Vector3().fromBufferAttribute(normal, last + j)).normalize()
      normal.setXYZ(j, n.x, n.y, n.z)
      normal.setXYZ(last + j, n.x, n.y, n.z)
    }
  }
  return geometry
}

/** Hauteur du dossier : pleine au centre, elle descend en accoudoir vers l'extérieur. */
const crest = (s: number) => lerp(backTop, armTop, smoothstep(s, .42, .97))

/** Relief du capiton : losanges gonflés, plis entre eux, boutons enfoncés aux croisements. */
function tuft(along: number, y: number, top: number, s: number) {
  const on = smoothstep(y, seatTop + .015, seatTop + .07) * (1 - smoothstep(y, top - .081, top - .037)) * (1 - smoothstep(s, .9, .97))
  const u = along / gapX + (y - row0) / (2 * gapY), v = along / gapX - (y - row0) / (2 * gapY)
  const puff = abs(sin(PI * u) * sin(PI * v)) ** .42
  const du = u - Math.round(u), dv = v - Math.round(v)
  const pit = exp(-(((du + dv) * gapX / 2) ** 2 + ((du - dv) * gapY) ** 2) / .00018)
  return { out: on * (.019 * puff - .01 * pit - .0072), shade: 1 - on * (.42 * (1 - puff) + .2 * pit) }
}

/**
 * L'indiscret : canapé à trois places du Second Empire. Trois dossiers partent du
 * centre et s'enroulent chacun autour d'une assise ronde ; chaque convive tourne
 * ainsi l'épaule aux deux autres. Franges jusqu'au sol, aucun bois apparent.
 */
export function createIndiscret({ x, z, yaw, seat: rho }: { x: number; z: number; yaw: number; seat: number }) {
  const group = new T.Group()
  group.name = 'Indiscret'
  const fabric: T.BufferGeometry[] = []
  const reach = rho + half, arc = PI * rho
  const lobes = [0, 1, 2].map(k => k * 2 * PI / 3)

  for (const lobe of lobes) {
    const cx = rho * cos(lobe), cz = rho * sin(lobe)
    // Le dossier : une section balayée du centre vers le bord extérieur.
    const rows = [], n = 190
    for (let i = 0; i <= n; i++) {
      // Points resserrés sur l'arrondi du bout.
      const s = i / n < .85 ? i / n / .85 * .955 : .955 + .045 * sin((i / n - .85) / .15 * PI / 2)
      const a = lobe + PI - s * PI, nx = cos(a), nz = sin(a)
      const left = (1 - s) * arc
      const thin = left >= half ? 1 : sqrt(max(0, 1 - (1 - left / half) ** 2))
      const e = half * max(.004, thin), top = crest(s) - half * (1 - thin) * .9
      const row: { p: Point; u: number; v: number; shade: number }[] = []
      let run = 0, before: [number, number] | undefined
      const put = (out: number, y: number, shade: number) => {
        if (before) run += hypot(out - before[0], y - before[1])
        before = [out, y]
        row.push({ p: [cx + nx * (rho + out), y, cz + nz * (rho + out)], u: s * arc, v: run, shade })
      }
      const roll = e * 1.16, shoulder = top - roll
      // side : 1 vers l'extérieur du cercle, -1 vers la personne assise.
      const flank = (side: number, y: number) => {
        const { out, shade } = tuft(s * arc + (side > 0 ? gapX / 2 : 0), y, top, s)
        const low = lerp(.72, 1, smoothstep(y, side < 0 ? seatTop - .01 : hem, side < 0 ? seatTop + .12 : hem + .1))
        // Le bourrelet du haut déborde un peu du dossier.
        const lip = (roll - e) * smoothstep(y, shoulder - .05, shoulder)
        put(side * (e + lip + out * thin), y, shade * low)
      }
      for (let j = 0; j <= 34; j++) flank(-1, lerp(.3, shoulder, j / 34))
      for (let j = 1; j < 14; j++) {
        const t = PI - j / 14 * PI
        put(roll * cos(t), shoulder + roll * sin(t), 1)
      }
      for (let j = 0; j <= 38; j++) flank(1, lerp(shoulder, hem - .02, j / 38))
      rows.push(row)
    }
    fabric.push(cloth(rows))

    // Les boutons, recouverts du même velours.
    for (const side of [-1, 1]) for (let j = 0; j < 4; j++) for (let i = 0; i < 12; i++) {
      const along = (i + (j % 2) / 2) * gapX - (side > 0 ? gapX / 2 : 0), y = row0 + j * gapY, s = along / arc
      if (s < .05 || s > .89 || y > crest(s) - .081) continue
      const a = lobe + PI - s * PI, r = rho + side * (half - .0128)
      const knob = new T.SphereGeometry(.0096, 10, 7).scale(1, 1, .62).rotateY(PI / 2 - a).translate(cx + r * cos(a), y, cz + r * sin(a))
      knob.setAttribute('color', new T.Float32BufferAttribute(new Array(knob.attributes.position.count * 3).fill(.95), 3))
      fabric.push(knob)
    }

    // L'assise : le disque, entamé par le dossier voisin.
    const wx = rho * cos(lobe - 2 * PI / 3) - cx, wz = rho * sin(lobe - 2 * PI / 3) - cz
    const profile: [inset: number, y: number][] = [.95, .82, .68, .55, .43, .34, .26].map(part => [part * reach, 0])
    for (let i = 0; i <= 8; i++) profile.push([.052 * (1 - sin(i / 8 * PI / 2)), -.052 * (1 - cos(i / 8 * PI / 2))])
    profile.push([.001, -.075], [.006, -.092])
    // Passepoil sous le coussin, puis la ceinture qui descend sous la frange.
    for (let i = 0; i <= 8; i++) profile.push([.006 - .008 * sin(i / 8 * PI), -.094 - .013 * i / 8])
    profile.push([.01, -.112], [.008, -.15], [.008, -.23])
    const seat = []
    for (let i = 0; i <= 120; i++) {
      const a = lobe + i / 120 * 2 * PI, dx = cos(a), dz = sin(a)
      const b = dx * wx + dz * wz, disc = b * b - (wx * wx + wz * wz) + rho * rho
      const cut = disc > 0 && b > 0 ? b - sqrt(disc) : Infinity
      // Dossier propre du côté +90°, dossier voisin là où le disque est entamé.
      const backed = max(smoothstep(sin(a - lobe), -.02, .12), smoothstep(rho - cut, -.05, .02))
      const edge = min(cut, reach)
      let run = 0
      seat.push(profile.map(([inset, drop], j) => {
        const r = max(0, edge * (j ? 1 : 0) - (j ? inset * (inset > .06 ? edge / reach : 1) : 0))
        const crown = .03 * (1 - min(1, r / edge) ** 3)
        if (j) run += .03
        const under = max(backed * exp(-max(0, edge - half - r) / .06) * .5, drop < -.1 ? .25 : 0)
        return { p: [cx + dx * r, seatTop + crown + drop, cz + dz * r] as Point, u: dx * r + cx, v: drop > -.05 ? dz * r + cz : a * rho + drop, shade: 1 - under }
      }))
    }
    fabric.push(cloth(seat, true))
  }

  // Au centre, un macaron froncé couvre la rencontre des trois dossiers.
  const cap = new T.LatheGeometry(([[0, .035], [.012, .034], [.02, .038], [.04, .042], [.062, .037], [.08, .022], [.088, .002], [.086, -.02], [.07, -.05]] as [number, number][])
    .map(([r, y]) => new T.Vector2(r * .74, backTop + y * .74)).reverse(), 72)
  const at = cap.getAttribute('position'), tone: number[] = []
  for (let i = 0; i < at.count; i++) {
    const px = at.getX(i), pz = at.getZ(i), r = hypot(px, pz), fold = abs(sin(9 * Math.atan2(pz, px)))
    const rise = .0042 * fold * smoothstep(r, .012, .05)
    at.setY(i, at.getY(i) + rise)
    tone.push(...Array(3).fill(.72 + .28 * lerp(1, fold ** .5, smoothstep(r, .01, .026))))
  }
  cap.setAttribute('color', new T.Float32BufferAttribute(tone, 3))
  cap.computeVertexNormals()
  fabric.push(cap, buttonTop())

  const pile = velvet()
  pile.vertexColors = true
  pile.side = T.DoubleSide
  pile.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader
      // Comme la laine du tapis, le velours boit le soleil.
      .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\nreflectedLight.directDiffuse *= .6;\nreflectedLight.directSpecular *= .15;')
      .replace('#include <opaque_fragment>', sheen + '#include <opaque_fragment>')
  }
  const body = new T.Mesh(mergeGeometries(fabric.map(part => part.index ? part : mergeVertices(part))), pile)
  body.name = 'Velours capitonné'
  body.castShadow = body.receiveShadow = true
  group.add(body)

  // Contour au sol : l'enveloppe des trois ronds, un peu adoucie dans les creux.
  const outline = (a: number) => {
    const r = lobes.map(lobe => {
      const d = a - lobe, inside = reach * reach - (rho * sin(d)) ** 2
      return rho * cos(d) + sqrt(max(0, inside))
    })
    return Math.log(r.reduce((sum, v) => sum + exp(v * 42), 0)) / 42
  }
  const steps = 420, ring: { x: number; z: number; nx: number; nz: number; run: number }[] = []
  for (let i = 0; i <= steps; i++) {
    const a = i / steps * 2 * PI, r = outline(a), slope = (outline(a + 1e-3) - outline(a - 1e-3)) / 2e-3
    const nx = r * cos(a) + slope * sin(a), nz = r * sin(a) - slope * cos(a), l = hypot(nx, nz)
    const before = ring[i - 1], px = r * cos(a), pz = r * sin(a)
    ring.push({ x: px, z: pz, nx: nx / l, nz: nz / l, run: before ? before.run + hypot(px - before.x, pz - before.z) : 0 })
  }
  const round = ring[steps].run, tiles = Math.round(round / .24)
  function skirt(out: (y: number) => number, from: number, to: number, levels: number, shift: number, shade: number) {
    // La première rangée rentre sous la ceinture : pas de jour au-dessus du galon.
    return cloth(ring.map(q => Array.from({ length: levels + 2 }, (_, j) => {
      const t = max(0, j - 1) / levels, y = j ? lerp(from, to, t) : from + .004, o = j ? out(t) : -.03
      return { p: [q.x + q.nx * o, y, q.z + q.nz * o] as Point, u: q.run / round * tiles + shift, v: j ? 1 - t : .995, shade }
    })), true)
  }
  const loader = new T.TextureLoader().setPath('/velvet/')
  const map = loader.load('frange.webp'), normalMap = loader.load('frange-normal.webp')
  map.colorSpace = T.SRGBColorSpace
  for (const texture of [map, normalMap]) {
    texture.wrapS = T.RepeatWrapping
    texture.anisotropy = 16
  }
  // Soie du même rubis, un rien plus claire que le velours.
  const silk = new T.MeshStandardMaterial({
    name: 'Frange', color: 0x86203a, map, normalMap, roughness: .62, alphaTest: .5, side: T.DoubleSide, vertexColors: true,
  })
  silk.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <lights_fragment_end>',
      '#include <lights_fragment_end>\nreflectedLight.directDiffuse *= .6;\nreflectedLight.directSpecular *= .3;')
  }
  const fringe = new T.Mesh(mergeGeometries([
    skirt(t => .008 + .012 * t * t, hem + .008, .006, 6, 0, 1),
    skirt(t => .001 + .006 * t, hem, .008, 3, .516, .45),
  ]), silk)
  fringe.name = 'Franges'
  fringe.castShadow = fringe.receiveShadow = true
  // Derrière les torsades, la nuit sous le canapé.
  const dark = new T.Mesh(skirt(() => -.03, hem, .02, 1, 0, 1), new T.MeshBasicMaterial({ color: 0x0c0204, side: T.DoubleSide }))
  dark.name = 'Dessous'
  group.add(fringe, dark)

  const shade = contact(group, 2 * (rho + reach) + .7, 2 * (rho + reach) + .7, .0015)
  for (const lobe of lobes) {
    shade(rho * cos(lobe), rho * sin(lobe), reach + .05, reach + .05, .62)
    shade(rho * cos(lobe), rho * sin(lobe), reach + .22, reach + .22, .4)
  }
  group.position.set(x, 0, z)
  group.rotation.y = yaw
  return group
}

function buttonTop() {
  const knob = new T.SphereGeometry(.015, 16, 10).scale(1, .6, 1).translate(0, backTop + .03, 0)
  knob.setAttribute('color', new T.Float32BufferAttribute(new Array(knob.attributes.position.count * 3).fill(1), 3))
  return knob
}
