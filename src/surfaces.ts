import * as THREE from 'three'

// The finishes repeat at the same scale in every room. Share their GPU
// textures while keeping material colours and lighting independent.
const finishes = new Map<string,THREE.Texture>()

/** UVs are in metres. The oak grain runs along V. */
export function createSurfaces(): {
  floor: THREE.MeshStandardMaterial
  wall: THREE.MeshStandardMaterial
  oak: THREE.MeshStandardMaterial
} {
  const loader = new THREE.TextureLoader().setPath(`${import.meta.env.BASE_URL}surfaces/`)

  function material(
    name: string,
    width: number,
    height: number,
    relief: number,
    roughness?: number,
  ) {
    function texture(file: string) {
      const shared = finishes.get(file)
      if (shared) return shared
      const map = loader.load(file)
      finishes.set(file,map)
      map.wrapS = map.wrapT = THREE.RepeatWrapping
      map.repeat.set(1 / width, 1 / height)
      map.anisotropy = 8
      return map
    }

    const map = texture(`${name}.webp`)
    map.colorSpace = THREE.SRGBColorSpace

    return new THREE.MeshStandardMaterial({
      name,
      map,
      normalMap: texture(`${name}-normal.jpg`),
      normalScale: new THREE.Vector2(relief, relief),
      roughnessMap: roughness === undefined ? texture(`${name}-roughness.webp`) : null,
      roughness: roughness ?? 1,
    })
  }

  const oak = material('oak', 1.83, 1.83, 0.65)
  const floor = oak.clone()
  floor.name = 'floor'
  floor.normalScale.setScalar(0.4)

  return {
    floor,
    wall: material('wall', 1, 1, 0.32, 0.9),
    oak,
  }
}
