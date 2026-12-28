import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

type Work = { title: string; year: string; medium: string; code: string; dimensions: string; matSize?: number }
/** Un bord égal tout autour, ou [horizontal, vertical] pour un passe-partout inégal. */
type Border = number | [number, number]
type Section = [border: Border, z: number, shade?: number]

const pair = (border: Border): [number, number] => typeof border === 'number' ? [border, border] : border

// Walk a cross section from the outside back edge towards the picture. Each
// change of slope gets its own normals. The four rails meet on exact mitres.
function surround(w: number, h: number, profile: Section[], woodOffset?: number) {
  const position: number[] = [], uv: number[] = [], color: number[] = [], index: number[] = []
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]]
  let wrapped = 0
  for (let i = 1; i < profile.length; i++) {
    const a = profile[i - 1], b = profile[i]
    const [ax, ay] = pair(a[0]), [bx, by] = pair(b[0])
    const span = Math.hypot(Math.max(Math.abs(bx - ax), Math.abs(by - ay)), b[1] - a[1])
    for (let side = 0; side < 4; side++) {
      const start = position.length / 3
      for (const section of [a, b]) {
        const [border, z, shade = 1] = section, [across, up] = pair(border)
        for (const corner of [side, (side + 1) % 4]) {
          const [sx, sy] = corners[corner]
          const x = sx * (w / 2 + across), y = sy * (h / 2 + up)
          position.push(x, y, z)
          if (woodOffset !== undefined) {
            // surfaces.ts supplies vertical grain. Rotate UVs so V follows
            // the local horizontal of each rail and -U wraps the chamfers.
            const along = [x, y, -x, -y][side]
            uv.push(woodOffset + side * 0.19 - wrapped - (section === a ? 0 : span), along + side * 0.37)
          } else {
            uv.push(x / 0.095, y / 0.095)
            color.push(shade, shade, shade)
          }
        }
      }
      index.push(start, start + 1, start + 2, start + 2, start + 1, start + 3)
    }
    wrapped += span
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  if (color.length) geometry.setAttribute('color', new THREE.Float32BufferAttribute(color, 3))
  geometry.setIndex(index)
  geometry.computeVertexNormals()
  return geometry
}

// Fine, deterministic tooth in linear light. Mipmaps average it away at room scale.
function ragPaper() {
  const size = 256
  const data = new Uint8Array(size * size * 4)
  let seed = 3571
  for (let i = 0; i < data.length; i += 4) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    data.fill(241 + (seed >>> 28), i, i + 3)
    data[i + 3] = 255
  }
  const map = new THREE.DataTexture(data, size, size)
  map.wrapS = map.wrapT = THREE.RepeatWrapping
  map.generateMipmaps = true
  map.minFilter = THREE.LinearMipmapLinearFilter
  map.magFilter = THREE.LinearFilter
  map.needsUpdate = true
  return new THREE.MeshStandardMaterial({ map, color: 0xf7f4eb, vertexColors: true, roughness: 0.95 })
}
const paper = ragPaper()
// Un grand passe-partout pèse plus qu'une marge : il est un ton plus clair.
const bright = paper.clone()
bright.color.setScalar(1.32)

// The two falloffs represent the close backing board and the deeper moulding.
// Nine-slicing the mask keeps the penumbra round even on very long panoramas.
function contactMaterial() {
  const n = 192
  const pixels = new Uint8Array(n * n * 4)
  const outside = (i: number) => Math.max(0, Math.abs((i + 0.5) * 3 / n - 1.5) - 0.5)
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const r = Math.hypot(outside(x), outside(y))
      const alpha = 0.32 * Math.exp(-r * 13) + 0.19 * Math.exp(-r * 4.8)
      pixels[(y * n + x) * 4 + 3] = Math.round(255 * alpha)
    }
  }
  const map = new THREE.DataTexture(pixels, n, n)
  map.minFilter = map.magFilter = THREE.LinearFilter
  map.needsUpdate = true
  return new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false, toneMapped: false })
}
const contact = contactMaterial()

