import type { Plan } from './room'
import * as T from 'three'
import { createWoodwork } from './woodwork'
import { createCello } from './cello'
import { createMusicianChair } from './musicianChair'
import { createRug, pile } from './rug'
import { createBanquette } from './banquette'
import plan from './music-arrangement.json'
import type { SurfaceSet } from './architecture'

/** Le vernis réfléchit la salle à sa vraie place, et non comme un décor à l'infini. */
function reflectRoom(material: T.MeshStandardMaterial, probe: T.Vector3, {room}: Plan) {
  const earlier = material.onBeforeCompile, key = material.customProgramCacheKey()
  material.onBeforeCompile = (shader, renderer) => {
    earlier.call(material,shader,renderer)
    shader.uniforms.probe = { value: probe }
    shader.vertexShader = 'varying vec3 vRoom;\n'+shader.vertexShader.replace('#include <project_vertex>',
      '#include <project_vertex>\nvRoom = (modelMatrix * vec4(transformed,1.)).xyz;')
    shader.fragmentShader = `varying vec3 vRoom;\nuniform vec3 probe;\n`+shader.fragmentShader
      .replace('#include <envmap_physical_pars_fragment>',T.ShaderChunk.envmap_physical_pars_fragment.replace(
        /(reflectVec = inverseTransformDirection\([^;]+;)/,`$1
          vec3 wall = (sign(reflectVec)*vec3(${room.x.toFixed(3)},${(room.top/2).toFixed(3)},${room.z.toFixed(3)})
            + vec3(0.,${(room.top/2).toFixed(3)},0.) - vRoom) / (reflectVec + step(abs(reflectVec),vec3(1e-5))*1e-5);
          reflectVec = normalize(vRoom + reflectVec*min(wall.x,min(wall.y,wall.z)) - probe);`))
  }
  material.customProgramCacheKey = () => key+'-reflet'
}

export function install(scene: T.Scene, surfaces: SurfaceSet, context: Plan) {
  scene.add(createWoodwork(surfaces.oak,surfaces.ceiling,context))
  // Comme entre deux morceaux : le violoncelle appuyé contre la chaise, l'archet sur l'assise.
  const cello = createCello(), ensemble = new T.Group()
  ensemble.name = 'En attendant de reprendre'
  ensemble.position.set(plan.chair.x,pile,plan.chair.z)
  ensemble.rotation.y = plan.chair.yaw
  cello.group.position.set(plan.cello.x,0,plan.cello.z)
  // Couché sur le côté : la hanche contre l'assise, l'épaule contre le dossier.
  cello.group.rotation.set(0,0,-plan.cello.roll,'ZYX')
  const laid = new T.Group()
  laid.position.set(plan.bow.x,.472,plan.bow.z)
  laid.rotation.y = plan.bow.yaw
  cello.bow.rotation.x = -Math.PI/2
  laid.add(cello.bow)
  ensemble.add(createMusicianChair(surfaces.oak),cello.group,laid)
  scene.add(ensemble,createRug(surfaces.ceiling,plan.rug.x,plan.rug.z,plan.rug.size,context))
  const seat = plan.bench
  scene.add(createBanquette(surfaces.oak,seat))
  ensemble.updateMatrixWorld(true)
  /** Emprise au sol d'un objet, d'après ses quatre coins. */
  const footprint = (object: T.Object3D, x0: number, x1: number, z0: number, z1: number) => {
    const box = new T.Box3().setFromPoints([[x0,z0],[x0,z1],[x1,z0],[x1,z1]]
      .map(([x,z])=>object.localToWorld(new T.Vector3(x,0,z))))
    return {minX:box.min.x,maxX:box.max.x,minZ:box.min.z,maxZ:box.max.z}
  }
  const view = {
    position: cello.group.localToWorld(cello.view.position.clone()),
    target: cello.group.localToWorld(cello.view.target.clone()),
  }
  const obstacles = [
    footprint(ensemble,-.24,.24,-.29,.24),
    footprint(ensemble,-.8,-.24,-.24,.2),
    {minX:seat.x-seat.length/2,maxX:seat.x+seat.length/2,minZ:seat.z-seat.depth/2,maxZ:seat.z+seat.depth/2},
  ]
  const ray = new T.Raycaster()
  return {
    obstacles, view,
    press: cello.press, update: cello.update,
    /** Corde ou caisse du violoncelle sous le regard, avec la distance. */
    hit(from: T.Raycaster) {
      ray.ray.copy(from.ray)
      const midi = cello.noteAt(ray)
      const [body] = ray.intersectObject(cello.body,true)
      return midi === null && !body ? null : { midi, distance: body?.distance ?? 0 }
    },
    reflect(renderer: T.WebGLRenderer) {
      const probe = new T.WebGLCubeRenderTarget(512,{type:T.HalfFloatType})
      const camera = new T.CubeCamera(.05,30,probe)
      cello.group.localToWorld(camera.position.set(0,.8,-.2))
      ensemble.visible = false
      camera.update(renderer,scene)
      ensemble.visible = true
      // Ce rendu a figé la carte d'ombre sans l'ensemble : la refaire avec lui.
      renderer.shadowMap.needsUpdate = true
      const pmrem = new T.PMREMGenerator(renderer)
      const env = pmrem.fromCubemap(probe.texture)
      pmrem.dispose()
      probe.dispose()
      const seen = new Set<T.Material>()
      for (const part of [cello.group,cello.bow]) part.traverse(mesh=>{
        if (!(mesh instanceof T.Mesh)) return
        for (const m of [mesh.material].flat()) {
          if (!(m instanceof T.MeshStandardMaterial) || seen.has(m)) continue
          seen.add(m)
          m.envMap = env.texture
          reflectRoom(m,camera.position,context)
          m.needsUpdate = true
        }
      })
    },
  }
}
