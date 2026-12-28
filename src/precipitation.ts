import type { Plan } from './room'
import * as THREE from 'three'

// Everything seen through the skylight lies in a pyramid spreading up from the
// eye. Each particle lives on an endless horizontal lattice, and the shader
// draws the one copy that falls inside that pyramid at its height. The lattice
// is fixed to the world, so walking around the room never drags the weather.
const DEPTH = 6.5
const SPACING = 16
const RAIN = 9000
const SNOW = 13000
// Whole numbers of falls fit in this many seconds, so the clock can wrap
// without a jump and stay precise however long the visit lasts.
const LOOP = 240

export function createPrecipitation(scene: THREE.Scene, {room,clear}: Plan) {
  // Une ou plusieurs vitres claires : le plafond cache ce qui tombe entre elles.
  const panes = room.openings.slice(0, clear)
  const [x0, x1, z0, z1] = [0, 1, 2, 3].map(i => Math[i % 2 ? 'max' : 'min'](...panes.map(pane => pane[i])))

  const weatherVolume = /* glsl */ `
    #define DEPTH ${DEPTH.toFixed(3)}
    #define SPACING ${SPACING.toFixed(3)}
    #define LOOP ${LOOP.toFixed(1)}
    #define TOP ${room.top.toFixed(3)}
    const vec2 middle = vec2(${((x0 + x1) / 2).toFixed(3)}, ${((z0 + z1) / 2).toFixed(3)});
    const vec2 reach = vec2(${((x1 - x0) / 2).toFixed(3)}, ${((z1 - z0) / 2).toFixed(3)});
    // The same bearing as the runoff on the glass.
    const vec2 downwind = vec2(-.28, .96);
    const vec4 hidden = vec4(0., 0., 2., 1.);

    attribute vec4 seed;
    attribute float order;
    uniform float clock, strength;
    uniform vec2 resolution;

    // Returns a fresh place on the lattice for each fall, and how far along it is.
    vec3 fall(float speed, out float seconds) {
      float falls = floor(speed * LOOP / DEPTH + .5);
      float run = seed.x + falls * clock;
      float age = fract(run);
      seconds = age * LOOP / falls;
      // The clock's last fall is also its first. mod() may round this wrongly.
      float count = floor(run);
      count -= falls * step(falls - .5, count);
      vec2 place = fract(seed.yz + count * vec2(.7548777, .5698403));
      return vec3(place * SPACING, age);
    }

    float spread(float height) {
      return (TOP + height - cameraPosition.y) / max(.1, TOP - cameraPosition.y);
    }

    vec2 nearestCopy(vec2 p, float height) {
      vec2 centre = cameraPosition.xz + (middle - cameraPosition.xz) * spread(height);
      return centre + mod(p - centre + SPACING * .5, SPACING) - SPACING * .5;
    }

    bool throughSkylight(vec3 p, float margin) {
      vec2 crossing = cameraPosition.xz + (p.xz - cameraPosition.xz) / spread(p.y - TOP);
      return all(lessThan(abs(crossing - middle), reach + margin));
    }

    // Particles arrive a few at a time as the weather sets in.
    float arrival() {
      return smoothstep(order, order + .12, strength * 1.12);
    }
  `

  const rainVertex = /* glsl */ `
    ${weatherVolume}
    varying vec2 vStreak;
    varying float vWidth, vAlpha;
    void main() {
      gl_Position = hidden;
      float seconds;
      float speed = mix(8., 9., fract(seed.w * 7.31));
      vec3 drop = fall(speed, seconds);
      vec2 wind = downwind * mix(2.1, 2.9, seed.w);
      vec3 velocity = vec3(wind.x, -speed, wind.y);
      float shutter = mix(.024, .046, fract(seed.w * 13.7));
      float trail = speed * shutter;

      // The head runs on past the glass until its trail has gone in too.
      float height = mix(DEPTH, -trail, drop.z);
      vec3 head = vec3(nearestCopy(drop.xy + wind * seconds, max(0., height)), TOP + height).xzy;
      vec3 tail = head - velocity * shutter;
      head -= velocity * max(0., TOP - head.y) / speed;
      if (!throughSkylight((head + tail) * .5, .25)) return;

      vec4 a = projectionMatrix * viewMatrix * vec4(tail, 1.);
      vec4 b = projectionMatrix * viewMatrix * vec4(head, 1.);
      if (min(a.w, b.w) < .1) return;
      vec2 start = a.xy / a.w * resolution * .5, end = b.xy / b.w * resolution * .5;
      vec2 line = end - start;
      float span = length(line);
      vec2 along = span > .01 ? line / span : vec2(0., -1.);

      // Never thinner than a pixel. Lost width becomes transparency instead.
      float width = mix(.0036, .0095, pow(seed.w, 3.)) * projectionMatrix[1][1] * resolution.y * .5 / b.w;
      vWidth = max(1.15, width);
      float squall = .82 + .18 * sin(dot(head.xz, downwind) * .9 - clock * 6.2831853 * 58.);
      vAlpha = width / vWidth * squall * arrival() * (1. - smoothstep(DEPTH * .7, DEPTH, height));

      float side = position.x * (vWidth * .5 + 1.);
      vStreak = vec2(side, position.y);
      vec2 pixel = mix(start - along, end + along, position.y) + vec2(-along.y, along.x) * side;
      vec4 clip = mix(a, b, position.y);
      gl_Position = vec4(pixel / resolution * 2., clip.z / clip.w, 1.);
    }
  `

  const rainFragment = /* glsl */ `
    uniform float light;
    varying vec2 vStreak;
    varying float vWidth, vAlpha;
    void main() {
      float body = clamp(vWidth * .5 + .5 - abs(vStreak.x), 0., 1.);
      float ends = smoothstep(0., .55, vStreak.y) * (1. - smoothstep(.8, 1., vStreak.y));
      vec3 color = vec3(.78, .88, 1.) * (.48 + .36 * light);
      gl_FragColor = vec4(color, .85 * body * ends * vAlpha);
      #include <colorspace_fragment>
    }
  `

  const snowVertex = /* glsl */ `
    ${weatherVolume}
    varying vec2 vFlake;
    varying float vRadius, vBlur, vAlpha, vTone, vTurn;
    void main() {
      gl_Position = hidden;
      float seconds;
      float size = seed.w * seed.w;
      float radius = mix(.0095, .029, size * size) * mix(.8, 1.2, fract(seed.w * 91.7));
      // Broad flakes catch more air, but the heavy clumps still fall faster.
      float speed = mix(.85, 1.55, .65 * fract(seed.w * 17.3) + .35 * size);
      vec3 flake = fall(speed, seconds);
      float height = mix(DEPTH, radius, flake.z);
      vec2 sway = 6.2831853 * seed.yz + seconds * mix(vec2(1.3, 1.7), vec2(3.6, 3.1), seed.zy);
      vec2 wind = downwind * mix(.35, .75, fract(seed.w * 29.9));
      vec2 drift = wind * seconds + mix(.03, .11, seed.x) * vec2(sin(sway.x), cos(sway.y));
      vec3 p = vec3(nearestCopy(flake.xy + drift, height), TOP + height).xzy;
      if (!throughSkylight(p, .05)) return;
      vec4 clip = projectionMatrix * viewMatrix * vec4(p, 1.);
      if (clip.w < .1) return;

      // Falling through an exposure draws each flake out very slightly.
      vec4 before = clip - projectionMatrix * viewMatrix * vec4(vec3(wind.x, -speed, wind.y) * .017, 0.);
      vec2 path = (clip.xy / clip.w - before.xy / before.w) * resolution * .5;
      float travel = length(path);
      vec2 along = travel > .01 ? path / travel : vec2(1., 0.);

      float size2d = radius * projectionMatrix[1][1] * resolution.y * .5 / clip.w;
      vRadius = max(.8, size2d);
      vBlur = .45 + size2d * mix(.85, .62, smoothstep(3.4, 6., clip.w));
      float stretch = 1. + .5 * travel / vRadius;
      float coverage = min(1., size2d / vRadius);
      vAlpha = coverage * coverage * arrival() * mix(1., .7, travel / (travel + 2. * vRadius))
        * smoothstep(0., .06, height) * (1. - smoothstep(DEPTH * .7, DEPTH, height));
      vTone = fract(seed.w * 53.1);
      vTurn = 6.2831853 * seed.y + seconds * (seed.z - .5) * 3.;
      vFlake = position.xy * vec2(1., 2.) - vec2(0., 1.);
      vFlake *= vRadius * 1.27 + vBlur;
      vec2 offset = along * vFlake.x * stretch + vec2(-along.y, along.x) * vFlake.y;
      gl_Position = vec4(clip.xy / clip.w + offset / resolution * 2., clip.z / clip.w, 1.);
    }
  `

  const snowFragment = /* glsl */ `
    uniform float light;
    varying vec2 vFlake;
    varying float vRadius, vBlur, vAlpha, vTone, vTurn;
    void main() {
      // Loose clumps of crystals, never quite round.
      float angle = atan(vFlake.y, vFlake.x + 1e-5) + vTurn;
      float outline = vRadius * (1. + .17 * sin(2. * angle) + .1 * sin(3. * angle + vTone * 9.));
      float r = length(vFlake);
      float body = 1. - smoothstep(outline - vBlur, outline + vBlur, r);
      // Half are grey against the cloud they fall from. The rest catch the light,
      // with only a breath of shade around them to lift them off the sky.
      float bright = smoothstep(.4, .6, vTone);
      vec3 shade = mix(vec3(.46, .53, .62), vec3(.64, .71, .79), fract(vTone * 7.7));
      vec3 color = mix(shade, vec3(1.02, 1.04, 1.06), bright * smoothstep(.12, .55, body));
      float alpha = body * mix(.68, .3 + .65 * body, bright);
      gl_FragColor = vec4(color * (.25 + .75 * light), alpha * vAlpha);
      #include <colorspace_fragment>
    }
  `

  function particles(count: number, firstSeed: number) {
    let state = firstSeed
    const random = () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0
      return state / 2 ** 32
    }
    const geometry = new THREE.InstancedBufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0], 3))
    geometry.setIndex([0, 1, 2, 0, 2, 3])
    geometry.setAttribute('seed', new THREE.InstancedBufferAttribute(Float32Array.from({ length: count * 4 }, random), 4))
    geometry.setAttribute('order', new THREE.InstancedBufferAttribute(Float32Array.from({ length: count }, (_, i) => i / count), 1))
    // All the weather is seen through the glass. Cull it with the skylight.
    geometry.boundingSphere = new THREE.Sphere(
      new THREE.Vector3((x0 + x1) / 2, room.top, (z0 + z1) / 2), Math.hypot(x1 - x0, z1 - z0) / 2)
    return geometry
  }

  function createLayer(scene: THREE.Scene, name: string, count: number, seed: number, vertexShader: string, fragmentShader: string) {
    const uniforms = {
      clock: { value: 0 },
      strength: { value: 0 },
      light: { value: 1 },
      resolution: { value: new THREE.Vector2(1, 1) },
    }
    const material = new THREE.ShaderMaterial({
      uniforms, vertexShader, fragmentShader,
      transparent: true, depthWrite: false, toneMapped: false, side: THREE.DoubleSide,
    })
    const geometry = particles(count, seed)
    const mesh = new THREE.Mesh(geometry, material)
    const viewport = new THREE.Vector4()
    mesh.name = name
    mesh.visible = false
    mesh.matrixAutoUpdate = false
    mesh.raycast = () => {}
    // Behind the water and frost on the panes, and anything clear in the room.
    mesh.renderOrder = -1
    mesh.onBeforeRender = renderer => {
      renderer.getCurrentViewport(viewport)
      uniforms.resolution.value.set(viewport.z, viewport.w)
      material.uniformsNeedUpdate = true
    }
    scene.add(mesh)

    return (clock: number, strength: number, light: number) => {
      mesh.visible = strength > 0
      geometry.instanceCount = Math.ceil(count * Math.min(1, strength * 1.12))
      uniforms.clock.value = clock
      uniforms.strength.value = strength
      uniforms.light.value = light
    }
  }

  const rainfall = createLayer(scene, 'Rain above the skylight', RAIN, 48271, rainVertex, rainFragment)
  const snowfall = createLayer(scene, 'Snow above the skylight', SNOW, 91193, snowVertex, snowFragment)

  return (timeSeconds: number, rain: number, snow: number, light: number): void => {
    const clock = (timeSeconds / LOOP) % 1
    rainfall(clock, rain, light)
    snowfall(clock, snow, light)
  }
}
