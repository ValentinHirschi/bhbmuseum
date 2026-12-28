import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { createSurfaces } from './surfaces'
import { layout } from './layout'
import { ceilingPaint } from './paint'
import type { Plan, Face } from './room'
import { sheen, velvet } from './velvet'

const V = T.Vector3
export type SurfaceSet = ReturnType<ReturnType<typeof architecture>['buildRoom']>
export type Lights = ReturnType<ReturnType<typeof architecture>['illuminate']>

// The lightmap comes from Blender. The texture UVs use metres so that the
// plaster stays continuous across the separately unwrapped ceiling panels.
function sheet({ o, u, v, atlas, points, uvs, quads }: Face) {
  const [x, y, w, h] = atlas
  if (points && uvs && quads) {
    const mesh = new T.BufferGeometry().setFromPoints(points.map(p=>new V(...p)))
    mesh.setAttribute('uv1',new T.Float32BufferAttribute(uvs.flatMap(([a,b])=>[x+w*a,y+h*b]),2))
    mesh.setAttribute('uv',new T.Float32BufferAttribute(uvs.flatMap(([a,b])=>[a*u[0],b*v[1]]),2))
    mesh.setIndex(quads.flatMap(([a,b,c,d])=>[a,b,c,a,c,d]))
    mesh.computeVertexNormals()
    return mesh
  }
  const origin = new V(...o!), along = new V(...u), across = new V(...v)
  const p = [origin, origin.clone().add(along), origin.clone().add(along).add(across), origin.clone().add(across)]
  const mesh = new T.BufferGeometry().setFromPoints(p)
  mesh.setAttribute('uv1',new T.Float32BufferAttribute([x,y, x+w,y, x+w,y+h, x,y+h],2))
  along.normalize()
  across.normalize()
  mesh.setAttribute('uv',new T.Float32BufferAttribute(p.flatMap(a=>[a.dot(along),a.dot(across)]),2))
  mesh.setIndex([0,1,2,0,2,3])
  mesh.computeVertexNormals()
  return mesh
}

// Une plinthe au ras du mur : même peinture, même lumière cuite. Seule sa fine
// épaisseur la laisse deviner.
function skirting({ o, u, v, atlas }: Face) {
  const height = .086, depth = .011
  const origin = new V(...o!), along = new V(...u), across = new V(...v)
  const [x, y, w, h] = atlas, rise = height/across.length()
  const inward = new V().crossVectors(along,across).setLength(depth)
  const points:T.Vector3[] = [], light:number[] = [], grain:number[] = []
  const place = (a:number,b:number,out:number) => {
    const wall = origin.clone().addScaledVector(along,a).addScaledVector(across,b)
    light.push(x+w*a,y+h*b)
    grain.push(a*along.length(),b*across.length()+out*depth)
    points.push(wall.addScaledVector(inward,out))
  }
  for (const [b,out] of [[0,1],[rise,1],[rise,1],[rise,0]]) for (const a of [0,1]) place(a,b,out)
  const mesh = new T.BufferGeometry().setFromPoints(points)
  mesh.setAttribute('uv1',new T.Float32BufferAttribute(light,2))
  mesh.setAttribute('uv',new T.Float32BufferAttribute(grain,2))
  mesh.setIndex([0,1,3,0,3,2, 4,5,7,4,7,6])
  // Le dessus garde la normale du mur : tourné vers le ciel, il prendrait un liseré de soleil.
  mesh.setAttribute('normal',new T.Float32BufferAttribute(points.flatMap(()=>inward.clone().normalize().toArray()),3))
  return mesh
}

// The face, its plaster grain and its baked light map all use the same cut.
export type Opening = {wall:number; centre:number; width:number; height:number}
function cut(f:Face, door:Opening) {
  const axis = f.u[0] ? 0 : 2
  const [x,y,w,h] = f.atlas
  const mid = (door.centre-f.o![axis])/f.u[axis]
  const half = door.width / (2*Math.abs(f.u[axis]))
  function piece(a:number,b:number,v=0):Face {
    return {...f, o:f.o!.map((n,i)=>n+f.u[i]*a+f.v[i]*v),
      u:f.u.map(n=>n*(b-a)),v:f.v.map(n=>n*(1-v)),
      atlas:[x+w*a,y+h*v,w*(b-a),h*(1-v)]}
  }
  return [piece(0,mid-half),piece(mid+half,1),piece(mid-half,mid+half,door.height/f.v[1])]
}

