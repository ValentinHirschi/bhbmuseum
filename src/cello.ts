import * as THREE from 'three'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

// Cotes partagées avec tools/cello/model.py : millimètres, repère de la caisse
// (y vers la tête, z vers l'avant), avant inclinaison et pose au sol.
const TILT = THREE.MathUtils.degToRad(17)
const PIN = { y: -287, z: 59 }, FOOT = { y: 0, z: 0 }
const BOARD = 580, BOARD_NUT = 16, BOARD_END = 31.5
/** Extrémités vibrantes, du grave à l'aigu : sillet puis chevalet, telles que model.py les affiche. */
const STRINGS = [
  { midi: 36, gauge: 1.75, tint: .30, nut: [-11, 1036.46, 103.33], bridge: [-23.4, 355, 229.2] },
  { midi: 43, gauge: 1.35, tint: .34, nut: [-3.67, 1036.57, 104], bridge: [-7.8, 355, 232.8] },
  { midi: 50, gauge: 1.05, tint: .42, nut: [3.67, 1036.55, 103.85], bridge: [7.8, 355, 232.65] },
  { midi: 57, gauge: .85, tint: .48, nut: [11, 1036.38, 102.89], bridge: [23.4, 355, 228.75] },
] as const
/** Carreau d'érable : 320 mm, pour 2 600 mm d'UV. */
const MAPLE_REPEAT = 2600 / 320
/** Amplitude au ventre (mm), oscillation apparente (Hz) et durée totale (s). */
const SWING = [4.2, 3.6, 3.0, 2.5], RATE = [13, 17, 21, 26], RING = 2.8

const mm = (p: readonly number[]) => new THREE.Vector3(...p as [number, number, number]).multiplyScalar(.001)

/** Du repère de la caisse (mètres) vers le groupe. */
function poseMatrix() {
  return new THREE.Matrix4().makeTranslation(0, FOOT.y / 1000, FOOT.z / 1000)
    .multiply(new THREE.Matrix4().makeRotationX(-TILT))
    .multiply(new THREE.Matrix4().makeTranslation(0, -PIN.y / 1000, -PIN.z / 1000))
}

type Uniforms = { amount: { value: number[] }; stop: { value: number[] }; wave: { value: number[] } }

/**
 * Longueurs vibrantes des quatre cordes et leur traînée. Chaque sommet connaît sa corde
 * et sa place entre sillet (0) et chevalet (1) : tout le mouvement se fait dans le shader.
 */
