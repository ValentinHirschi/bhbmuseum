// A visitor's path through the rooms in Chrome. Serve the app, then run
// node tests/visit.mjs [http://127.0.0.1:4173]
import assert from 'node:assert/strict'
import { chromium } from 'playwright'

const base = process.argv[2] ?? 'http://127.0.0.1:4173'
const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-gpu'] })
const problems = []
// Le violoncelle vu de l'entrée, puis ses cordes de près, dans une fenêtre de 1280 × 800.
const CELLO = [691, 505], STRINGS = [640, 400]

async function visit(name, options, steps) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, ...options })
  const page = await context.newPage()
  page.setDefaultTimeout(8000)
  page.on('pageerror', e => problems.push(`${name}: ${e.message}`))
  page.on('console', m => { if (m.type() === 'error') problems.push(`${name}: ${m.text()}`) })
  page.on('response', r => { if (r.status() >= 400) problems.push(`${name}: ${r.status()} ${r.url()}`) })
  const requests = []
  page.on('request', r => requests.push(r.url()))
  const ready = () => page.waitForSelector('body[data-ready=true]', { state: 'attached', timeout: 20000 })
  const text = id => page.locator(id).first().textContent()
  const pressed = kind => page.getAttribute(`[data-weather=${kind}]`, 'aria-pressed')
  try {
    await page.goto(base)
    await ready()
    await steps({ page, ready, text, pressed, requests })
    console.log('ok', name)
  } catch (e) {
    problems.push(`${name}: ${e.message}`)
  }
  await context.close()
}

