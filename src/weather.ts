import type { Plan } from './room'
import * as T from 'three'
import { createSky } from './sky'
import { createWeatherGlass } from './weatherGlass'
import { createPrecipitation } from './precipitation'
import { type Lights } from './architecture'

export const kinds = ['clear', 'clouds', 'storm', 'snow'] as const
export type Kind = typeof kinds[number]
/** Cover is the visitor's choice for clear and cloudy skies. Storms and snow are always overcast. */
export type Weather = { kind: Kind; cover: number }
type Conditions = { cover: number; rain: number; snow: number; storm: number }

const { lerp, smoothstep } = T.MathUtils

function conditions({ kind, cover }: Weather): Conditions {
  const storm = kind === 'storm' ? 1 : 0, snow = kind === 'snow' ? 1 : 0
  return { cover: storm || snow || cover, rain: storm, snow, storm }
}

// Two return strokes. They stay under three flashes a second for visitors
// who are sensitive to flicker, and reduced motion removes them altogether.
function stroke(age: number) {
  if (age < 0 || age > 1.3) return 0
  const first = Math.exp(-age * 11)
  const second = age > .24 ? .72 * Math.exp(-(age - .24) * 5.5) : 0
  return Math.max(first, second)
}

const overcast = new T.Color(.68, .73, .79)
const slate = new T.Color(.16, .195, .25)
const powder = new T.Color(.79, .84, .91)
const lightning = new T.Color(.68, .82, 1)
const lamplight = new T.Color(1, .85, .69)
const panel = new T.Color(0xf9fbff)

export function createWeather(scene: T.Scene, renderer: T.WebGLRenderer, { sun, hemi, daylight }: Lights,
  still: () => boolean, plan:Plan) {
  const sky = createSky(scene,plan.toSun)
  const glass = createWeatherGlass(scene,plan)
  const precipitation = createPrecipitation(scene,plan)
  const clear = { sun: sun.intensity, hemi: hemi.intensity, exposure: renderer.toneMappingExposure,
    radius: sun.shadow.radius, tint: hemi.color.clone(), ground: hemi.groundColor.clone() }

  // The unlit and self-lit materials follow the daylight by hand.
  const diffusers = new Set<T.MeshBasicMaterial>(), artworks = new Set<T.MeshBasicMaterial>()
  const reflective = new Map<T.MeshStandardMaterial, number>(), foliage = new Set<T.MeshLambertMaterial>()
  function survey() {
    scene.traverse(mesh => {
      if (!(mesh instanceof T.Mesh)) return
      const { material } = mesh
      if (material.name === 'Skylight diffuser') diffusers.add(material)
      else if (mesh.name === 'Artwork' || mesh.name === 'Passe-partout' && material instanceof T.MeshBasicMaterial) artworks.add(material)
      else if (material instanceof T.MeshLambertMaterial) foliage.add(material)
      else if (material instanceof T.MeshStandardMaterial && material.envMap && !reflective.has(material))
        reflective.set(material, material.envMapIntensity)
    })
  }

  const now = conditions({ kind: 'clear', cover: 0 })
  let goal = { ...now }
  let time = 0, storming = 0, next = 3.5, struck = Infinity, power = 0
  const day = new T.Color(), lamp = new T.Color()

  function apply() {
    const { cover, rain, snow, storm } = now
    const flash = power * stroke(time - struck)
    day.setRGB(1, 1, 1).lerp(overcast, smoothstep(cover, .3, 1))
      .lerp(slate, storm).lerp(powder, snow)
    const level = day.r * .3 + day.g * .55 + day.b * .15
    // Broken cloud drifts across the sun. The change is slow enough to feel
    // like weather and leaves a completely clear sky constant.
    const broken = smoothstep(cover, .08, .4) * (1 - smoothstep(cover, .6, .9))
    const passing = .5 + .32 * Math.sin(time * .19) + .18 * Math.sin(time * .083 + 1.7)
    sun.intensity = clear.sun * (1 - smoothstep(cover, .1, .88)) * (1 - .72 * broken * passing)
    sun.shadow.radius = clear.radius * (1 + 1.4 * cover)

    daylight.value.copy(day)
    daylight.value.r += flash * lightning.r
    daylight.value.g += flash * lightning.g
    daylight.value.b += flash * lightning.b

    // The gallery lamps stay on and take over the colour as the sky darkens.
    hemi.intensity = clear.hemi * (.27 + .73 * level + .75 * flash)
    lamp.setRGB(1, 1, 1).lerp(lamplight, storm * .3 * (1 - flash))
    hemi.color.copy(clear.tint).multiply(lamp)
    // Without the sun, light falls mainly from above. The darker ground
    // keeps the sculpture and chairs modelled under a flat grey sky.
    hemi.groundColor.copy(clear.ground).multiply(lamp).multiplyScalar(1 - .42 * smoothstep(cover, .3, 1))
    // Eyes adapt to a dim room, though not enough to hide the storm.
    renderer.toneMappingExposure = clear.exposure * lerp(1, 1.36, storm)

    for (const m of diffusers) m.color.copy(panel).multiply(daylight.value)
    for (const m of artworks) m.color.setScalar(lerp(1, .82, storm) + .1 * flash * storm)
    for (const m of foliage) m.emissiveIntensity = level
    for (const [m, base] of reflective) m.envMapIntensity = base * (.2 + .8 * level + flash * .5)

    sky(time, cover, storm, snow, flash)
    glass(time, rain, snow)
    precipitation(time, rain, snow, level + flash * 1.6)
  }

  /** Returns true if the picture has changed. */
  function update(dt: number) {
    const frozen = still()
    if (!frozen) time += dt
    let easing = false
    const k = frozen ? 1 : 1 - Math.exp(-dt / .85)
    for (const key of ['cover', 'rain', 'snow', 'storm'] as const) {
      const gap = goal[key] - now[key]
      if (!gap) continue
      easing = true
      now[key] = Math.abs(gap) < .003 ? goal[key] : now[key] + gap * k
    }
    if (goal.storm && now.storm > .75) {
      storming += dt
      if (storming > next) {
        const distance = Math.random()
        storming = 0
        next = 7 + Math.random() * 13
        if (!frozen) {
          struck = time
          power = lerp(1.15, .3, distance)
        }
      }
    } else {
      storming = 0
      next = 3.5
    }
    if (!easing && (frozen || now.cover === 0)) return false
    apply()
    return true
  }

  function set(weather: Weather, immediately = false) {
    goal = conditions(weather)
    if (immediately) {
      Object.assign(now, goal)
      apply()
    }
  }

  apply()
  return { set, update, survey }
}