function buildStrings(pose: THREE.Matrix4) {
  const uniforms: Uniforms = { amount: { value: [0, 0, 0, 0] }, stop: { value: [0, 0, 0, 0] }, wave: { value: [0, 0, 0, 0] } }
  const STEPS = 56, SIDES = 8
  const core: THREE.BufferGeometry[] = [], blur: THREE.BufferGeometry[] = []
  for (const [i, string] of STRINGS.entries()) {
    const from = mm(string.nut).applyMatrix4(pose), to = mm(string.bridge).applyMatrix4(pose)
    const along = to.clone().sub(from).normalize()
    // Sens du mouvement : en travers de la corde, sur l'arc du chevalet.
    const across = new THREE.Vector3(1, 0, 0).applyAxisAngle(new THREE.Vector3(0, 1, 0).transformDirection(pose),
      Math.atan(string.bridge[0] / 64)).addScaledVector(along, 0)
    across.addScaledVector(along, -across.dot(along)).normalize()
    const front = across.clone().cross(along).normalize()
    if (front.z < 0) front.negate()
    const radius = string.gauge / 2000
    const make = (columns: number, place: (c: number) => [offset: THREE.Vector3, normal: THREE.Vector3, edge: number]) => {
      const position: number[] = [], normal: number[] = [], place4: number[] = [], sway: number[] = [], color: number[] = [], index: number[] = []
      for (let s = 0; s <= STEPS; s++) for (let c = 0; c < columns; c++) {
        const t = s / STEPS
        const [offset, n, edge] = place(c)
        const p = from.clone().lerp(to, t).add(offset)
        position.push(...p.toArray())
        normal.push(...n.toArray())
        place4.push(t, i, edge, radius)
        sway.push(...across.toArray())
        color.push(string.tint, string.tint * .99, string.tint * .97)
      }
      const wrap = columns === SIDES
      for (let s = 0; s < STEPS; s++) for (let c = 0; c < (wrap ? columns : columns - 1); c++) {
        const a = s * columns + c, b = s * columns + (c + 1) % columns
        index.push(a, a + columns, b, b, a + columns, b + columns)
      }
      const geometry = new THREE.BufferGeometry()
      for (const [name, data, size] of [['position', position, 3], ['normal', normal, 3], ['place', place4, 4],
        ['sway', sway, 3], ['color', color, 3]] as const)
        geometry.setAttribute(name, new THREE.Float32BufferAttribute(data, size))
      geometry.setIndex(index)
      return geometry
    }
    core.push(make(SIDES, c => {
      const a = -c / SIDES * Math.PI * 2
      const n = across.clone().multiplyScalar(Math.cos(a)).addScaledVector(front, Math.sin(a))
      return [n.clone().multiplyScalar(radius), n, 0]
    }))
    blur.push(make(5, c => [new THREE.Vector3(), front, c / 2 - 1]))
  }
  const move = (material: THREE.MeshStandardMaterial, trail: boolean) => {
    material.onBeforeCompile = shader => {
      Object.assign(shader.uniforms, uniforms)
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>
          attribute vec4 place;
          attribute vec3 sway;
          uniform float amount[4];
          uniform float stop[4];
          uniform float wave[4];
          varying vec3 vTrail;`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          int k = int(place.y + .5);
          // Fuseau entre le doigt et le chevalet ; immobile de l'autre côté du doigt.
          float reach = clamp((place.x - stop[k]) / (1. - stop[k]), 0., 1.);
          float belly = amount[k] * pow(max(0., sin(reach * PI)), .85);
          ${trail ? 'transformed += sway * place.z * (belly + place.w);' : 'transformed += sway * belly * wave[k];'}
          vTrail = vec3(place.z, belly, place.w);`)
      if (trail) shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vTrail;')
        .replace('#include <opaque_fragment>', `
          // La corde s'attarde aux deux bords de sa course : ils sont plus denses que le milieu.
          float linger = 1. / sqrt(max(.05, 1. - vTrail.x * vTrail.x));
          float cover = vTrail.z / max(vTrail.y, vTrail.z);
          diffuseColor.a = min(.85, cover * linger * .85) * smoothstep(.15, .9, vTrail.y / vTrail.z)
            * (1. - smoothstep(.93, 1., abs(vTrail.x)));
          #include <opaque_fragment>`)
    }
    material.customProgramCacheKey = () => trail ? 'cello-trail' : 'cello-string'
    return material
  }
  const steel = { color: 0xffffff, vertexColors: true, metalness: 1, roughness: .34 }
  const strings = new THREE.Mesh(mergeGeometries(core), move(new THREE.MeshStandardMaterial({ name: 'Strings', ...steel }), false))
  const trail = new THREE.Mesh(mergeGeometries(blur), move(new THREE.MeshStandardMaterial({
    name: 'Trail', ...steel, side: THREE.DoubleSide, transparent: true, depthWrite: false }), true))
  strings.name = 'Cordes'
  trail.name = 'Cordes · traînée'
  strings.receiveShadow = true
  trail.visible = false
  return { strings, trail, uniforms }
}

/** Volume d'impact : caisse, manche et tête, pique. */
function hitBody(pose: THREE.Matrix4) {
  const box = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) =>
    new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0).translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2).scale(.001, .001, .001)
  const parts = [
    box(-222, 222, -4, 330, -75, 150), box(-160, 160, 330, 490, -75, 160), box(-172, 172, 490, 757, -75, 150),
    box(-34, 34, 230, 757, 150, 238), box(-34, 34, 757, 1040, 20, 165), box(-62, 62, 1035, 1232, -20, 115),
    box(-20, 20, -290, 0, -75, 72),
  ].map(part => part.applyMatrix4(pose))
  const body = new THREE.Mesh(mergeGeometries(parts), new THREE.MeshBasicMaterial())
  body.name = 'Volume du violoncelle'
  body.visible = false
  return body
}