export function architecture(plan:Plan, door?:Opening) {
  const {room:R,roomName,softSun,toSun} = plan
  const {x:X,z:Z,height:H,top} = R
  const {spotTargets} = layout(plan)
  const daylight = {value:new T.Color(1,1,1)}
  const wall = door && R.faces.filter(f=>f.kind==='wall')[door.wall]
  const faces = R.faces.flatMap(f=>door && f===wall ? cut(f,door) : [f])
  const float = (n:number) => n.toFixed(4)
  const halfRoom = `vec2(${float(X)},${float(Z)})`
  const occlusion = /* glsl */ `
    // Near-field occlusion at the joint between the walls and floor.
    vec2 walls = ${halfRoom} - abs(vSite.xz);
    float corner = max(walls.x,walls.y);
    float under = max(0.,vSite.y);
    outgoingLight *= 1. - .29*exp(-under*5.9) - .16*exp(-under*29.) - .21*exp(-corner*3.);
    outgoingLight *= mix(vec3(.99,.978,.96),vec3(1.03,1.,.96),clamp(vSite.y*.45,0.,1.));
  `
  // Swap the clear-sky part of the bake for the current weather and keep the
  // constant glow of the picture lamps.
  const lighting = /* glsl */ `
    irradiance = vec3(0.);
    #include <lights_fragment_maps>
    vec3 lamps = texture2D(lampMap,vLightMapUv).rgb;
    irradiance = (lamps + max(lightMapTexel.rgb-lamps,0.)*daylight) * lightMapIntensity;
  `
  // Parquet de chêne en larges lames posées vers le mur du fond. Chaque lame
  // prélève un autre morceau du veinage. Les dérivées viennent des coordonnées
  // continues, sinon les mipmaps dessineraient un liseré à chaque raccord.
  const random3 = /* glsl */ `
    vec3 random3(vec2 n) {
      vec3 p = fract(vec3(n.xyx) * vec3(.1031,.1030,.0973));
      p += dot(p,p.yxz+33.33);
      return fract((p.xxy+p.yzz)*p.zyx);
    }
  `
  const planks = /* glsl */ `
    vec2 board = vec2(.19,2.3);
    float row = floor(vSite.x/board.x);
    float run = vSite.z/board.y + random3(vec2(row+80.,7.)).x;
    vec3 tone = random3(vec2(row+80.,floor(run)+40.));
    vec2 spot = vec2(fract(vSite.x/board.x),fract(run)) * board;
    vec2 grain = vMapUv + tone.xy;
    vec2 grainX = dFdx(vMapUv), grainY = dFdy(vMapUv);
    vec3 oak = textureGrad(map,grain,grainX,grainY).rgb;
    // Un chêne huilé, un peu plus clair et moins doré que les cadres.
    oak = mix(oak,vec3(dot(oak,vec3(.3,.59,.11))),.06);
    oak *= (.84+.3*tone.z) * mix(vec3(1.035,1.,.94),vec3(.975,1.,1.05),tone.x);
    ${roomName==='music'?'oak *= vec3(.6,.42,.3);':roomName==='jewel'?'oak *= vec3(.66,.41,.28);':''}
    diffuseColor.rgb *= oak;
  `
  // Ce qui touche le sol au centre : le socle. Le gravier est à fleur de parquet, et
  // l'ombre du violoncelle est déjà dans la cuisson.
  const footprint = {
    garden: '100.',
    sculpture: 'length(max(abs(vSite.xz)-vec2(.31),vec2(0)))',
    music: '100.',
    jewel: '100.',
  }[roomName]
  const skylight = roomName === 'jewel' ? `float sky = 0.;` + R.openings.map(([a,b,c,d]) => /* glsl */ `
    { vec2 well = 1. - smoothstep(vec2(${float((b-a)/2)})-spread*.5,vec2(${float((d-c)/2)})+spread*.5,abs(ceiling-vec2(${float((a+b)/2)},${float((c+d)/2)})));
      sky += .3*well.x*well.y; }`).join('') : R.oculus ? /* glsl */ `
    float sky = 1. - smoothstep(${float(R.oculus[2])}-spread*.7,${float(R.oculus[2])}+spread*.7,
      length(ceiling-vec2(${float(R.oculus[0])},${float(R.oculus[1])})));
  ` : /* glsl */ `
    vec2 mainWell = 1. - smoothstep(vec2(2.54,2.7)-spread,vec2(2.54,2.7)+spread,abs(ceiling - vec2(.5,-.5)));
    vec2 flank = 1. - smoothstep(vec2(.2),vec2(spread),abs(abs(ceiling)-vec2(5.2)));
    float sky = mainWell.x*mainWell.y + .29 * max(flank.x,flank.y);
  `
  const ground = /* glsl */ `
    vec2 wallGap = ${halfRoom} - abs(vSite.xz);
    float wallDistance = min(wallGap.x,wallGap.y);
    float around = ${footprint};
    outgoingLight *= (1. - .22*exp(-wallDistance*3.8) - .22*exp(-wallDistance*28.));
    outgoingLight *= 1. - .18*exp(-around*4.) - .16*exp(-around*21.);
    // Joints fins entre les lames, lissés quand le regard est rasant.
    vec2 pix = max(vec2(fwidth(vSite.x),fwidth(vSite.z)),vec2(.0001));
    vec2 joint = min(spot,board-spot);
    vec2 groove = (1.-smoothstep(.0011-pix*.52,.0011+pix*.52,joint)) * min(vec2(1.),.0026/pix);
    outgoingLight *= 1. - .55 * max(groove.x,groove.y);

    // Rough specular lobe from the roof lights. A projected light source rather
    // than a second scene render avoids doubling the cost on a phone.
    vec3 ray = reflect(normalize(vSite-cameraPosition),vec3(0.,1.,0.));
    vec2 ceiling = vSite.xz + ray.xz * (${float(H*.75+top*.25)} / max(ray.y,.03));
    float spread = 1.4 + 2.7 * roughnessFactor;
    ${skylight}
    outgoingLight += (vec3(.86,.92,1.)*sky*.15*daylight+.022) * (1. - roughnessFactor) * smoothstep(0.,.3,ray.y);
  `

  function shell(scene:T.Scene, surfaces:ReturnType<typeof createSurfaces>) {
    const [light,lamps] = [roomName,roomName==='sculpture'?'lamps':roomName+'-lamps'].map(name=>{
      const map = new T.TextureLoader().load('/room/'+name+'.webp')
      map.channel = 1
      map.colorSpace = T.SRGBColorSpace
      map.anisotropy = 8
      map.generateMipmaps = false
      map.minFilter = T.LinearFilter
      return map
    })
    const render = {floor:surfaces.floor, wall:surfaces.wall, ceiling:surfaces.wall.clone(), reveal:surfaces.wall.clone()}
    if (roomName==='music') {
      render.wall.color.set(0x466480)
      render.ceiling.color.set(0xd5d0c5)
    }
    if (roomName==='jewel') {
      render.wall = velvet()
      render.ceiling.color.set(0xd8cfc4)
    }
    for (const [kind,material] of Object.entries(render)) {
      const charts = faces.filter(f=>f.kind===kind).map(sheet)
      const mesh = new T.Mesh(mergeGeometries(charts),material)
      mesh.name = kind
      material.lightMap = light
      material.lightMapIntensity = 4 * Math.PI * (kind === 'floor' ? .72 : kind === 'wall' && roomName === 'jewel' ? 1.9 : 1.)
      material.shadowSide = T.DoubleSide
      // Hemi light is reserved for the movable exhibition and planting.
      material.customProgramCacheKey = ()=> 'daylight-'+roomName+'-'+kind
      material.onBeforeCompile = shader => {
        Object.assign(shader.uniforms,{lampMap:{value:lamps},daylight})
        shader.vertexShader = 'varying vec3 vSite;\n'+shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvSite = position;')
        shader.fragmentShader = 'varying vec3 vSite;\nuniform sampler2D lampMap;\nuniform vec3 daylight;\n' + shader.fragmentShader
          .replace('#include <lights_fragment_maps>', lighting)
          // The sun always clears the north wall well above its corner. Shadow bias
          // would otherwise leave a bright sliver down the joint.
          .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>'+(kind === 'wall' ? `
            float sunlit = smoothstep(${float(.01-Z)},${float(.12-Z)},vSite.z);
            // De même au ras du plafond et des angles.
            vec2 aside = ${halfRoom} - abs(vSite.xz);
            sunlit *= smoothstep(.012,.04,min(max(aside.x,aside.y),${float(H)}-vSite.y));
            reflectedLight.directDiffuse *= sunlit;
            reflectedLight.directSpecular *= sunlit;` : ''))
          .replace('#include <opaque_fragment>', (kind === 'floor' ? ground : kind === 'wall' ? occlusion+(roomName==='jewel'?sheen:'') : '')+'\n#include <opaque_fragment>')
        if(kind === 'floor') shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>','#include <common>\n'+random3)
          .replace('#include <map_fragment>',planks)
          .replace('#include <roughnessmap_fragment>','float roughnessFactor = roughness * textureGrad(roughnessMap,grain,grainX,grainY).g;')
          .replace('#include <normal_fragment_maps>',`
            vec3 mapN = textureGrad(normalMap,grain,grainX,grainY).xyz*2.-1.;
            mapN.xy *= normalScale;
            normal = normalize(tbn*mapN);`)
      }
      mesh.receiveShadow = true
      mesh.castShadow = kind !== 'floor' && !softSun
      scene.add(mesh)
    }
    const paint = render.wall.clone()
    paint.color.multiplyScalar(.93)
    paint.onBeforeCompile = render.wall.onBeforeCompile
    paint.customProgramCacheKey = render.wall.customProgramCacheKey
    const base = new T.Mesh(mergeGeometries(faces.filter(f=>f.kind==='wall' && f.o![1]===0).map(skirting)),paint)
    base.name = 'Plinthes'
    base.receiveShadow = true
    scene.add(base)
    return render.ceiling
  }

  function buildRoom(scene: T.Scene) {
    const surfaces = createSurfaces()
    const ceiling = shell(scene,surfaces)
    const batches = new Map<T.Material,T.BufferGeometry[]>()
    const add = (m:T.Material,g:T.BufferGeometry) => {
      if(!batches.has(m)) batches.set(m,[])
      batches.get(m)!.push(g)
    }
    const box = (m:T.Material, x:number,y:number,z:number,w:number,h:number,d:number) =>
      add(m, new T.BoxGeometry(w,h,d).translate(x,y,z))
    const track = ceilingPaint(ceiling, plan)
    track.color.multiplyScalar(.93)
    // Les linteaux des verrières ont la couleur moyenne de l'enduit des murs.
    const lintel = new T.MeshStandardMaterial({color:0xe8e5dd,roughness:.9})
    const lens = new T.MeshBasicMaterial({color:0xfff5d7})
    const sky = new T.MeshBasicMaterial({name:'Skylight diffuser',color:0xf9fbff,side:T.DoubleSide})
    // Derrière les arêtes, la maçonnerie bouche les jours : ni ciel ni soleil n'y filtrent.
    const masonry = new T.MeshBasicMaterial({color:{garden:0x8d7f69,sculpture:0x8d7f69,music:0x2b2721,jewel:0x2a1512}[roomName]})
    for (const sign of [-1,1]) {
      box(masonry,sign*(X+.05),H+.062,0,.3,.12,Z*2+.4)
      box(masonry,0,H+.062,sign*(Z+.05),X*2+.4,.12,.3)
      box(masonry,sign*(X+.072),H,0,.14,.3,Z*2+.4)
      box(masonry,0,H,sign*(Z+.072),X*2+.4,.3,.14)
      for (const side of [-1,1]) {
        box(masonry,sign*(X+.072),H/2,side*Z,.14,H+.2,.4)
        box(masonry,sign*X,H/2,side*(Z+.072),.4,H+.2,.14)
      }
    }
    // The sculpture and music rooms have their own oak lanterns and light fittings.
    if (roomName === 'garden') {
      // Top edge of each deep light well, with the slender transoms recessed.
      for (const [i,[a,b,c,d]] of R.openings.entries()) {
        const x=(a+b)*.5, z=(c+d)*.5, w=b-a, h=d-c
        for(const sign of [-1,1]){
          box(lintel, x+sign*(w/2-.023),top-.066,z,.046,.135,h)
          box(lintel, x,top-.066,z+sign*(h/2-.023),w,.135,.046)
        }
        if(!i) {
          for (let j=1;j<4;j++) box(lintel,a+w*j/4,top-.085,z,.063,.18,h)
          box(lintel,x,top-.026,z,w,.06,.052)
        } else {
          // A translucent diffuser admits bounced light from these slots.
          box(sky,x,top,z,w,.018,h)
          for(let j=1;j<6;j++){
            if(w>h) box(lintel,a+w*j/6,top-.049,z,.031,.087,h)
            else box(lintel,x,top-.049,c+h*j/6,w,.087,.031)
          }
        }
      }
      for (const sign of [-1,1]){
        // Recessed ceiling tracks.
        box(track,sign*(X-1.65),H-.012,0,.042,.028,8)
        box(track,0,H-.012,sign*(Z-1.65),8,.028,.042)
      }
      // Lights share the placement of the baked cones. The emitting lens sits
      // behind the lip of an anodised barrel.
      for(const {normal,base} of spotTargets){
        const pin = base.clone().addScaledVector(normal,1.65).setY(H-.13)
        const dir = base.clone().sub(pin).normalize()
        box(track, pin.x,H-.078,pin.z,.033,.125,.033)
        const orient = new T.Quaternion().setFromUnitVectors(new V(0,1,0),dir)
        for(const [m,r,l,t] of [[track,.057,.145,.047],[lens,.042,.002,.12]] as const){
          const pos=pin.clone().addScaledVector(dir,t)
          add(m,new T.CylinderGeometry(r,r,l,24).applyQuaternion(orient).translate(pos.x,pos.y,pos.z))
        }
      }
    }
    for (const [material,geometry] of batches) {
      const mesh=new T.Mesh(mergeGeometries(geometry),material)
      mesh.castShadow=material!==lens && !(material===masonry && softSun)
      mesh.receiveShadow=material instanceof T.MeshStandardMaterial
      scene.add(mesh)
    }
    return {...surfaces,ceiling}
  }

  function illuminate(scene:T.Scene, compact:boolean) {
    // La salle bleue est plus sombre : ses meubles reçoivent moins de lumière diffuse.
    const hemi=new T.HemisphereLight(0xfff9eb,0xd0b99d,{garden:2.22,sculpture:2.22,music:1.95,jewel:1.75}[roomName])
    scene.add(hemi)
    const sun = new T.DirectionalLight(...(roomName==='jewel'?[0xfff3e6,2.5]:R.oculus?[0xfff0da,4.4]:[0xffe7bc,7.5]) as [number,number])
    sun.position.set(toSun[0],toSun[1],toSun[2])
    sun.castShadow = true
    const size = compact ? 2048 : 4096
    sun.shadow.mapSize.set(size,size)
    const c = sun.shadow.camera
    const reach = {garden:8.45,sculpture:8.45,music:4,jewel:5.6}[roomName]
    Object.assign(c,{left:-reach,right:reach,top:reach,bottom:-reach,near:1,far:28})
    c.updateProjectionMatrix()
    sun.shadow.bias = -.000095
    sun.shadow.normalBias = roomName==='jewel' ? .014 : .005
    sun.shadow.radius = compact ? 2.1 : 3.6
    scene.add(sun,sun.target)
    scene.background = new T.Color(0xe3f2ff)
    return {sun,hemi,daylight}
  }
  return {buildRoom,illuminate}
}
