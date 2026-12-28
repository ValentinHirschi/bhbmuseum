import type { Plan } from './room'
import * as THREE from 'three'

// Keep all the panes in one draw. Signed coordinates from each pane centre
// let the frost follow the glazing bars as well as the outer frame.
function paneGeometry({room,clear}: Plan) {
  const positions: number[] = [], panes: number[] = [], indices: number[] = []
  if (room.oculus) {
    // Un éventail de triangles : la première coordonnée vaut la distance au centre.
    const [x, z, radius] = room.oculus, sides = 72
    positions.push(x, room.top - 0.016, z)
    panes.push(0, 0, radius, 1000)
    for (let i = 0; i <= sides; i++) {
      const angle = i / sides * Math.PI * 2
      positions.push(x + radius * Math.cos(angle), room.top - 0.016, z + radius * Math.sin(angle))
      panes.push(radius, 0, radius, 1000)
      if (i) indices.push(0, i, i + 1)
    }
  } else for (const [i, [a, b, c, d]] of room.openings.entries()) {
    const cols = clear > 1 ? 1 : i === 0 ? 4 : b - a > d - c ? 6 : 1
    const rows = clear > 1 ? 1 : i === 0 ? 2 : cols === 1 ? 6 : 1
    const w = (b - a) / cols, h = (d - c) / rows
    for (let x = 0; x < cols; x++) {
      for (let z = 0; z < rows; z++) {
        const start = positions.length / 3
        for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
          positions.push(a + w * (x + u), room.top - 0.016, c + h * (z + v))
          panes.push((u - 0.5) * w, (v - 0.5) * h, w / 2, h / 2)
        }
        indices.push(start, start + 1, start + 2, start, start + 2, start + 3)
      }
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('pane', new THREE.Float32BufferAttribute(panes, 4))
  geometry.setIndex(indices)
  return geometry
}

// A small repeatable noise field doubles as a table of random drop attributes.
// Mips soften the finest ice crystals when seen across the room.
function noiseField() {
  const bytes = new Uint8Array(128 * 128 * 4)
  let seed = 32917
  for (let i = 0; i < bytes.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    bytes[i] = seed >>> 24
  }
  const texture = new THREE.DataTexture(bytes, 128, 128)
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping
  texture.magFilter = THREE.LinearFilter
  texture.minFilter = THREE.LinearMipmapLinearFilter
  texture.generateMipmaps = true
  texture.needsUpdate = true
  return texture
}

const vertexShader = /* glsl */ `
  attribute vec4 pane;
  varying vec4 vPane;
  varying vec2 vGlass;
  void main() {
    vPane = pane;
    vGlass = position.xz;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
  }
`

const fragmentShader = /* glsl */ `
  uniform sampler2D field;
  uniform float time, rain, snow;
  varying vec4 vPane;
  varying vec2 vGlass;

  vec4 randomCell(vec2 id) {
    return textureLod(field, (id + .5) / 128., 0.);
  }

  // Shadow and sky reflection on opposite faces of a water lens.
  vec2 bead(vec2 p, float radius, float pixel) {
    float r = length(p);
    float aa = pixel * .62;
    float body = 1. - smoothstep(radius - aa, radius + aa, r);
    float rim = smoothstep(.36 * radius, radius, r);
    float spec = 1. - smoothstep(.06 * radius, .48 * radius + aa,
                                length(p - radius * vec2(-.36, .41)));
    float crescent = max(0., dot(p / radius, vec2(.64, -.77)));
    return body * min(1., radius / pixel)
      * vec2(.23 + .41 * rim, .91 * spec + .73 * rim * crescent);
  }

  vec2 droplets(vec2 p, float size, float pixel) {
    vec2 cell = p / size;
    vec4 rnd = randomCell(floor(cell));
    vec2 offset = (fract(cell) - .5 - (rnd.xy - .5) * .58) * size;
    float radius = size * (.052 + .14 * rnd.z * rnd.z);
    return bead(offset, radius, pixel) * smoothstep(.13, .47, rnd.w);
  }

  vec2 runoff(vec2 p, float pixel) {
    // Independent lanes of wind-driven water. Warp in glass coordinates
    // so each moving head feeds a stationary, winding trail.
    float lane = floor(p.x / .32);
    vec4 flow = randomCell(vec2(lane, 29.));
    vec2 bend = texture2D(field, p * vec2(2., 4.) / 128.).xy - .5;
    vec2 fine = texture2D(field, p * vec2(7., 19.) / 128.).xy - .5;
    float x = p.x - (lane + .5) * .32 + bend.x * .068 + fine.x * .012;
    float travel = time * (.18 + .36 * flow.x) + flow.y * 13.;
    travel += .035 * sin(4.7 * time + flow.z * 6.28);
    float y = (p.y - travel) / 1.57;
    vec4 drop = randomCell(vec2(lane, floor(y)));
    x += (drop.x - .5) * .176;
    float dy = (fract(y) - .71) * 1.57;
    float tail = smoothstep(-.98, -.02, dy) * (1. - smoothstep(-.018, .003, dy));
    float width = (.005 + fine.y * .006 + bend.y * .004) * (.45 + tail);
    float film = tail * (1. - smoothstep(width - pixel, width + pixel, abs(x)));
    vec2 stream = film * vec2(.29, .48 * smoothstep(-pixel, pixel, x));
    stream += bead(vec2(x, dy * .65), .014 + .01 * drop.y, pixel);
    return stream * smoothstep(.18, .57, drop.z);
  }

  vec2 impacts(vec2 p, float pixel) {
    vec2 grid = p / .39;
    vec2 id = floor(grid);
    vec4 rhythm = randomCell(id);
    float cycle = time * (.97 + .68 * rhythm.y) + rhythm.z;
    vec4 drop = randomCell(id + vec2(19., 47.) * floor(cycle));
    float age = fract(cycle);
    vec2 delta = (fract(grid) - .5 - (drop.xy - .5) * .42) * .39;
    // Small variations in the water film break up the circular wave fronts.
    vec2 film = texture2D(field, p * 22. / 128.).xy;
    float r = length(delta) * (.95 + .1 * film.x);
    float radius = (.079 + .031 * drop.z) * sqrt(age);
    float width = .0028 + .54 * pixel;
    vec2 rings = 1. - smoothstep(vec2(0.), vec2(width),
                                   abs(r - radius + vec2(0., .005)));
    float flash = (1. - smoothstep(0., .014 + pixel, r)) * (1. - smoothstep(0., .14, age));
    return (rings * min(1., .006 / pixel) + vec2(.25, .8) * flash)
      * (.17 + .45 * drop.w) * (.35 + 1.1 * film.y) * (1. - smoothstep(.02, .66, age));
  }

  vec4 rainFilm(float pixel) {
    vec2 p = mat2(.96, -.28, .28, .96) * vGlass;
    vec2 water = runoff(p, pixel);
    water += droplets(vGlass, .104, pixel);
    water += .72 * droplets(p, .054, pixel);
    water += impacts(p, pixel);
    float shine = min(.92, water.y);
    float shade = min(.68, water.x) * (1. - shine);
    return vec4(vec3(.017, .038, .063) * shade + vec3(.85, .95, 1.) * shine, shade + shine);
  }

  vec4 frost() {
    vec2 edge = vPane.zw - abs(vPane.xy);
    vec2 p = vGlass / 128.;
    vec4 drift = texture2D(field, p * 1.73);
    vec4 bank = texture2D(field, p * 5.4 + drift.xy * .011);
    vec4 melt = texture2D(field, p * 17.3 + bank.yz * .009);
    vec4 ice = texture2D(field, p * 56.4 + melt.yz * .009);
    vec4 grain = texture2D(field, p * 159.);
    // Asymmetric banks build against the windward sill and in corners.
    float depth = .21 - min(edge.x, edge.y) + .12 * (1. - smoothstep(.08, .43, max(edge.x, edge.y)));
    depth += .067 * vPane.y / vPane.w + .54 * (drift.x - .5) + .27 * (bank.x - .5)
           + .12 * (melt.x - .5) + .066 * (ice.x - .5) + .041 * (grain.x - .5);
    float snowpack = smoothstep(-.014, .105, depth);
    float slush = smoothstep(-.09, .023, depth);
    float lace = 1. - smoothstep(.002, .025, abs(depth));
    float light = .19 * (bank.z - .5) + .26 * (ice.z - .5) + .27 * (grain.y - .5);
    vec3 powder = vec3(.62, .665, .715) + .8 * light - .15 * smoothstep(.14, .47, depth);
    vec3 color = mix(vec3(.33, .37, .415), powder, snowpack) + lace * .12;
    float alpha = slush * (.28 + .15 * melt.y) + .46 * snowpack + .17 * lace;
    return vec4(color * alpha, alpha);
  }

  void main() {
    float pixel = max(.0001, max(length(dFdx(vGlass)), length(dFdy(vGlass))));
    vec4 film = vec4(0.);
    if (rain > 0.) film = rain * rainFilm(pixel);
    if (snow > 0.) {
      vec4 ice = snow * frost();
      film = ice + (1. - ice.a) * film;
    }
    gl_FragColor = vec4(film.rgb / max(.0001, film.a), film.a);
    #include <colorspace_fragment>
  }
`

export function createWeatherGlass(scene: THREE.Scene, plan: Plan) {
  const uniforms = {
    field: { value: noiseField() },
    time: { value: 0 },
    rain: { value: 0 },
    snow: { value: 0 },
  }
  const material = new THREE.ShaderMaterial({
    uniforms, vertexShader, fragmentShader,
    transparent: true, depthWrite: false, toneMapped: false,
  })
  const glass = new THREE.Mesh(paneGeometry(plan), material)
  glass.name = 'Weather on skylight glass'
  glass.visible = false
  glass.renderOrder = 1
  scene.add(glass)

  return (timeSeconds: number, rain: number, snow: number): void => {
    glass.visible = rain > 0 || snow > 0
    uniforms.time.value = timeSeconds
    uniforms.rain.value = rain
    uniforms.snow.value = snow
  }
}
