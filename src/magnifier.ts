type Point = { x: number; y: number }
type Tap = Point & { time: number }

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
const clamp = (n: number, limit: number) => Math.max(-limit, Math.min(limit, n))

export function createMagnifier(
  host: HTMLElement,
  image: HTMLImageElement,
  onScale: (scale: number) => void,
) {
  const events = new AbortController()
  const { signal } = events
  const pointers = new Map<number, Point>()
  let press: Tap | undefined
  let lastTap: Tap | undefined
  let width = 0, height = 0, fitWidth = 0, fitHeight = 0
  let scale = 1, x = 0, y = 0

  // Restore only the inline properties owned by the magnifier.
  const previousHost = {
    position: host.style.position,
    touchAction: host.style.touchAction,
    userSelect: host.style.userSelect,
    cursor: host.style.cursor,
  }
  const previousImage = {
    position: image.style.position, left: image.style.left, top: image.style.top,
    width: image.style.width, height: image.style.height, maxWidth: image.style.maxWidth,
    maxHeight: image.style.maxHeight, transform: image.style.transform,
  }
  if (getComputedStyle(host).position === 'static') host.style.position = 'relative'
  host.style.touchAction = 'none'
  host.style.userSelect = 'none'
  Object.assign(image.style, {
    position: 'absolute', left: '50%', top: '50%', maxWidth: 'none', maxHeight: 'none',
  })

  function render() {
    const w = fitWidth * scale, h = fitHeight * scale
    x = clamp(x, Math.max(0, (w - width) / 2))
    y = clamp(y, Math.max(0, (h - height) / 2))
    // Size the actual image at the current zoom so fine details stay sharp.
    image.style.width = `${w}px`
    image.style.height = `${h}px`
    image.style.transform = `translate(-50%, -50%) translate(${x}px, ${y}px)`
    host.style.cursor = scale === 1 ? 'zoom-in' : pointers.size ? 'grabbing' : 'grab'
  }

  function resize() {
    width = host.clientWidth
    height = host.clientHeight
    const { naturalWidth: w, naturalHeight: h } = image
    const fit = w && h ? Math.min(width / w, height / h) : 0
    // Keep the same point of the painting at the center across resizes.
    x = fitWidth ? x * (w * fit / fitWidth) : 0
    y = fitHeight ? y * (h * fit / fitHeight) : 0
    fitWidth = w * fit
    fitHeight = h * fit
    render()
  }

  function clearGesture() {
    for (const id of pointers.keys()) {
      if (host.hasPointerCapture(id)) host.releasePointerCapture(id)
    }
    pointers.clear()
    press = lastTap = undefined
  }

  function reset() {
    clearGesture()
    scale = 1
    x = y = 0
    resize()
    onScale(scale)
  }

  function local(event: MouseEvent): Point {
    const rect = host.getBoundingClientRect()
    return {
      x: event.clientX - rect.left - host.clientLeft - width / 2,
      y: event.clientY - rect.top - host.clientTop - height / 2,
    }
  }

  // Coordinates are relative to the host center. A pinch also moves its anchor.
  function zoomAt(factor: number, from: Point, to = from) {
    if (!Number.isFinite(factor) || factor <= 0) return
    const next = Math.max(1, Math.min(6, scale * factor))
    const ratio = next / scale
    x = to.x + (x - from.x) * ratio
    y = to.y + (y - from.y) * ratio
    scale = next
    render()
    if (ratio !== 1) onScale(scale)
  }

  host.addEventListener('wheel', event => {
    event.preventDefault()
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? height : 1
    const delta = clamp(event.deltaY * unit, 240)
    zoomAt(Math.exp(-delta * (event.ctrlKey ? 0.01 : 0.002)), local(event))
  }, { signal, passive: false })

  host.addEventListener('pointerdown', event => {
    if (event.button !== 0 || pointers.size >= 2) return
    host.setPointerCapture(event.pointerId)
    const point = local(event)
    pointers.set(event.pointerId, point)
    press = pointers.size === 1 ? { ...point, time: event.timeStamp } : undefined
    if (!press) lastTap = undefined
    render()
  }, { signal })

  host.addEventListener('pointermove', event => {
    const before = pointers.get(event.pointerId)
    if (!before) return
    const after = local(event)
    if (press && distance(press, after) < 5) return
    press = lastTap = undefined
    pointers.set(event.pointerId, after)
    if (pointers.size === 1) {
      zoomAt(1, before, after)
      return
    }
    const [a, b] = pointers.values()
    const other = a === after ? b : a
    const midpoint = (p: Point) => ({ x: (p.x + other.x) / 2, y: (p.y + other.y) / 2 })
    const span = (p: Point) => Math.max(8, distance(p, other))
    zoomAt(span(after) / span(before), midpoint(before), midpoint(after))
  }, { signal })

  function endPointer(event: PointerEvent) {
    if (!pointers.delete(event.pointerId)) return
    const start = press
    press = undefined
    render()
    if (!start || event.type !== 'pointerup') return
    const point = local(event)
    if (distance(start, point) >= 5 || event.timeStamp - start.time > 500) return
    if (event.pointerType === 'touch' &&
        (!lastTap || event.timeStamp - lastTap.time > 320 || distance(lastTap, point) > 32)) {
      lastTap = { ...point, time: event.timeStamp }
      return
    }
    lastTap = undefined
    zoomAt(scale === 1 ? 2.5 : 1 / scale, point)
  }

  host.addEventListener('pointerup', endPointer, { signal })
  host.addEventListener('pointercancel', endPointer, { signal })
  host.addEventListener('lostpointercapture', endPointer, { signal })
  host.addEventListener('dragstart', event => event.preventDefault(), { signal })
  host.addEventListener('load', event => {
    if (event.target === image) reset()
  }, { signal, capture: true })
  const observer = new ResizeObserver(resize)
  observer.observe(host)
  reset()

  return {
    reset,
    zoomBy: (factor: number) => zoomAt(factor, { x: 0, y: 0 }),
    dispose() {
      events.abort()
      observer.disconnect()
      clearGesture()
      Object.assign(host.style, previousHost)
      Object.assign(image.style, previousImage)
    },
  }
}