/** L'occlusion calculée par sommet (canal alpha) n'assombrit que la lumière ambiante et les reflets. */
function useOcclusion(material: THREE.Material) {
  material.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <color_fragment>', 'diffuseColor.rgb *= vColor.rgb;')
      .replace('#include <aomap_fragment>', `
        float open = vColor.a;
        reflectedLight.indirectDiffuse *= open;
        float mirrored = saturate(pow(saturate(dot(geometryNormal, geometryViewDir)) + open, exp2(-16. * material.roughness - 1.)) - 1. + open);
        reflectedLight.indirectSpecular *= mirrored;
        #ifdef USE_CLEARCOAT
          clearcoatSpecularIndirect *= saturate(open * 1.35 - .12);
        #endif`)
  }
  material.customProgramCacheKey = () => 'cello-occlusion'
}

function createMaterials() {
  const loader = new THREE.TextureLoader()
  const load = (name: string, color: boolean) => {
    const map = loader.load(`${import.meta.env.BASE_URL}cello/${name}.webp`)
    if (color) map.colorSpace = THREE.SRGBColorSpace
    map.anisotropy = 8
    return map
  }
  const tile = (map: THREE.Texture) => {
    map.wrapS = map.wrapT = THREE.RepeatWrapping
    map.repeat.setScalar(MAPLE_REPEAT)
    return map
  }
  const maple = tile(load('maple', true))
  const relief = new THREE.Vector2(.8, .8)
  const varnished = { vertexColors: true, roughness: .46, clearcoat: .55, clearcoatRoughness: .14, ior: 1.5 }
  const materials: Record<string, THREE.Material> = {
    Table: new THREE.MeshPhysicalMaterial({ ...varnished, map: load('table', true) }),
    Back: new THREE.MeshPhysicalMaterial({ ...varnished, map: load('back', true), normalMap: load('back-relief', false), normalScale: relief }),
    Maple: new THREE.MeshPhysicalMaterial({ ...varnished, map: maple, normalMap: tile(load('maple-relief', false)), normalScale: relief }),
    Raw: new THREE.MeshStandardMaterial({ vertexColors: true, map: maple, roughness: .58 }),
    Ebony: new THREE.MeshStandardMaterial({ vertexColors: true, color: 0x14110f, roughness: .36 }),
    Steel: new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 1, roughness: .27 }),
    Felt: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 }),
    Interior: new THREE.MeshBasicMaterial({ vertexColors: true }),
  }
  for (const [name, material] of Object.entries(materials)) {
    material.name = name
    // Les faces arrière, choisies par défaut, moirent les éclisses que le soleil rase.
    material.shadowSide = THREE.FrontSide
    if (name !== 'Interior') useOcclusion(material)
  }
  return materials
}

/**
 * Violoncelle 4/4 incliné en arrière, à appuyer contre une chaise, et son archet à part.
 * Mètres, origine à la pointe de la pique, table vers +Z. Le modèle se charge avec THREE.DefaultLoadingManager ;
 * les cordes et leurs zones de jeu sont disponibles immédiatement.
 */
