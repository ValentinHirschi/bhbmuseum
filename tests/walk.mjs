// node --experimental-strip-types --test tests/walk.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { PerspectiveCamera, Vector3 } from 'three'
import { createWalk } from '../src/walk.ts'

const room = { minX: -10, maxX: 10, minZ: -7, maxZ: 7 }
const garden = { minX: -3, maxX: 3, minZ: -2, maxZ: 2 }
const bench = { minX: -1, maxX: 2, minZ: 2.8, maxZ: 3.6 }
const eye = 1.65
const point = (x, z) => new Vector3(x, eye, z)
const send = (target, type, props) =>
  target.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), props))

function setup(t) {
  globalThis.Element = class extends EventTarget { closest() { return this.focused } }
  globalThis.window = new Element()
  const canvas = Object.assign(new EventTarget(), {
    style: {}, clientHeight: 600,
    setPointerCapture() {}, hasPointerCapture() { return true }, releasePointerCapture() {},
  })
  const camera = new PerspectiveCamera()
  camera.position.copy(point(-8, 0))
  camera.lookAt(point(8, 0))
  const events = []
  const walk = createWalk(camera, canvas, room, [garden, bench],
    (x, y) => events.push([x, y]), () => events.push('manual'))
  t.after(() => {
    walk.dispose()
    delete globalThis.Element
    delete globalThis.window
  })
  function settle(check = () => {}) {
    for (let i = 0; i < 1000 && walk.moving(); i++) {
      walk.update(1 / 120)
      check(camera.position)
    }
    assert.equal(walk.moving(), false)
  }
  return { walk, camera, events, canvas, settle }
}

function clear(p) {
  assert.ok(Math.abs(p.x) < 10 && Math.abs(p.z) < 7)
  for (const b of [garden, bench]) {
    assert.ok(p.x < b.minX || p.x > b.maxX || p.z < b.minZ || p.z > b.maxZ)
  }
}

test('go avoids both footprints, ends exactly at the supplied pose and goes idle', t => {
  const { walk, camera, events, settle } = setup(t)
  for (const to of [point(8, 0), point(0, 6), point(0, -6), new Vector3(-8, 1.45, 1)]) {
    const target = new Vector3(2, 2, 3)
    walk.go(to, target)
    settle(clear)
    assert.deepEqual(camera.position, to)
    assert.ok(camera.getWorldDirection(new Vector3()).distanceTo(target.sub(to).normalize()) < 1e-9)
  }
  assert.deepEqual(events, [])
})

test('in-place turn takes the short arc across the yaw seam', t => {
  const { camera, walk } = setup(t)
  walk.go(camera.position, point(-8.1, 1), 0)
  walk.go(camera.position, point(-7.9, 1), 2)
  walk.update(1)
  assert.ok(camera.getWorldDirection(new Vector3()).z > 0.9999)
  walk.update(1)
  assert.equal(walk.moving(), false)
})

test('taking over mid-turn cannot walk through the garden', t => {
  const { walk, camera, events, settle } = setup(t)
  walk.go(point(8, 0), point(9, 0), 1)
  walk.update(0.37)
  for (const key of ['z', 'd']) send(window, 'keydown', { key })
  for (let i = 0; i < 60; i++) {
    walk.update(1 / 60)
    clear(camera.position)
  }
  for (const key of ['z', 'd']) send(window, 'keyup', { key })
  settle(clear)
  assert.ok(camera.position.x < 0)
  assert.equal(camera.position.y, eye)
  assert.deepEqual(events, ['manual'])
})

test('floor clicks project away from walls and furniture and retain eye height', t => {
  const { walk, camera, events, settle } = setup(t)
  for (const floor of [new Vector3(0, 0, 0), new Vector3(45, 0, 2)]) {
    walk.walkTo(floor)
    settle(p => { clear(p); assert.ok(Math.abs(p.y - eye) < 1e-9) })
  }
  assert.ok(camera.position.x > 9 && camera.position.x < 9.8)
  assert.deepEqual(events, ['manual', 'manual'])
})

test('tap, touch drag, wheel, focused controls and disabling', t => {
  const { canvas, walk, camera, events, settle } = setup(t)
  const touch = (type, clientX) => send(canvas, type, {
    button: 0, pointerId: 7, isPrimary: true, pointerType: 'touch', clientX, clientY: 14,
  })
  touch('pointerdown', 5)
  touch('pointerup', 7)
  assert.deepEqual(events, [[7, 14]])
  touch('pointerdown', 7)
  touch('pointermove', 150)
  touch('pointerup', 150)
  settle()
  assert.ok(camera.getWorldDirection(new Vector3()).z < 0)
  const wheel = () => send(canvas, 'wheel', { deltaMode: 0, deltaX: 0, deltaY: -100 })
  assert.equal(wheel(), false)
  settle()
  assert.ok(camera.position.x > -8)
  window.focused = true
  assert.equal(send(window, 'keydown', { key: 'ArrowUp' }), true)
  window.focused = false
  walk.setEnabled(false)
  assert.equal(send(window, 'keydown', { key: 'ArrowUp' }), true)
  assert.equal(wheel(), true)
  touch('pointerdown', 1)
  touch('pointerup', 1)
  walk.walkTo(point(-6, 1))
  assert.equal(walk.moving(), false)
  assert.deepEqual(events, [[7, 14], 'manual', 'manual'])
})
