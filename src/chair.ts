import * as THREE from 'three'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'

const path = `${import.meta.env.BASE_URL}chair/`
let model: THREE.Group | undefined
const pending: THREE.Group[] = []

/**
 * LC2 Petit Modèle, Le Corbusier, Pierre Jeanneret and Charlotte Perriand.
 * Metres, floor origin, front toward +Z. Position the returned group immediately.
 * The first call registers the model and maps with THREE.DefaultLoadingManager.
 */
export function createChair(): THREE.Group {
  const chair = new THREE.Group()
  chair.name = 'LC2 · Petit Modèle'
  if (model) {
    chair.add(model.clone())
    return chair
  }
  pending.push(chair)
  if (pending.length > 1) return chair

  const textures = new THREE.TextureLoader().setPath(path)
  const leather = textures.load('cognac.webp')
  leather.colorSpace = THREE.SRGBColorSpace
  const relief = textures.load('grain.jpg')
  for (const map of [leather, relief]) {
    map.flipY = false // follow the glTF texture coordinates
    map.anisotropy = 4
  }

  const contact = new THREE.Mesh(
    new THREE.PlaneGeometry(1.4, 1.4).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({
      color: 0x170e08, alphaMap: textures.load('contact.webp'),
      transparent: true, depthWrite: false, toneMapped: false,
    }),
  )
  contact.name = 'Contact'
  contact.position.y = .001

  new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).setPath(path).load('lc2.glb', ({ scene }) => {
    scene.traverse(part => {
      if (!(part instanceof THREE.Mesh)) return
      part.castShadow = part.receiveShadow = true
      if (part.material.name === 'Leather') {
        part.material.map = leather
        part.material.normalMap = relief
      }
    })
    scene.add(contact)
    model = scene
    // Object3D.clone copies the transforms and shares geometry, materials and maps.
    for (const group of pending) group.add(scene.clone())
    pending.length = 0
  })
  return chair
}
