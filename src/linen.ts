import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { clear, room } from './room'

/** Hauteur des toiles, tendues dans le puits de lumière juste au-dessus du plafond. */
const level = room.height + .06
/** Flèche au centre de chaque toile. */
const sag = .034
/** Côté du motif tissé en mètres, et sa finesse en fils. */
const swatch = .55, threads = 256

/**
 * L'armure toile du lin brut, vue à contre-jour : chaque fil a son épaisseur et sa
 * teinte, avec les renflements propres au lin. Là où quatre fils se croisent, le jour perce.
 */
function weave() {
  const size = 1024, step = size / threads
  let state = 4657
  const random = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 2 ** 32
  // Un fil : une valeur par croisement. Le motif se raccorde sur ses quatre bords.
  const spin = () => Array.from({ length: threads }, () => {
    const own = .86 + .2 * random()
    const line = new Array<number>(threads).fill(own)
    for (let slub = 0; slub < 3; slub++) if (random() < .3) {
      const at = Math.floor(random() * threads), reach = 5 + random() * 22, depth = .1 + .2 * random()
      for (let k = -Math.ceil(reach); k <= reach; k++)
        line[(at + k + threads) % threads] -= depth * Math.cos(k / reach * Math.PI / 2) ** 2
    }
    return line
  })
  const warp = spin(), weft = spin()
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const context = canvas.getContext('2d')!
  const image = context.createImageData(size, size)
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = Math.floor(x / step), j = Math.floor(y / step)
    const u = Math.abs((x + .5) / step - i - .5) * 2, v = Math.abs((y + .5) / step - j - .5) * 2
    const over = (i + j) % 2 ? warp[i][j] * (1 - .1 * u * u) : weft[j][i] * (1 - .1 * v * v)
    const tone = .72 * over + .28 * warp[i][j] * weft[j][i] + .2 * u * u * v * v
    const p = (y * size + x) * 4
    image.data[p] = Math.min(255, 222 * tone)
    image.data[p + 1] = Math.min(255, 200 * tone)
    image.data[p + 2] = Math.min(255, 166 * tone)
    image.data[p + 3] = 255
  }
  context.putImageData(image, 0, 0)
  const map = new T.CanvasTexture(canvas)
  map.wrapS = map.wrapT = T.RepeatWrapping
  map.colorSpace = T.SRGBColorSpace
  map.anisotropy = 8
  return map
}

/**
 * Une toile de lin naturel sous chaque vitre claire. Le jour la traverse ; elle suit donc
 * le temps qu'il fait, comme les vitres diffusantes, dont elle partage le nom de matériau
 * (voir weather.ts).
 */
export function createLinen() {
  const cloths = room.openings.slice(0, clear).map(([x0, x1, z0, z1], n) => {
    const w = x1 - x0, d = z1 - z0
    // La face visible regarde le sol.
    const cloth = new T.PlaneGeometry(w, d, 40, 40).rotateX(Math.PI / 2)
    const { position, uv } = cloth.attributes, tone: number[] = []
    for (let i = 0; i < position.count; i++) {
      const x = position.getX(i), z = position.getZ(i)
      const across = 1 - (2 * x / w) ** 2, along = 1 - (2 * z / d) ** 2
      position.setY(i, -sag * across * along)
      // Chaque toile prélève un autre morceau du tissu.
      uv.setXY(i, x / swatch + n * .37, z / swatch + n * .61)
      // Près des parois du puits, moins de ciel l'éclaire.
      const edge = Math.min(w / 2 - Math.abs(x), d / 2 - Math.abs(z))
      const light = (1 - .3 * Math.exp(-edge * 14)) * (.93 + .07 * across * along)
      tone.push(light, light * (.985 + .015 * across * along), light * (.96 + .04 * across * along))
    }
    cloth.setAttribute('color', new T.Float32BufferAttribute(tone, 3))
    return cloth.translate((x0 + x1) / 2, level, (z0 + z1) / 2)
  })
  const linen = new T.Mesh(mergeGeometries(cloths),
    new T.MeshBasicMaterial({ name: 'Skylight diffuser', map: weave(), vertexColors: true }))
  linen.name = 'Toiles de lin'
  return linen
}
