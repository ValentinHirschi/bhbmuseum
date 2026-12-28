import * as THREE from 'three'

const { sin, cos, PI } = Math
const V = THREE.Vector3
const up = new V(0, 1, 0)
const tau = 2 * PI

// One indexed mesh for all wood and one for all leaves, including the shadow pass.
class Batch {
  position: number[] = []
  normal: number[] = []
  color: number[] = []
  uv: number[] = []
  index: number[] = []

  vertex(p: THREE.Vector3, n: THREE.Vector3, c: THREE.Color, u: number, v: number) {
    this.position.push(p.x, p.y, p.z)
    this.normal.push(n.x, n.y, n.z)
    this.color.push(c.r, c.g, c.b)
    this.uv.push(u, v)
  }

  mesh(name: string, material: THREE.Material) {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.position, 3))
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.normal, 3))
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.color, 3))
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2))
    g.setIndex(this.index)
    const mesh = new THREE.Mesh(g, material)
    mesh.name = name
    mesh.castShadow = mesh.receiveShadow = true
    return mesh
  }
}

// Scaffold control points are in metres, with radius in millimetres.
type Knot = [number, number, number, number]

export function createTree(): THREE.Group {
  const wood = new Batch()
  const leaves = new Batch()
  let seed = 324971
  const rand = (a = 0, b = 1) => {
    seed = Math.imul(seed, 1664525) + 1013904223 | 0
    return a + (b - a) * ((seed >>> 0) / 4294967296)
  }

  // Transport the section along the curve. Longitudinal fluting follows the grain
  // even through the sharp elbows where a fixed world-space frame would flip.
  function tube(path: THREE.Vector3[], radii: number[], sides: number) {
    const phase = rand(0, tau)
    const u = rand(), v = rand()
    const repeats = Math.max(0.09, tau * radii[0] / 0.38)
    const tileU = repeats > 0.72 ? Math.round(repeats) : repeats
    let length = 0
    const tangent = new V(), axis = new V(), radial = new V(), p = new V()
    const across = new V()
    const tint = new THREE.Color()
    for (let j = 0; j < path.length; ++j) {
      const first = wood.position.length / 3
      const curr = path[j]
      const prev = path[Math.max(j - 1, 0)]
      const next = path[Math.min(j + 1, path.length - 1)]
      tangent.subVectors(next, prev).normalize()
      if (!j) {
        if (Math.abs(tangent.y) < 0.9) axis.copy(up)
        else axis.set(1, 0, 0)
      }
      axis.addScaledVector(tangent, -axis.dot(tangent)).normalize()
      across.crossVectors(tangent, axis)
      length += curr.distanceTo(prev)
      const r = radii[j]
      const shade = THREE.MathUtils.smoothstep(curr.y, -0.03, 0.36)
      tint.setRGB(0.46 + 0.54 * shade, 0.45 + 0.55 * shade, 0.39 + 0.61 * shade)
      if (r < 0.006) tint.multiplyScalar(0.67)
      for (let i = 0; i <= sides; ++i) {
        const a = tau * i / sides
        radial.copy(axis).multiplyScalar(cos(a)).addScaledVector(across, sin(a))
        const ridge = sides < 7 ? 1 :
          1 + 0.064 * sin(3 * a + phase + length * 3) + 0.036 * sin(5 * a - phase - length * 4) + 0.02 * cos(8 * a + length * 7)
        p.copy(curr).addScaledVector(radial, r * ridge)
        wood.vertex(p, radial, tint, u + tileU * i / sides, v + length / 0.38)
        if (j && i < sides) {
          const k = first + i, h = k - sides - 1
          wood.index.push(h, h + 1, k, k, h + 1, k + 1)
        }
      }
    }
    const end = wood.position.length / 3 - sides - 1
    for (let i = 1; i < sides - 1; ++i) wood.index.push(end, end + i, end + i + 1)
  }

  // The two sides of a leaf meet at its central vein. Roll and droop vary per leaf.
  const shadeLeaf = new THREE.Color(0x47602c)
  const greenLeaf = new THREE.Color(0x84a049)
  const newLeaf = new THREE.Color(0xc1bf57)
  function leaf(base: THREE.Vector3, yaw: number, pitch: number, size: number, light: number) {
    const dir = new V(cos(yaw) * cos(pitch), sin(pitch), sin(yaw) * cos(pitch))
    const side = new V(-sin(yaw), 0, cos(yaw)).applyAxisAngle(dir, rand(-0.68, 0.68))
    const normal = new V().crossVectors(side, dir)
    const fold = rand(0.09, 0.32)
    const width = size * rand(0.46, 0.57)
    const tint = light < 0.62 ? shadeLeaf.clone().lerp(greenLeaf, light / 0.62)
      : greenLeaf.clone().lerp(newLeaf, (light - 0.62) / 0.38)
    const first = leaves.position.length / 3
    const p = new V(), n = new V()
    for (let row = 0; row < 2; row++) {
      for (let i = -1; i <= 1; i++) {
        p.copy(base).addScaledVector(dir, size * row).addScaledVector(side, i * width)
          .addScaledVector(normal, -Math.abs(i) * width * fold)
        n.copy(normal).addScaledVector(side, i * fold).addScaledVector(dir, row * 0.32 - 0.16).normalize()
        leaves.vertex(p, n, tint, 0.5 * (i + 1), row)
      }
      tint.multiplyScalar(1.12)
    }
    leaves.index.push(first, first + 1, first + 3, first + 3, first + 1, first + 4,
      first + 1, first + 2, first + 4, first + 4, first + 2, first + 5)
  }

  // Buds on Acer are opposite, with successive pairs on alternating axes.
  function shoot(base: THREE.Vector3, yaw: number, pitch: number, exposure: number) {
    const len = rand(0.12, 0.215)
    const d = new V(cos(yaw) * cos(pitch), sin(pitch), sin(yaw) * cos(pitch))
    const mid = base.clone().addScaledVector(d, len * 0.5)
    mid.y += rand(-0.016, 0.024)
    const tip = base.clone().addScaledVector(d, len)
    tube([base, mid, tip], [0.00155, 0.001, 0.00045], 3)
    const scale = rand(0.070, 0.102)
    const angle = rand(-0.6, 0.6)
    const light = exposure + rand(-0.19, 0.18)
    const count = rand() < 0.34 ? 3 : 4
    for (let j = 1; j <= count; ++j) {
      const t = j / count
      const bud = t < 0.5 ? base.clone().lerp(mid, 2 * t) : mid.clone().lerp(tip, 2 * t - 1)
      const a = yaw + angle + (j % 2) * PI / 2 + rand(-0.25, 0.25)
      for (let i = 0; i < 2; ++i) {
        const facing = a + i * PI
        leaf(bud, facing + 0.38 * sin(yaw - facing),
          rand(-0.88, 0.24) + pitch * 0.31 + 0.28 * t, scale * rand(0.87, 1.11) * (1.13 - 0.23 * t),
          THREE.MathUtils.clamp(light + rand(-0.16, 0.15) + 0.18 * t, 0, 1))
      }
    }
  }

  // A fan extends along each scaffold. Laterals fork again into arching
  // branchlets, with short leafy shoots at their nodes.
  function fan(path: THREE.Vector3[], size: number) {
    const tip = path[path.length - 1]
    const direction = tip.clone().sub(path[path.length - 5])
    const heading = Math.atan2(direction.z, direction.x)
    const spread = size * rand(0.92, 1.1)
    const light = 0.20 + 0.10 * (tip.y - 2.5) + 0.05 * Math.hypot(tip.x, tip.z) + rand(-0.09, 0.09)
    for (let i = 0; i < 4; ++i) {
      const a = heading + [-1.25, 1.1, -0.52, 0.34][i] * spread + rand(-0.26, 0.26)
      const base = path[path.length - 1 - (3 - i) * 2]
      const len = rand(0.28, 0.49) * spread
      const rise = rand(0.05, 0.24)
      const points = [base]
      for (let j = 1; j <= 5; ++j) {
        const t = j / 5, sway = sin(t * PI) * rand(0.02, 0.06)
        const p = base.clone().add(new V(len * t * cos(a) - sway * sin(a),
          rise * t + 0.055 * sin(t * PI) + rand(-0.016, 0.016), len * t * sin(a) + sway * cos(a)))
        points.push(p)
      }
      tube(points, [0.0075, 0.0065, 0.0053, 0.0044, 0.0035, 0.0024], 6)
      for (let j = 1; j <= 5; j++) {
        const yaw = a + (j % 2 ? 1 : -1) * rand(0.62, 1.45) * (j === 5 ? 0.25 : 1)
        const reach = rand(0.18, 0.35) * spread
        const height = rand(-0.09, 0.13)
        const twig = [points[j]]
        for (let k = 1; k <= 4; ++k) {
          const t = k / 4
          twig.push(points[j].clone().add(new V(reach * t * cos(yaw) + rand(-0.011, 0.011),
            height * t + 0.034 * sin(t * PI), reach * t * sin(yaw) + rand(-0.011, 0.011))))
        }
        tube(twig, [0.0032, 0.0027, 0.0022, 0.0018, 0.00125], 4)
        for (let k = 1; k <= 4; ++k) {
          const azimuth = yaw + (k % 2 ? -1 : 1) * (k === 4 ? rand(-0.3, 0.45) : rand(0.64, 1.75))
          shoot(twig[k], azimuth, rand(-0.48, 1.15) + 0.62 * height, light + rand(-0.1, 0.11))
        }
      }
    }
  }

  // Chaque branche porte des nuages de feuilles, à des distances données (en
  // segments), et reste nue entre eux.
  const steps = 6
  function limb(knots: Knot[], clouds: [at: number, size: number][] = []) {
    const curve = new THREE.CatmullRomCurve3(knots.map(([x, y, z]) => new V(x, y, z)))
    const path = curve.getPoints((knots.length - 1) * steps)
    const radii = path.map((_, i) => {
      const j = Math.min(Math.floor(i / steps), knots.length - 2)
      return THREE.MathUtils.lerp(knots[j][3], knots[j + 1][3], i / steps - j) * 0.001
    })
    tube(path, radii, knots[0][3] > 50 ? 24 : 16)
    for (const [at, size] of clouds) fan(path.slice(0, Math.round(at * steps) + 1), size)
  }

  // Un tronc souple et bien planté, qui file jusque sous la verrière.
  limb([
    [0, -0.045, 0, 178], [-0.010, 0.085, 0.005, 128], [0.012, 0.38, 0.004, 95], [0.075, 1.00, -0.030, 83],
    [0.098, 1.68, -0.052, 76], [0.030, 2.34, -0.018, 67], [-0.034, 2.93, 0.042, 50], [0.022, 3.46, 0.058, 38],
    [0.095, 3.92, 0.004, 27], [0.065, 4.28, -0.052, 17], [0.115, 4.56, -0.036, 8],
  ], [[8.8, .92], [10, .95]])
  // Rameaux de la cime : elle s'arrondit au lieu de monter en plumet.
  limb([[0.010, 3.36, 0.056, 21], [-0.10, 3.62, 0.20, 18], [-0.28, 3.86, 0.40, 13], [-0.42, 4.10, 0.52, 7]], [[3, .92]])
  limb([[0.060, 3.66, 0.036, 19], [0.20, 3.88, 0.08, 16], [0.42, 4.08, 0.22, 11], [0.58, 4.26, 0.26, 6]], [[3, .9]])
  limb([[0.050, 3.62, 0.040, 19], [0.02, 3.86, -0.14, 16], [-0.10, 4.05, -0.38, 11], [-0.14, 4.24, -0.56, 6]], [[3, .9]])

  // La première branche naît haut, monte en diagonale, fait un coude net, puis
  // s'avance loin au-dessus de la salle.
  limb([
    [0.036, 2.20, -0.022, 53], [-0.080, 2.43, 0.010, 49], [-0.350, 2.78, 0.075, 42], [-0.615, 3.11, 0.150, 37],
    [-0.740, 3.205, 0.190, 35], [-1.080, 3.215, 0.300, 29], [-1.500, 3.310, 0.350, 22], [-1.960, 3.270, 0.480, 15],
    [-2.420, 3.360, 0.540, 7],
  ], [[6.6, .9], [8, 1.05]])
  limb([[-0.900, 3.205, 0.240, 19], [-1.02, 3.36, 0.42, 16], [-1.16, 3.44, 0.70, 12], [-1.38, 3.56, 0.94, 6]], [[3, 1]])
  limb([[-1.180, 3.235, 0.312, 18], [-1.30, 3.42, 0.18, 15], [-1.46, 3.52, -0.10, 11], [-1.62, 3.64, -0.34, 6]], [[3, 1]])
  limb([[-0.700, 3.180, 0.176, 17], [-0.72, 3.40, 0.10, 14], [-0.84, 3.62, -0.06, 10], [-0.90, 3.78, -0.22, 6]], [[3, .85]])

  // La seconde reprend le même geste de l'autre côté, plus haut et plus court.
  limb([
    [-0.030, 2.82, 0.036, 40], [0.055, 2.98, 0.010, 36], [0.250, 3.22, -0.070, 30], [0.430, 3.435, -0.135, 26],
    [0.525, 3.495, -0.170, 24], [0.810, 3.500, -0.285, 19], [1.130, 3.580, -0.345, 13], [1.430, 3.570, -0.450, 6],
  ], [[7, .98]])
  limb([[0.640, 3.490, -0.216, 15], [0.76, 3.62, -0.04, 13], [0.92, 3.70, 0.18, 10], [1.10, 3.80, 0.34, 6]], [[3, .9]])
  limb([[0.800, 3.500, -0.280, 14], [0.86, 3.62, -0.46, 12], [0.90, 3.68, -0.70, 9], [1.02, 3.78, -0.90, 5]], [[3, .88]])

  for (let i = 0; i < 8; i++) {
    const a = i * tau / 8 + rand(-0.15, 0.15)
    limb([[0, rand(0.10, 0.18), 0, 61], [0.118 * cos(a), 0.04, 0.118 * sin(a), rand(33, 54)],
    [0.174 * cos(a + 0.1), 0.003, 0.174 * sin(a + 0.1), 29], [0.23 * cos(a), -0.035, 0.23 * sin(a), 6]])
  }

  const loader = new THREE.TextureLoader().setPath(`${import.meta.env.BASE_URL}tree/`)
  const texture = (file: string) => {
    const map = loader.load(file)
    map.wrapS = map.wrapT = THREE.RepeatWrapping
    map.anisotropy = 4
    return map
  }
  const bark = texture('bark.jpg')
  bark.colorSpace = THREE.SRGBColorSpace
  const maple = texture('maple.png')
  maple.colorSpace = THREE.SRGBColorSpace
  const tree = new THREE.Group()
  tree.name = 'Acer palmatum'
  tree.add(
    wood.mesh('Maple • bark and twigs', new THREE.MeshStandardMaterial({
      map: bark, bumpMap: texture('relief.png'), bumpScale: 0.0017,
      roughness: 0.89, vertexColors: true,
    })),
    leaves.mesh('Maple • foliage', new THREE.MeshLambertMaterial({
      map: maple, alphaTest: 0.34, side: THREE.DoubleSide, vertexColors: true,
      emissive: 0x222908, emissiveMap: maple,
    })),
  )
  return tree
}
