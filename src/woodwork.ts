import type { Plan } from './room'
import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { layout } from './layout'
import { ceilingPaint } from './paint'

type Section = [across: number, drop: number, shade?: number]
type Turning = [radius: number, axial: number]

// Sweep the section along local X, with positive Z pointing into the frame.
// Cutting the two ends back by Z makes neighbouring boards share a 45° seam.
// Square ends on the intermediate glazing bars fit against the stile faces.
function board(span: number, section: Section[], mitre: boolean, strip: number) {
  const position: number[] = [], uv: number[] = [], color: number[] = [], index: number[] = []
  let u = strip * 0.273
  for (let i = 1; i < section.length; i++) {
    const a = section[i - 1], b = section[i]
    const start = position.length / 3
    // Duplicate the arrises for crisp normals, but wrap the grain continuously
    // around each bevel. The surface maps are in metres, with grain along V.
    for (const point of [a, b]) {
      const [z, drop, shade = 1] = point
      if (point === b) u += Math.hypot(b[0] - a[0], b[1] - a[1])
      const half = span / 2 - (mitre ? z : 0)
      for (const x of [-half, half]) {
        position.push(x, -drop, z)
        uv.push(-u, x + strip * 0.481)
        color.push(shade, shade, shade)
      }
    }
    index.push(start, start + 1, start + 2, start + 2, start + 1, start + 3)
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(color, 3))
  geometry.setIndex(index)
  geometry.computeVertexNormals()
  return geometry
}

function glazingBar(width: number, depth: number): Section[] {
  const r = width / 2
  return [
    [-r, 0], [-r, depth - 0.004], [0.004 - r, depth, 1.14],
    [r - 0.004, depth, 1.14], [r, depth - 0.004], [r, 0], [-r, 0],
  ]
}

function turned(profile: Turning[]) {
  return new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), 24)
}

/**
 * Add once at the room origin with roomGroup.add(createWoodwork(surfaces.oak)).
 * Replaces the entire ceiling lighting assembly, including the roof diffusers.
 * The caller owns the shared oak textures. Artwork light cones are baked.
 * La rampe et les spots prennent la peinture et la lumière du plafond pour s'y
 * fondre ; seules les verrières restent en chêne.
 */