function footprint(w: number, h: number, radius: number, x = 0, y = 0) {
  const plane = new THREE.PlaneGeometry(1, 1, 3, 3)
  const p = plane.attributes.position
  const edge = (v: number, size: number) =>
    Math.sign(v) * (size / 2 + (Math.abs(v) > 0.4 ? radius : 0))
  for (let i = 0; i < p.count; i++) {
    p.setXYZ(i, x + edge(p.getX(i), w), y + edge(p.getY(i), h) - radius * 0.055, 0.0006)
  }
  return plane
}

const cardWidth = 0.154, cardHeight = cardWidth * 9 / 16
function caption(work: Work) {
  const canvas = document.createElement('canvas')
  canvas.width = 1024
  canvas.height = 576
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#faf8f2'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  const margin = 68, column = canvas.width - margin * 2
  const font = (size: number, weight = 400) => {
    ctx.font = `${weight} ${size}px "Helvetica Neue", Helvetica, Arial, sans-serif`
  }
  // Wrap at word boundaries, keeping enough space for a second line of each
  // field. Canvas maxWidth handles isolated long words and catalogue numbers.
  function block(text: string, y: number, width: number, size: number, weight = 400) {
    font(size, weight)
    const words = text.trim().split(/\s+/)
    let end = 1
    while (end < words.length && ctx.measureText(words.slice(0, end + 1).join(' ')).width <= width) end++
    ctx.fillText(words.slice(0, end).join(' '), margin, y, width)
    if (end < words.length) ctx.fillText(words.slice(end).join(' '), margin, y + size * 1.18, column)
  }

  ctx.fillStyle = '#484642'
  font(36)
  const dateWidth = Math.min(ctx.measureText(work.year).width, column * 0.36)
  ctx.fillText(work.year, margin + column - dateWidth, 108, dateWidth)
  ctx.fillStyle = '#242320'
  const compact = !work.year && !work.medium && !work.dimensions
  block(work.title, compact ? 252 : 108, column - (dateWidth ? dateWidth + 42 : 0), compact ? 65 : 49, 600)
  ctx.fillStyle = '#41403d'
  block(work.medium, 261, column, 35)
  font(34)
  ctx.fillText(work.dimensions, margin, 365, column)
  ctx.fillStyle = '#63605a'
  font(compact ? 42 : 27, 500)
  ctx.fillText(work.code, margin, compact ? 348 : 505, column)

  const map = new THREE.CanvasTexture(canvas)
  map.colorSpace = THREE.SRGBColorSpace
  map.anisotropy = 8
  const geometry = new THREE.BoxGeometry(cardWidth, cardHeight, 0.002)
  // Clamp the four cut edges to the unprinted margin of the card.
  const { position, uv } = geometry.attributes
  for (let i = 0; i < position.count; i++) {
    uv.setXY(i, position.getX(i) / cardWidth + 0.5, position.getY(i) / cardHeight + 0.5)
  }
  return new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ map, roughness: 0.92 }))
}

/**
 * Mount on the wall at the artwork centre, local +Z facing the visitor, +Y up.
 * Width and height are the full uncropped print in metres. Supply an sRGB
 * image and the repeating oak from createSurfaces (metre UVs, grain along V). The caller
 * owns both. userData.width/height measure the outside of the moulding only.
 *
 * const frame = createFrame(work, image, 0.62, 0.44, oak)
 * frame.position.set(0, 1.5, 0)
 * wall.add(frame)
 *
 * With square, the outside of the moulding is a square of that side in metres and
 * the passe-partout takes up the difference, so that the print stays uncropped.
 * sheet, an image of that whole square, gives the passe-partout its own paper.
 */
