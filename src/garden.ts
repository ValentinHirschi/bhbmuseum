import * as THREE from 'three'

const { sin, cos, PI, abs, min, max } = Math

function mesh(group: THREE.Group, name: string, geometry: THREE.BufferGeometry, material: THREE.Material) {
  const part = new THREE.Mesh(geometry, material)
  part.name = name
  part.castShadow = part.receiveShadow = true
  group.add(part)
  return part
}

// Accumulate soft occlusion into one floor decal. The stamp radius is measured
// from the outside of the contact patch, so it also works for the long feet.
export function contact(group: THREE.Group, w: number, d: number, y: number) {
  const nx = 512, nz = Math.round(nx * d / w)
  const pixels = new Uint8Array(nx * nz * 4)
  const map = new THREE.DataTexture(pixels, nx, nz)
  map.magFilter = map.minFilter = THREE.LinearFilter
  map.needsUpdate = true
  const plane = new THREE.PlaneGeometry(w, d).rotateX(-PI / 2).translate(0, y, 0)
  const shadow = mesh(group, 'Contact shade', plane, new THREE.MeshBasicMaterial({
    map, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1,
  }))
  shadow.castShadow = shadow.receiveShadow = false

  return (x: number, z: number, rx: number, rz: number, opacity: number, bx = 0, bz = 0, angle = 0) => {
    const c = cos(angle), s = sin(angle)
    const radius = max(rx, rz) + max(bx, bz)
    const endX = min(nx, Math.ceil((0.5 + (x + radius) / w) * nx))
    const endZ = min(nz, Math.ceil((0.5 - (z - radius) / d) * nz))
    const startX = max(0, Math.floor((0.5 + (x - radius) / w) * nx))
    const startZ = max(0, Math.floor((0.5 - (z + radius) / d) * nz))
    for (let j = startZ; j < endZ; j++) {
      for (let i = startX; i < endX; i++) {
        const u = ((i + 0.5) / nx - 0.5) * w - x
        const v = (0.5 - (j + 0.5) / nz) * d - z
        const a = max(0, abs(c * u + s * v) - bx) / rx
        const b = max(0, abs(c * v - s * u) - bz) / rz
        const weight = 1 - a * a - b * b
        if (weight <= 0) continue
        const index = (j * nx + i) * 4 + 3
        pixels[index] += (255 - pixels[index]) * opacity * weight * weight
      }
    }
  }
}

/** Rayon du rond de gravier, au pied de l'arbre. */
export const gravel = .68

function gravelMap(name: string) {
  const texture = new THREE.TextureLoader().load(`${import.meta.env?.BASE_URL ?? '/'}garden/${name}.webp`)
  if (!name.endsWith('-normal')) texture.colorSpace = THREE.SRGBColorSpace
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping
  // Le carré de gravier mesure 50 cm : c'est ce qui donne des grains de 4 mm.
  texture.repeat.setScalar(2 * gravel / .5)
  texture.anisotropy = 16
  return texture
}

/** Un rond de gravier de 4 mm, à peine bombé, versé à même le parquet. */
export function createGarden(): THREE.Group {
  const group = new THREE.Group()
  group.name = 'Jardin de gravier'
  const bed = new THREE.PlaneGeometry(2 * gravel, 2 * gravel, 64, 64).rotateX(-PI / 2)
  const at = bed.getAttribute('position'), tone: number[] = []
  for (let i = 0; i < at.count; i++) {
    const x = at.getX(i), z = at.getZ(i), r = Math.hypot(x, z)
    const inside = max(0, 1 - (r / gravel) ** 2)
    at.setY(i, .0015 + .03 * inside ** 1.4)
    // Les racines assombrissent le gravier qui les touche.
    const t = (1 + .03 * sin(5 * x + 2 * sin(4 * z))) * (1 - .42 * Math.exp(-((r / .24) ** 4)) - .12 * Math.exp(-r / .3))
    tone.push(t, t, t)
  }
  bed.computeVertexNormals()
  bed.setAttribute('color', new THREE.Float32BufferAttribute(tone, 3))
  const material = new THREE.MeshStandardMaterial({
    map: gravelMap('gravel'), normalMap: gravelMap('gravel-normal'), vertexColors: true,
    normalScale: new THREE.Vector2(.8, .8), roughness: .9, transparent: true,
    polygonOffset: true, polygonOffsetFactor: -1,
  })
  // Le bord suit les grains : les plus clairs, en relief, dépassent d'un rien.
  material.onBeforeCompile = shader => {
    shader.vertexShader = 'varying vec2 vBed;\n' + shader.vertexShader
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBed = position.xz;')
    shader.fragmentShader = 'varying vec2 vBed;\n' + shader.fragmentShader
      .replace('#include <map_fragment>', `#include <map_fragment>
        float bord = ${(gravel - .016).toFixed(3)} + .02 * (sampledDiffuseColor.g - .3)
          + .004 * sin(atan(vBed.y,vBed.x)*7.) - length(vBed);
        diffuseColor.a = smoothstep(-.5, .5, bord / max(fwidth(length(vBed)), .0006));
        diffuseColor.rgb *= 1. - .3 * exp(-max(bord,0.)/.005);`)
  }
  mesh(group, 'Gravier', bed, material).castShadow = false
  return group
}