export function createWoodwork(oak: THREE.MeshStandardMaterial, ceiling: THREE.MeshStandardMaterial, plan: Plan): THREE.Group {
  const {clear,rail:fromWall,room,softSun} = plan
  const {mount,count} = layout(plan)
  const group = new THREE.Group()
  group.name = 'Oak lighting and roof lanterns'
  const { height, top } = room
  const timber = oak.clone()
  timber.vertexColors = true
  const glass = new THREE.MeshBasicMaterial({ color: 0xfff5dd, toneMapped: false })
  const sky = new THREE.MeshBasicMaterial({ name: 'Skylight diffuser', color: 0xf9fbff, side: THREE.DoubleSide })

  const wood: THREE.BufferGeometry[] = []
  const rail: THREE.BufferGeometry[] = []
  const fittings: THREE.BufferGeometry[] = [], lenses: THREE.BufferGeometry[] = [], panels: THREE.BufferGeometry[] = []

  function surround(parts: THREE.BufferGeometry[], x: number, y: number, z: number,
    w: number, d: number, profile: Section[]) {
    for (let side = 0; side < 4; side++) {
      const span = side % 2 ? d : w
      const offset = (side % 2 ? w : d) / 2
      parts.push(board(span, profile, true, parts.length)
        .translate(0, 0, -offset).rotateY(-side * Math.PI / 2).translate(x, y, z))
    }
  }

  // A shallow soffit set back above the rail leaves a fine shadow line.
  // Two eased shoulders border the slightly proud central face.
  const w = (room.x - fromWall) * 2, d = (room.z - fromWall) * 2
  surround(rail, 0, height, 0, w, d, [
    [-0.068, -0.001, 0.42], [-0.068, 0.01, 0.56], [-0.078, 0.01, 0.72],
    [-0.08, 0.012, 0.86], [-0.08, 0.047], [-0.076, 0.051, 1.22],
    [-0.064, 0.051], [-0.059, 0.056, 1.16], [0.059, 0.056, 1.16],
    [0.064, 0.051], [0.076, 0.051, 1.22], [0.08, 0.047],
    [0.08, 0.012, 0.86], [0.078, 0.01, 0.72], [0.068, 0.01, 0.56],
    [0.068, -0.001, 0.42], [-0.068, -0.001, 0.42],
  ])

  // Cercle de chêne au pied du vitrage, et deux petits-bois en croix.
  function roundLight([x, z, radius]: number[]) {
    const rim = 0.05, depth = 0.15, y = top + 0.005
    const section: Turning[] = [[radius - rim, 0], [radius - rim, 0.004 - depth],
      [radius - rim + 0.004, -depth], [radius, -depth]]
    let across = 0
    for (let i = 1; i < section.length; i++) {
      const [a, b] = [section[i - 1], section[i]]
      const ring = new THREE.LatheGeometry([new THREE.Vector2(...a), new THREE.Vector2(...b)], 96)
      const { uv } = ring.attributes, width = Math.hypot(b[0] - a[0], b[1] - a[1])
      const colors = []
      for (let k = 0; k < uv.count; k++) {
        uv.setXY(k, across + uv.getY(k) * width, uv.getX(k) * 2 * Math.PI * radius)
        colors.push(1, 1, 1)
      }
      across += width
      ring.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
      wood.push(ring.translate(x, y, z))
    }
    const reach = radius - rim / 2, bar = 0.044
    wood.push(board(2 * reach, glazingBar(bar, 0.12), false, wood.length).rotateY(Math.PI / 2).translate(x, y, z))
    for (const sign of [-1, 1]) {
      wood.push(board(reach - bar / 2, glazingBar(bar, 0.12), false, wood.length)
        .translate(x + sign * (reach + bar / 2) / 2, y, z))
    }
  }
  if (room.oculus) roundLight(room.oculus)
  else if (clear > 1) {
    // Quatre carrés nets, cernés d'un cadre de la couleur du plafond.
    for (const [a, b, c, e] of room.openings) {
      surround(rail, (a + b) / 2, top + 0.005, (c + e) / 2, b - a - 0.04, e - c - 0.04, glazingBar(0.04, 0.11))
    }
  } else for (const [i, [a, b, c, e]] of room.openings.entries()) {
    const x = (a + b) / 2, z = (c + e) / 2, width = b - a, depth = e - c
    const rim = 0.046
    const y = i ? top - 0.01 : top + 0.005
    surround(wood, x, y, z, width - rim, depth - rim, glazingBar(rim, i ? 0.124 : 0.185))

    if (i === 0) {
      // Preserve the clear central aperture for direct sun. The shallow
      // crosspiece is housed between the three deeper north-south mullions.
      const bay = width / 4, mullion = 0.063
      for (let j = 1; j < 4; j++) {
        wood.push(board(depth - 2 * rim, glazingBar(mullion, 0.18), false, wood.length)
          .rotateY(Math.PI / 2).translate(a + j * bay, y, z))
      }
      for (let j = 0; j < 4; j++) {
        const left = a + j * bay + (j === 0 ? rim : mullion / 2)
        const right = a + (j + 1) * bay - (j === 3 ? rim : mullion / 2)
        wood.push(board(right - left, glazingBar(0.052, 0.061), false, wood.length)
          .translate((left + right) / 2, y - 0.001, z))
      }
    } else {
      panels.push(new THREE.BoxGeometry(width, 0.018, depth).translate(x, top, z))
      const horizontal = width > depth
      for (let j = 1; j < 6; j++) {
        const bar = board(Math.min(width, depth) - 2 * rim, glazingBar(0.031, 0.087), false, wood.length)
        if (horizontal) bar.rotateY(Math.PI / 2).translate(a + width * j / 6, y, z)
        else bar.translate(x, y, c + depth * j / 6)
        wood.push(bar)
      }
    }
  }

  const up = new THREE.Vector3(0, 1, 0)
  for (let i = 0; i < count; i++) {
    const { base, normal } = mount(i)
    const pivot = base.clone().addScaledVector(normal, fromWall).setY(height - 0.13)
    const axis = base.clone().sub(pivot).normalize()
    const tilt = new THREE.Quaternion().setFromUnitVectors(up, axis)
    const aim = (g: THREE.BufferGeometry) => g.applyQuaternion(tilt).translate(pivot.x, pivot.y, pivot.z)

    // Porcelain swivel and flared canopy meet the oak face of the rail.
    fittings.push(turned([
      [0.017, -0.004], [0.017, 0.049], [0.021, 0.055],
      [0.045, 0.062], [0.05, 0.066], [0.05, 0.075],
    ]).translate(pivot.x, pivot.y, pivot.z))

    // A turned oak sleeve with a rolled rim and longitudinal grain.
    const sleeve = turned([
      [0.003, -0.022], [0.05, -0.019], [0.059, -0.015], [0.063, -0.008],
      [0.063, 0], [0.063, 0.132], [0.063, 0.137], [0.061, 0.141],
      [0.058, 0.142], [0.053, 0.142], [0.052, 0.14], [0.052, 0.129],
    ])
    const { uv, position } = sleeve.attributes
    const colors = []
    for (let k = 0; k < uv.count; k++) {
      const y = position.getY(k)
      uv.setXY(k, i * 0.29 + uv.getX(k) * 2 * Math.PI * 0.063, i * 0.37 + y)
      const value = y < -0.016 ? 0.72 : 1.12
      colors.push(value, value, value)
    }
    sleeve.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
    rail.push(aim(sleeve))

    // Recess the diffuser behind a real open reflector. Its centre remains
    // at the baked source position, 120 mm down the aiming axis.
    fittings.push(aim(turned([
      [0.053, 0.13], [0.052, 0.137], [0.049, 0.137],
      [0.048, 0.135], [0.042, 0.12], [0.04, 0.119],
    ])))
    lenses.push(aim(new THREE.CircleGeometry(0.042, 24).rotateX(-Math.PI / 2).translate(0, 0.12, 0)))
  }

  function batch(name: string, parts: THREE.BufferGeometry[], material: THREE.Material) {
    const mesh = new THREE.Mesh(mergeGeometries(parts), material)
    mesh.name = name
    mesh.castShadow = material !== glass && !softSun
    mesh.receiveShadow = material instanceof THREE.MeshStandardMaterial
    group.add(mesh)
  }
  if (wood.length) batch('Oak rails, glazing bars and lamp housings', wood, timber)
  const paint = ceilingPaint(ceiling, plan)
  paint.vertexColors = true
  for (const part of fittings) part.setAttribute('color',
    new THREE.Float32BufferAttribute(new Array(part.attributes.position.count * 3).fill(0.9), 3))
  batch('Rampe et spots peints comme le plafond', [...rail, ...fittings], paint)
  batch('Spotlight lenses', lenses, glass)
  if (panels.length) batch('Diffusing roof glass', panels, sky)
  return group
}
