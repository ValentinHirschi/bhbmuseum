import * as THREE from 'three'

const vertexShader = /* glsl */ `
  varying vec3 skyRay;
  void main() {
    // Omit the camera translation, including when rendering a reflection probe.
    skyRay = position;
    vec4 clip = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.);
    gl_Position = clip.xyww;
  }
`

const fragmentShader = (toSun:number[]) => /* glsl */ `
  varying vec3 skyRay;
  uniform sampler2D clouds;
  uniform float time, cover, storm, snow, flash;

  vec3 daylight(vec3 ray, float elevation) {
    // Match the angle of the gallery's directional light.
    float sun = max(dot(ray, normalize(vec3(${toSun.map(n => n.toFixed(2)).join()}))), 0.);
    float halo = pow(sun, 12.);
    vec3 blue = mix(vec3(.88, .94, 1.), vec3(.48, .735, 1.), elevation);
    return blue + vec3(.18, .104, .02) * halo + vec3(.15, .10, .04) * pow(sun, 120.);
  }

  vec3 weather(vec3 ray, float elevation, vec3 sky) {
    // Intersect a gently curved cloud deck so the projection stays finite
    // at the horizon and has no seams between the faces of the sky cube.
    vec2 p = ray.xz * inversesqrt(.14 + .86 * elevation * elevation);
    vec2 wind = vec2(-.00175, .00061) * time;
    vec2 lowUV = .48 * p + vec2(.24, .39) + wind;
    vec2 highUV = mat2(.68, .17, -.17, .68) * p + vec2(.61,.16) + .63 * wind;
    vec3 highCloud = texture2D(clouds, highUV).rgb;
    vec3 veil = texture2D(clouds, p * vec2(.23, .44) + .27 * wind + .32).rgb;
    vec3 lowCloud = texture2D(clouds, lowUV + .012 * (veil.rb - .45)).rgb;

    // R is opacity, G is premultiplied scattered sunlight, B is light
    // transmitted through a second, much thicker volume of the same cloud.
    float broken = smoothstep(.04, .63, cover);
    float closed = smoothstep(.52, 1., cover);
    sky *= 1. - vec3(.37, .24, .068) * broken;
    float wisps = (.05 + .30 * veil.b) * smoothstep(0., .55, cover);
    sky = mix(sky, vec3(.96, .98, 1.), wisps);
    float high = .84 * smoothstep(.22, .86, cover);
    sky += high * (highCloud.r * (vec3(.65,.72,.81) - sky) + .44 * highCloud.g);
    vec3 scatter = vec3(.52,.59,.69) * lowCloud.r + vec3(.62,.55,.44) * lowCloud.g;
    sky += broken * (scatter - lowCloud.r * sky);

    float light = .62 * lowCloud.b + .25 * highCloud.b + .13 * veil.b;
    vec3 bank = mix(vec3(.39,.46,.55), vec3(1.09,1.12,1.14), light);
    vec3 silver = mix(vec3(.66,.715,.77), vec3(1.,1.,1.), light);
    vec3 slate = mix(vec3(.019,.028,.045), vec3(.24,.29,.36), light * light + .28 * light);
    slate += flash * vec3(.66,.78,1.) * (.33 + 1.4 * light);
    bank = mix(mix(bank, slate, storm), silver, snow);
    return mix(sky, bank, closed);
  }

  void main() {
    vec3 ray = normalize(skyRay);
    float elevation = max(ray.y, 0.);
    vec3 sky = daylight(ray, elevation);
    if (cover > 0.) sky = weather(ray, elevation, sky);
    vec3 haze = mix(vec3(.88,.94,1.), vec3(.15,.19,.25), storm);
    gl_FragColor = vec4(mix(haze, sky, smoothstep(0., .54, elevation)), 1.);
    #include <colorspace_fragment>
  }
`

let cloudTexture: THREE.Texture | undefined
export function createSky(scene: THREE.Scene, toSun:number[]) {
  // Original procedural bake. Keep the three data channels in linear space.
  const clouds = cloudTexture ??= new THREE.TextureLoader().load('/sky/clouds.webp')
  clouds.wrapS = clouds.wrapT = THREE.RepeatWrapping
  clouds.flipY = false
  const uniforms = {
    clouds: { value: clouds },
    time: { value: 0 },
    cover: { value: 0 },
    storm: { value: 0 },
    snow: { value: 0 },
    flash: { value: 0 },
  }
  const material = new THREE.ShaderMaterial({
    uniforms, vertexShader, fragmentShader:fragmentShader(toSun),
    side: THREE.BackSide,
    toneMapped: false,
    depthWrite: false,
  })
  const sky = new THREE.Mesh(new THREE.BoxGeometry(), material)
  sky.name = 'Sky'
  sky.frustumCulled = false
  sky.raycast = () => {}
  // Render last among opaque objects so the gallery occludes the sky shader.
  sky.renderOrder = 1000
  scene.add(sky)

  return (timeSeconds: number, cloudiness: number, storm: number, snow: number, flash: number): void => {
    uniforms.time.value = timeSeconds
    uniforms.cover.value = Math.max(cloudiness, storm, snow)
    uniforms.storm.value = storm
    uniforms.snow.value = snow
    uniforms.flash.value = flash
  }
}
