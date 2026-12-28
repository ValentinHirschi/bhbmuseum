import * as T from 'three'

/** Le rubis des murs et de l'indiscret. */
export const ruby = 0x7d1b31

/**
 * Le velours s'éclaire quand on le regarde de biais et s'assombrit de face.
 * À placer juste avant opaque_fragment.
 */
export const sheen = /* glsl */ `
  float nap = 1. - abs(dot(normal,normalize(vViewPosition)));
  outgoingLight *= .86 + .8*pow(nap,2.6);
  outgoingLight += max(outgoingLight.r,outgoingLight.g)*vec3(.05,.08,.09)*pow(nap,3.);
`

/** Velours tissé par tools/velvet/make.py. Les coordonnées de texture sont en mètres. */
export function velvetMaps() {
  const loader = new T.TextureLoader().setPath('/velvet/')
  const [map, normalMap] = ['velours', 'velours-normal'].map(name => {
    const texture = loader.load(name + '.webp')
    texture.wrapS = texture.wrapT = T.RepeatWrapping
    texture.repeat.setScalar(1 / 1.6)
    texture.anisotropy = 8
    return texture
  })
  map.colorSpace = T.SRGBColorSpace
  return { map, normalMap }
}

export function velvet(maps = velvetMaps()) {
  return new T.MeshStandardMaterial({ name: 'Velours', color: ruby, roughness: 1, normalScale: new T.Vector2(.35, .35), ...maps })
}