await Promise.all([
  visit('weather and rooms', {}, async ({ page, ready, text, pressed }) => {
    await page.click('#weather')
    assert.equal(await pressed('clear'), 'true')
    await page.click('[data-weather=clouds]')
    assert.match(await text('#cover-value'), /55/)
    await page.locator('#cover').fill('0')
    assert.equal(await pressed('clear'), 'true')
    await page.locator('#cover').fill('80')
    assert.equal(await pressed('clouds'), 'true')
    await page.click('[data-weather=storm]')
    assert.equal(await page.isDisabled('#cover'), true)
    await page.click('[data-weather=clouds]')
    assert.match(await text('#cover-value'), /80/)
    await page.click('[data-weather=snow]')
    await page.keyboard.press('Escape')
    assert.equal(await page.isVisible('#weather-panel'), false)

    // The choice follows the visitor to the other room and back.
    for (const [link, room] of [['#sculpture-link', 'Salle 02'], ['#music-link', 'Salle 03'], ['#jewel-link', 'Salle 04'], ['#garden-link', 'Salle 01']]) {
      await page.click('#rooms')
      await page.click(link)
      await page.waitForURL(new RegExp('room=' + link.slice(1, -5)))
      await ready()
      assert.equal(await text('#entrance .eyebrow span'), room)
      assert.equal(await pressed('snow'), 'true')
    }
    await page.click('#lang')
    assert.equal(await text('#weather-heading'), 'Weather')
  }),

  visit('silent weather', { reducedMotion: 'reduce' }, async ({ page, ready, pressed, requests }) => {
    await page.evaluate(() => sessionStorage.setItem('bhb-sound', 'on'))
    for (const room of ['garden', 'sculpture', 'jewel', 'music']) {
      await page.goto(base + '?room=' + room)
      await ready()
      assert.equal(await page.isVisible('#sound'), room === 'music')
      await page.click('#weather')
      for (const kind of room === 'music' ? ['snow', 'clear'] : ['storm', 'snow', 'clear']) {
        await page.click(`[data-weather=${kind}]`)
        assert.equal(await pressed(kind), 'true')
      }
      assert.equal(await page.evaluate(() => sessionStorage.getItem('bhb-sound')), 'on')
      if (room !== 'music') assert.equal(requests.some(url => url.endsWith('.mp3')), false)
    }
    assert.equal(requests.some(url => url.includes('/weather/')), false)
  }),

  visit('cello volume', {}, async ({ page, ready, text, requests }) => {
    await page.goto(base + '?room=music')
    await ready()
    const sounds = () => requests.filter(url => /\.mp3/.test(url))
    assert.equal(sounds().length, 0, 'sound must not load before it is wanted')
    await page.click('#sound')
    assert.ok(sounds().some(url => url.includes('/cello/')))
    assert.match(await text('#volume-value'), /60/)
    // Arrow keys on the slider change the volume and leave the tour alone.
    await page.focus('#volume')
    await page.keyboard.press('ArrowRight')
    assert.match(await text('#volume-value'), /61/)
    await page.locator('#volume').fill('0')
    assert.equal(await page.getAttribute('#mute', 'aria-label'), 'Activer le son')
    await page.click('#mute')
    assert.match(await text('#volume-value'), /61/)
    await page.click('#mute')
    assert.match(await text('#volume-value'), /^0/)
    await page.mouse.click(300, 400)
    assert.equal(await page.isVisible('#sound-panel'), false)
    await page.reload()
    await ready()
    assert.equal(await page.getAttribute('#mute', 'aria-label'), 'Activer le son')
  }),

  visit('no storm in the music room', {}, async ({ page, ready, pressed }) => {
    await page.click('#weather')
    await page.click('[data-weather=storm]')
    await page.goto(base + '?room=music')
    await ready()
    await page.click('#weather')
    assert.equal(await page.isVisible('[data-weather=storm]'), false)
    assert.equal(await page.locator('[data-weather]:visible').count(), 3)
    assert.equal(await pressed('clear'), 'true')
    // Régler le son ne doit pas effacer l'orage choisi pour les autres salles.
    await page.click('#sound')
    await page.goto(base + '?room=garden')
    await ready()
    assert.equal(await pressed('storm'), 'true')
    await page.goto(base + '?room=music')
    await ready()
    await page.click('#weather')
    await page.click('[data-weather=snow]')
    await page.goto(base + '?room=sculpture')
    await ready()
    assert.equal(await pressed('snow'), 'true')
  }),

  visit('cello', { reducedMotion: 'reduce' }, async ({ page, ready, text, requests }) => {
    // Chaque note crée un seul panoramique : on les compte.
    await page.addInitScript(() => {
      window.notes = 0
      window.StereoPannerNode = class extends StereoPannerNode {
        constructor(...args) { super(...args); window.notes++ }
      }
    })
    const notes = () => page.evaluate(() => window.notes)
    const heard = n => page.waitForFunction(n => window.notes >= n, n, { timeout: 16000 })
    await page.goto(base + '?room=music')
    await ready()
    assert.equal(await text('h1'), 'La gamme')
    assert.match(await page.title(), /La gamme/)
    assert.equal(requests.filter(url => /cello\/.*mp3/.test(url)).length, 0, 'the cello sounds must not load before it is wanted')

    // La gamme : chaque gravure joue sa note et rétablit le son.
    await page.click('#catalogue')
    assert.equal(await page.locator('#grid button').count(), 15)
    await page.locator('#grid button').nth(3).click()
    assert.match(await text('#caption-meta'), /^Do/)
    await heard(1)
    assert.equal(await page.getAttribute('#mute', 'aria-label'), 'Couper le son')
    await page.click('#next')
    assert.match(await text('#caption-meta'), /^Ré/)
    await heard(2)

    assert.equal(requests.filter(url => /weather\/.*mp3/.test(url)).length, 0, 'the music room has no weather sounds')

    // Un premier clic approche le visiteur du violoncelle, qui chante do, ré, mi bémol, ré, mi bémol, ré.
    // Le suivant pince une corde.
    await page.click('#leave')
    await page.waitForTimeout(300)
    const before = await notes()
    await page.mouse.click(...CELLO)
    await heard(before + 6)
    await page.waitForTimeout(1500)
    assert.equal(await notes(), before + 6, 'the phrase must not repeat')
    await page.mouse.click(...STRINGS)
    await heard(before + 7)

    // Un son coupé exprès le reste.
    await page.click('#sound')
    await page.click('#mute')
    await page.mouse.click(...STRINGS)
    await page.waitForTimeout(300)
    await page.mouse.click(...STRINGS)
    await page.waitForTimeout(500)
    assert.equal(await notes(), before + 7)
    assert.equal(await page.getAttribute('#mute', 'aria-label'), 'Activer le son')
  }),

  visit('jewel box', { reducedMotion: 'reduce' }, async ({ page, ready, text }) => {
    await page.goto(base + '?room=jewel')
    await ready()
    assert.equal(await text('h1'), 'L’écrin')
    await page.click('#catalogue')
    assert.equal(await page.locator('#grid button').count(), 8)
    await page.locator('#grid button').nth(7).click()
    assert.match(await text('#number'), /08 \/ 08/)
    assert.equal(await text('#caption-title'), 'mämme')
    await page.click('#next')
    assert.match(await text('#number'), /01 \/ 08/)
    await page.click('#inspect')
    assert.match(await text('#sheet-data'), /49,5 × 51 cm/)
    await page.waitForFunction(() => document.querySelector('#original').naturalWidth > 2000)
  }),

  visit('garden collection', { reducedMotion: 'reduce' }, async ({ page, ready, text }) => {
    assert.equal(await text('#count'), '11 œuvres')
    await page.click('#catalogue')
    const codes = [193,192,191,187,186,185,183,181,190,189,188].map(n=>'2026-'+n)
    assert.deepEqual(await page.locator('#grid time').allTextContents(), codes)
    await page.locator('#grid button').nth(7).click()
    assert.equal(await text('#caption-title'), 'La Mancha')
    await page.click('#leave')
    await page.click('#catalogue')
    await page.locator('#grid button').last().click()
    assert.equal(await text('#caption-title'), 'Espace-temps III')
    await page.click('#next')
    assert.equal(await text('#caption-title'), 'Espace-temps IV')
    await page.goto(base + '?room=sculpture')
    await ready()
    await page.click('#catalogue')
    assert.equal(await page.locator('#grid button').count(), 16)
    assert.equal(await text('#grid button:first-child strong'), 'Couple')
    const prints = [200,201,202,203,204,205,355,357,360,'051','052','058',142,'056','057'].map(n=>'2026-'+n)
    assert.deepEqual((await page.locator('#grid time').allTextContents()).slice(1), prints)
  }),

  visit('phone and tour', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' },
    async ({ page, text }) => {
      await page.tap('#weather')
      await page.tap('[data-weather=storm]')
      const panel = await page.locator('#weather-panel').boundingBox()
      assert.ok(panel.x >= 0 && panel.x + panel.width <= 390)
      await page.tap('#start')
      assert.equal(await page.isVisible('#weather-panel'), false)
      assert.match(await text('#number'), /01 \/ 11/)
      await page.tap('#next')
      assert.match(await text('#number'), /02 \/ 11/)
      await page.tap('#inspect')
      assert.equal(await page.isVisible('#viewer'), true)
      await page.tap('#viewer [data-close]')
      await page.tap('#leave')
      assert.equal(await page.isVisible('#entrance'), true)
    }),
])
await browser.close()
for (const problem of problems) console.log('FAIL', problem)
process.exitCode = problems.length ? 1 : 0
