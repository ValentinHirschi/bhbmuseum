import * as THREE from 'three'

/** A closed, axis-aligned footprint in world coordinates. Y is up. */
export type Barrier = { minX: number; maxX: number; minZ: number; maxZ: number }

const { clamp, degToRad } = THREE.MathUtils
const padding = 0.42
const eps = 1e-7

export function expand(b: Barrier, amount: number): Barrier {
  return {
    minX: b.minX - amount, maxX: b.maxX + amount,
    minZ: b.minZ - amount, maxZ: b.maxZ + amount,
  }
}

// Signed distance in the square footprint used for walking clearance.
export function gap(p: THREE.Vector3, b: Barrier) {
  return Math.max(b.minX - p.x, p.x - b.maxX, b.minZ - p.z, p.z - b.maxZ)
}

// A nearest free point is either the click, an edge projection or an intersection.
export function floorPoint(p: THREE.Vector3, room: Barrier, blocks: Barrier[], height: number) {
  const xs = [clamp(p.x, room.minX, room.maxX)]
  const zs = [clamp(p.z, room.minZ, room.maxZ)]
  for (const b of blocks) {
    xs.push(b.minX, b.maxX)
    zs.push(b.minZ, b.maxZ)
  }
  let best: THREE.Vector3 | undefined
  for (const x of xs) for (const z of zs) {
    const q = new THREE.Vector3(x, height, z)
    if (gap(q, room) > 0 || blocks.some(b => gap(q, b) < 0)) continue
    if (!best || q.distanceToSquared(p) < best.distanceToSquared(p)) best = q
  }
  return best
}

// Segment vs open box. Grazing a padded edge or corner is allowed.
function crosses(a: THREE.Vector3, b: THREE.Vector3, box: Barrier) {
  let near = 0, far = 1
  for (const axis of ['x', 'z'] as const) {
    const lo = (axis === 'x' ? box.minX : box.minZ) + eps
    const hi = (axis === 'x' ? box.maxX : box.maxZ) - eps
    const d = b[axis] - a[axis]
    if (!d) {
      if (a[axis] <= lo || a[axis] >= hi) return false
      continue
    }
    const t0 = (lo - a[axis]) / d, t1 = (hi - a[axis]) / d
    near = Math.max(near, Math.min(t0, t1))
    far = Math.min(far, Math.max(t0, t1))
    if (near >= far) return false
  }
  return true
}

// Shortest path on the visibility graph of the garden and furniture corners.
function route(start: THREE.Vector3, end: THREE.Vector3, room: Barrier, blocks: Barrier[]) {
  const visible = (a: THREE.Vector3, b: THREE.Vector3) => !blocks.some(box => crosses(a, b, box))
  if (visible(start, end)) return [start, end]
  const nodes = [start, end]
  for (const b of blocks) {
    for (const x of [b.minX, b.maxX]) for (const z of [b.minZ, b.maxZ]) {
      const p = new THREE.Vector3(x, 0, z)
      if (gap(p, room) <= 0 && blocks.every(box => gap(p, box) >= 0)) nodes.push(p)
    }
  }
  const cost = nodes.map(() => Infinity)
  const previous = nodes.map(() => -1)
  const todo = new Set(nodes.keys())
  cost[0] = 0
  while (todo.size) {
    let i = -1
    for (const j of todo) if (cost[j] < (cost[i] ?? Infinity)) i = j
    if (i < 0) return
    if (i === 1) {
      const path = []
      for (; i !== -1; i = previous[i]) path.push(nodes[i])
      return path.reverse()
    }
    todo.delete(i)
    for (const j of todo) {
      const next = cost[i] + nodes[i].distanceTo(nodes[j])
      if (next < cost[j] && visible(nodes[i], nodes[j])) {
        cost[j] = next
        previous[j] = i
      }
    }
  }
}