export function createCello() {
  const group = new THREE.Group()
  group.name = 'Violoncelle'
  const pose = poseMatrix()
  const { strings, trail, uniforms } = buildStrings(pose)
  const body = hitBody(pose)
  group.add(strings, trail, body)

  const materials = createMaterials()
  const bow = new THREE.Group()
  bow.name = 'Archet'
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
  for (const [file, holder] of [['cello', group], ['bow', bow]] as const)
    loader.load(`${import.meta.env.BASE_URL}cello/${file}.glb`, ({ scene }) => {
      scene.traverse(part => {
        if (!(part instanceof THREE.Mesh)) return
        const name = (part.material as THREE.Material).name
        part.material = materials[name]
        part.name = name
        part.castShadow = part.receiveShadow = name !== 'Interior'
      })
      holder.add(scene)
    })

  // Plan des cordes dans le repère de la caisse : origine au sillet, axe vers le chevalet.
  const nut = mm(STRINGS[1].nut).add(mm(STRINGS[2].nut)).multiplyScalar(.5)
  const bridge = mm(STRINGS[1].bridge).add(mm(STRINGS[2].bridge)).multiplyScalar(.5)
  const axis = bridge.clone().sub(nut)
  const length = axis.length()
  axis.divideScalar(length)
  const normal = new THREE.Vector3(1, 0, 0).cross(axis).normalize()
  if (normal.z < 0) normal.negate()
  const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, nut)
  const last = Math.floor(12 * Math.log2(length / (length - BOARD / 1000)))

  const inverse = new THREE.Matrix4(), ray = new THREE.Ray(), point = new THREE.Vector3()
  let aimed: { midi: number; string: number } | null = null

  /** Note de la corde visée, d'après la hauteur du point sur la touche. */
  function noteAt(raycaster: THREE.Raycaster): number | null {
    group.updateWorldMatrix(true, false)
    inverse.multiplyMatrices(group.matrixWorld, pose).invert()
    ray.copy(raycaster.ray)
    const start = ray.origin.clone()
    ray.applyMatrix4(inverse)
    // De dos ou par la tranche, la caisse cache les cordes.
    if (ray.direction.dot(normal) > -.12 || !ray.intersectPlane(plane, point)) return null
    const down = point.clone().sub(nut).dot(axis)
    if (down < -.008 || down > length + .004) return null
    const board = down < BOARD / 1000
    const spread = THREE.MathUtils.lerp(STRINGS[3].nut[0], STRINGS[3].bridge[0], down / length)
    const half = (board ? THREE.MathUtils.lerp(BOARD_NUT, BOARD_END, down * 1000 / BOARD) : spread + 6) + 7
    const x = point.x * 1000
    if (Math.abs(x) > half) return null
    const away = point.applyMatrix4(pose).applyMatrix4(group.matrixWorld).distanceTo(start)
    if (away < raycaster.near || away > raycaster.far) return null
    // Quatre couloirs séparés à mi-chemin entre les cordes ; ceux du bord vont jusqu'à la marge.
    const string = THREE.MathUtils.clamp(Math.round(x / (spread * 2 / 3) + 1.5), 0, 3)
    const step = board ? THREE.MathUtils.clamp(Math.round(12 * Math.log2(length / (length - Math.max(0, down)))), 0, last) : 0
    const midi = STRINGS[string].midi + step
    aimed = { midi, string }
    return midi
  }

  const time = [Infinity, Infinity, Infinity, Infinity]
  const { amount, stop, wave } = uniforms

  function press(midi: number) {
    let string = aimed?.midi === midi ? aimed.string : -1
    if (string < 0) for (let i = 0; i < 4; i++) if (STRINGS[i].midi <= midi) string = i
    if (string < 0) return
    stop.value[string] = 1 - 2 ** ((STRINGS[string].midi - midi) / 12)
    time[string] = 0
  }

  function update(dt: number) {
    let changed = false
    for (let i = 0; i < 4; i++) {
      if (time[i] === Infinity) continue
      changed = true
      const t = time[i] += dt
      if (t >= RING) {
        time[i] = Infinity
        amount.value[i] = wave.value[i] = 0
        continue
      }
      // Pincée, la corde part de son plus grand écart puis s'éteint, l'aiguë plus vite.
      // Raccourcie par le doigt, elle a un ventre moins large.
      const swing = SWING[i] / 1000 * Math.sqrt(1 - stop.value[i])
      amount.value[i] = swing * Math.exp(-(1.3 + .25 * i) * t) * (1 - THREE.MathUtils.smoothstep(t, RING - .7, RING))
      wave.value[i] = Math.cos(2 * Math.PI * RATE[i] * t)
    }
    trail.visible = time.some(t => t !== Infinity)
    return changed
  }

  // Face aux cordes, dans leur axe : elles penchent en arrière d'environ vingt-huit degrés.
  const target = nut.clone().lerp(bridge, .5).applyMatrix4(pose)
  const position = target.clone().addScaledVector(normal.clone().transformDirection(pose), .9)
  return { group, bow, body: body as THREE.Object3D, noteAt, press, update, view: { position, target } }
}