export function createFrame(
  work: Work, texture: THREE.Texture, width: number, height: number,
  oak: THREE.MeshStandardMaterial, square = 0, sheet?: THREE.Texture,
): THREE.Group {
  const group = new THREE.Group()
  group.name = work.title
  const scale = THREE.MathUtils.clamp(square || Math.sqrt(width * height), 0.24, 1.3)
  const mat = 0.044 + scale * 0.068
  const rail = 0.012 + scale * 0.008
  const outer = mat + rail
  const depth = 0.029 + scale * 0.013
  const face = depth - 0.009
  const print = face - 0.0018
  const w = square || width + 2 * outer, h = square || height + 2 * outer
  // Storm : centrer l'ouverture sur l'impression, sans agrandir le motif.
  // Limites intérieures de la couleur sur la photo murale (1024 × 708 px).
  if (work.code === '2026-011') {
    const left = 102, top = 52, right = 986, bottom = 672
    texture.offset.set(left / 1024, 1 - bottom / 708)
    texture.repeat.set((right - left) / 1024, (bottom - top) / 708)
    width *= texture.repeat.x
    height *= texture.repeat.y
  }
  // Du bord de l'ouverture au bord intérieur du cadre.
  const mx = (w - width) / 2 - rail, my = (h - height) / 2 - rail
  const inset = (n: number): Border => [mx - n, my - n]
  group.userData.width = w
  group.userData.height = h

  // Sample a different strip of veneer for each catalogue entry.
  let offset = 0
  for (const char of work.code) offset = (offset * 31 + char.charCodeAt(0)) % 997
  const moulding = new THREE.Mesh(surround(w - 2 * outer, h - 2 * outer, [
    [outer - 0.0015, 0.003], [outer, 0.0045],
    [outer, depth - 0.001], [outer - 0.001, depth],
    [mat + 0.0007, depth], [mat, depth - 0.0007],
    [mat, face], [mat, 0.003], [outer - 0.0015, 0.003],
  ], offset / 997), oak)
  moulding.name = 'Moulding'
  moulding.castShadow = moulding.receiveShadow = true

  // Occlusion under the lip, then a 45-degree cut exposing the white core.
  const bevel = square ? 0.0042 : 0.0018
  const mount = new THREE.Mesh<THREE.BufferGeometry, THREE.Material>(surround(width, height, [
    [inset(0), face, 0.54], [inset(0.002), face, 0.82], [inset(0.007), face, 0.96],
    [inset(0.014), face], [bevel, face], [0, print, 0.88],
  ]), square ? bright : paper)
  if (sheet) {
    // Le papier de l'estampe, prolongé jusqu'au cadre. Comme elle, il ne passe pas par
    // l'éclairage de la salle : la feuille et son passe-partout restent accordés.
    sheet.colorSpace = THREE.SRGBColorSpace
    mount.material = new THREE.MeshBasicMaterial({ map: sheet, vertexColors: true, toneMapped: false })
    const { position, uv, color } = mount.geometry.attributes
    // Centrer le papier sans étirer ses nuances dans un cadre rectangulaire.
    const side = work.matSize ?? w
    for (let i = 0; i < position.count; i++) uv.setXY(i, position.getX(i) / side + 0.5, position.getY(i) / side + 0.5)
    // Le biseau, éclairé d'en haut : bas, droite, haut, gauche.
    const cut = [1.02, 0.86, 0.66, 0.8]
    for (let i = 0; i < 16; i++) {
      const shade = cut[i >> 2]
      color.setXYZ(color.count - 16 + i, shade, shade, shade)
    }
  }
  mount.name = 'Passe-partout'
  mount.receiveShadow = true

  if (texture.colorSpace !== THREE.SRGBColorSpace) {
    texture.colorSpace = THREE.SRGBColorSpace
    texture.needsUpdate = true
  }
  const image = new THREE.Mesh(new THREE.PlaneGeometry(width, height),
    new THREE.MeshBasicMaterial({ map: texture, toneMapped: false }))
  image.name = 'Artwork'
  image.position.z = print

  const label = caption(work)
  label.name = 'Gallery label'
  label.position.set(w / 2 + 0.065 + cardWidth / 2, Math.max(-0.34, (cardHeight - h) / 2), 0.002)
  label.castShadow = label.receiveShadow = true

  const shade = new THREE.Mesh(mergeGeometries([
    footprint(w, h, depth * 1.75),
    footprint(cardWidth, cardHeight, 0.009, label.position.x, label.position.y),
  ]), contact)
  shade.name = 'Wall contact'
  shade.raycast = () => {}
  group.add(moulding, mount, image, label, shade)
  return group
}