export function makePath(from: THREE.Vector3, to: THREE.Vector3, bounds: Barrier, obstacles: Barrier[]) {
  const start = from.clone().setY(0), end = to.clone().setY(0)
  // Preserve exact scripted endpoints close to a wall or object. Try a smaller
  // clearance only if the usual one would close off a passage.
  let clearance = padding
  for (const b of obstacles) clearance = Math.min(clearance, gap(start, b), gap(end, b))
  if (clearance < 0 || gap(start, bounds) > 0 || gap(end, bounds) > 0) return
  for (const radius of new Set([clearance, Math.min(clearance, 0.15), Math.min(clearance, 0.05)])) {
    const points = route(start, end, expand(bounds, -radius), obstacles.map(b => expand(b, radius)))
    if (!points) continue
    const path = new THREE.CurvePath<THREE.Vector3>()
    let cursor = start
    for (let i = 1; i < points.length - 1; i++) {
      const p = points[i], before = points[i - 1], after = points[i + 1]
      const incoming = p.distanceTo(before), outgoing = p.distanceTo(after)
      // Each half of a quadratic is within trim/4 of its adjacent segment,
      // so rounding consumes at most half the available clearance.
      const trim = Math.min(2 * radius, 0.45 * incoming, 0.45 * outgoing)
      const a = p.clone().lerp(before, trim / incoming)
      const b = p.clone().lerp(after, trim / outgoing)
      path.add(new THREE.LineCurve3(cursor, a))
      if (trim) path.add(new THREE.QuadraticBezierCurve3(a, p, b))
      cursor = b
    }
    path.add(new THREE.LineCurve3(cursor, end))
    return path
  }
}

/**
 * Attach to an already positioned, Y-up camera. Its starting Y is eye height.
 * Drag to look, tap/click for client coordinates, scroll to walk. W/Z and S
 * walk forward/back, A/Q and D strafe, arrows walk/turn, Shift walks faster.
 *
 * Call update(dtSeconds) while moving() is true. go() glides to an exact
 * in-room pose (zero seconds snaps). walkTo() projects onto accessible floor.
 * setEnabled(false) suspends user navigation but allows scripted go() moves.
 * dispose() detaches all listeners and restores canvas touch behavior.
 */
