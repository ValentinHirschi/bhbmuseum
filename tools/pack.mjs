// Compact the production meshes only. Keep the artist-facing Blender exports
// and their source PBR maps unchanged for subsequent iterations.
import { stat } from 'node:fs/promises'
import { NodeIO } from '@gltf-transform/core'
import { ALL_EXTENSIONS } from '@gltf-transform/extensions'
import { meshopt } from '@gltf-transform/functions'
import { MeshoptEncoder } from 'meshoptimizer'

await MeshoptEncoder.ready
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
  'meshopt.encoder': MeshoptEncoder,
})
for (const object of ['sculpture/couple.glb','chair/lc2.glb','cello/cello.glb','cello/bow.glb']) {
  const input = 'public/'+object
  const output = (process.argv[2]||'dist')+'/'+object
  const doc = await io.read(input)
  // Le vernis du violoncelle trahirait des normales arrondies à 8 bits.
  const varnish = object.startsWith('cello')
  await doc.transform(meshopt({encoder:MeshoptEncoder, level:varnish?'medium':'high',
    ...(varnish?{quantizeNormal:12}:{}), quantizePosition:16, quantizeTexcoord:14}))
  await io.write(output,doc)
  console.log(object, (await stat(input)).size, '→', (await stat(output)).size, 'bytes')
}