export function createWalk(
  camera: THREE.PerspectiveCamera, canvas: HTMLCanvasElement,
  bounds: Barrier, obstacles: Barrier[],
  onTap: (x: number, y: number) => void, onManual: () => void,
  // A non-planar site can supply its own slide and tangent correction.
  surface?: (dx:number,dz:number)=>number,
) {
  const eye = camera.position.y
  const room = expand(bounds, -padding)
  const blocks = obstacles.map(b => expand(b, padding))
  const initial = new THREE.Euler().setFromQuaternion(camera.quaternion, 'YXZ')
  let yaw = initial.y, pitch = initial.x
  let enabled = true
  let flight: { manual: boolean; advance: (dt: number) => boolean } | undefined
  let pointer: { id: number; x: number; y: number; dragged: boolean } | undefined
  const keys = new Set<string>()
  let fast = false
  let turn = 0, pan = 0, tilt = 0
  const speed = new THREE.Vector2(), scroll = new THREE.Vector2()
  const direction = new THREE.Vector2(), step = new THREE.Vector2()
  const orient = () => camera.rotation.set(pitch, yaw, 0, 'YXZ')

  function release() {
    if (pointer && canvas.hasPointerCapture(pointer.id)) canvas.releasePointerCapture(pointer.id)
    pointer = undefined
  }

  function reset() {
    release()
    keys.clear()
    fast = false
    turn = pan = tilt = 0
    speed.set(0, 0)
    scroll.set(0, 0)
    if (flight?.manual) flight = undefined
  }

  function travel(position: THREE.Vector3, target?: THREE.Vector3, seconds?: number) {
    const from = camera.position.clone(), to = position.clone()
    const path = makePath(from, to, bounds, obstacles)
    if (!path) return
    reset()
    const length = path.getLength()
    const startYaw = yaw, startPitch = pitch
    const look = target?.clone().sub(to)
    const horizontal = look ? Math.hypot(look.x, look.z) : 0
    const delta = look && horizontal > eps ? Math.atan2(-look.x, -look.z) - yaw : 0
    const arc = Math.atan2(Math.sin(delta), Math.cos(delta))
    const endPitch = look && look.lengthSq() > eps * eps ? Math.atan2(look.y, horizontal) : pitch
    const stationary = from.distanceTo(to) + Math.abs(arc) + Math.abs(endPitch - pitch) < eps
    const duration = stationary ? 0 : seconds ?? clamp(0.42 + length / 2.8 + Math.abs(arc) * 0.22, 0.55, 6)
    let elapsed = 0
    const advance = (dt: number) => {
      elapsed += dt
      const t = duration <= 0 ? 1 : Math.min(1, elapsed / duration)
      const u = t * t * (3 - 2 * t)
      if (t === 1) camera.position.copy(to)
      else {
        if (length > eps) path.getPoint(u, camera.position)
        camera.position.y = THREE.MathUtils.lerp(from.y, to.y, u)
      }
      yaw = startYaw + arc * u
      pitch = THREE.MathUtils.lerp(startPitch, endPitch, u)
      orient()
      return t === 1
    }
    flight = advance(0) ? undefined : { manual: !target, advance }
  }

  function go(position: THREE.Vector3, target: THREE.Vector3, seconds?: number) {
    travel(position, target, seconds)
  }

  function walkTo(point: THREE.Vector3) {
    if (!enabled) return
    const destination = floorPoint(point, room, blocks, eye)
    if (!destination) return
    onManual()
    travel(destination)
  }

  // Split motion into short steps and resolve each axis independently to slide
  // along furniture instead of stopping dead on a diagonal approach.
  function slide(dx: number, dz: number) {
    if (surface) {
      yaw += surface(dx,dz)
      orient()
      return
    }
    const p = camera.position
    const n = Math.ceil(Math.max(Math.abs(dx), Math.abs(dz)) / 0.06)
    for (let i = 0; i < n; i++) {
      // A rounded turn or close-up can end inside the normal padding.
      // Preserve the existing gap until the visitor walks back out of it.
      let x = clamp(p.x + dx / n, Math.min(p.x, room.minX), Math.max(p.x, room.maxX))
      for (const b of blocks) {
        const g = Math.min(0, gap(p, b))
        if (b.minZ - p.z >= g || p.z - b.maxZ >= g) continue
        if (b.minX - p.x >= g) x = Math.min(x, b.minX - g)
        if (p.x - b.maxX >= g) x = Math.max(x, b.maxX + g)
      }
      p.x = x
      let z = clamp(p.z + dz / n, Math.min(p.z, room.minZ), Math.max(p.z, room.maxZ))
      for (const b of blocks) {
        const g = Math.min(0, gap(p, b))
        if (b.minX - p.x >= g || p.x - b.maxX >= g) continue
        if (b.minZ - p.z >= g) z = Math.min(z, b.minZ - g)
        if (p.z - b.maxZ >= g) z = Math.max(z, b.maxZ + g)
      }
      p.set(x, eye, z)
    }
  }

  function moving() {
    return !!flight || keys.size > 0 || !!(pan || tilt || turn || speed.lengthSq() || scroll.lengthSq())
  }

  function update(dt: number) {
    if (!(dt > 0) || !moving()) return
    if (flight) {
      if (flight.advance(dt)) flight = undefined
      return
    }
    dt = Math.min(dt, 0.1)
    const smooth = 1 - Math.exp(-13 * dt)
    const drag = 1 - Math.exp(-32 * dt)
    const held = (key: string) => Number(keys.has(key))
    const spin = (held('arrowleft') - held('arrowright')) * 1.5
    yaw += spin * dt + (turn - spin) * smooth / 13 + pan * drag
    turn += (spin - turn) * smooth
    pitch = clamp(pitch + tilt * drag, -1.48, 1.48)
    pan *= 1 - drag
    tilt *= 1 - drag
    if (Math.abs(pan) < 1e-5) pan = 0
    if (Math.abs(tilt) < 1e-5) tilt = 0
    if (Math.abs(turn) < 1e-4) turn = 0
    orient()

    direction.set(
      held('d') - Math.max(held('a'), held('q')),
      Math.max(held('w'), held('z'), held('arrowup')) - Math.max(held('s'), held('arrowdown')),
    ).normalize().multiplyScalar(fast ? 3.8 : 1.85)
    // Integrate the exponential approach exactly, including the release tail.
    step.copy(speed).sub(direction).multiplyScalar(smooth / 13).addScaledVector(direction, dt)
    speed.lerp(direction, smooth)
    step.addScaledVector(scroll, smooth)
    scroll.multiplyScalar(1 - smooth)
    if (speed.lengthSq() < 1e-7) speed.set(0, 0)
    if (scroll.lengthSq() < 1e-8) scroll.set(0, 0)
    const sin = Math.sin(yaw), cos = Math.cos(yaw)
    slide(step.x * cos - step.y * sin, -step.x * sin - step.y * cos)
  }

  function manual() {
    flight = undefined
    onManual()
  }

  function down(e: PointerEvent) {
    if (!enabled || e.button !== 0 || !e.isPrimary || pointer) return
    pointer = { id: e.pointerId, x: e.clientX, y: e.clientY, dragged: false }
    canvas.setPointerCapture(e.pointerId)
  }

  function drag(e: PointerEvent) {
    if (!pointer || pointer.id !== e.pointerId) return
    const dx = e.clientX - pointer.x, dy = e.clientY - pointer.y
    if (!pointer.dragged) {
      if (Math.hypot(dx, dy) < (e.pointerType === 'touch' ? 8 : 4)) return
      pointer.dragged = true
      manual()
    }
    const span = Math.min(canvas.clientWidth || canvas.clientHeight, canvas.clientHeight)
    const scale = degToRad(camera.getEffectiveFOV()) / Math.max(1, span)
    pan += dx * scale
    tilt += dy * scale
    pointer.x = e.clientX
    pointer.y = e.clientY
  }

  function up(e: PointerEvent) {
    if (!pointer || pointer.id !== e.pointerId) return
    drag(e)
    const tap = !pointer.dragged
    release()
    if (tap) onTap(e.clientX, e.clientY)
  }

  function cancel(e: PointerEvent) {
    if (pointer?.id === e.pointerId) release()
  }

  function wheel(e: WheelEvent) {
    if (!enabled || e.ctrlKey || e.metaKey || !(e.deltaX || e.deltaY)) return
    e.preventDefault()
    if (!scroll.lengthSq() || flight) manual()
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? canvas.clientHeight : 1
    scroll.x += e.deltaX * unit * 0.0035
    scroll.y -= e.deltaY * unit * 0.0035
    scroll.clampLength(0, 0.48)
  }

  const controls = new Set(['w', 'a', 's', 'd', 'z', 'q', 'arrowleft', 'arrowright', 'arrowup', 'arrowdown'])
  function keydown(e: KeyboardEvent) {
    if (!enabled || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return
    if (e.target instanceof Element && e.target.closest('input, textarea, select, button, [contenteditable], [role="button"]')) return
    fast = e.shiftKey
    const key = e.key.toLowerCase()
    if (!controls.has(key)) return
    e.preventDefault()
    if (e.repeat || keys.has(key)) return
    if (!keys.size || flight) manual()
    keys.add(key)
  }

  function keyup(e: KeyboardEvent) {
    keys.delete(e.key.toLowerCase())
    fast = e.shiftKey
  }

  const previousTouch = canvas.style.touchAction
  canvas.style.touchAction = 'none'
  const listeners = new AbortController()
  const options = { signal: listeners.signal }
  canvas.addEventListener('pointerdown', down, options)
  canvas.addEventListener('pointermove', drag, options)
  canvas.addEventListener('pointerup', up, options)
  canvas.addEventListener('lostpointercapture', cancel, options)
  canvas.addEventListener('pointercancel', cancel, options)
  canvas.addEventListener('wheel', wheel, { ...options, passive: false })
  window.addEventListener('keydown', keydown, options)
  window.addEventListener('keyup', keyup, options)
  window.addEventListener('blur', reset, options)

  function setEnabled(value: boolean) {
    enabled = value
    if (!enabled) reset()
  }

  function dispose() {
    setEnabled(false)
    flight = undefined
    listeners.abort()
    canvas.style.touchAction = previousTouch
  }

  function sync() {
    const pose = new THREE.Euler().setFromQuaternion(camera.quaternion,'YXZ')
    yaw = pose.y
    pitch = pose.x
  }
  /** Take what was dragged or scrolled while something else moved the camera. */
  function pull() {
    const drag = { pan, tilt }
    pan = tilt = 0
    scroll.set(0, 0)
    return drag
  }
  return { update, go, walkTo, setEnabled, dispose, moving, sync, reset, pull }
}
