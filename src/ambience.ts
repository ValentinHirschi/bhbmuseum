const SUSPEND = 250

const clamp = (value: number) => Math.min(1, Math.max(0, value || 0))

/** Glides from wherever the parameter is now, replacing any earlier glide. */
function glide(param: AudioParam, value: number, now: number, seconds: number) {
  param.cancelScheduledValues(now)
  param.setTargetAtTime(value, now, seconds)
}

// Les notes pincées enregistrées, préparées par tools/audio/cello.py.
const samples = [36, 39, 42, 45, 48, 50, 51, 52, 53, 55, 57, 59, 62, 65, 68, 71, 74, 77, 81]
const LOWEST = 36, HIGHEST = 88
// La phrase et les sept gravures d'abord, puis les autres en s'éloignant du milieu.
const SCALE = [48, 50, 51, 52, 53, 55, 57, 59]
const CELLO = .8, WET = .27, REACH = 3, LANES = 5
// cello.py place l'attaque au même seuil et garde le même temps avant elle.
const ONSET = .03, LEAD = .003
const PATIENCE = 2500, QUEUE = 4

/** Le doigté d'une note : glissé depuis le dessous, en centièmes de demi-ton, et vibrato, de même. */
export type Touch = { slide?: number; vibrato?: number }
type Note = { midi: number; velocity: number; pan: number; touch: Touch }
type Sample = { midi: number; buffer: AudioBuffer; offset: number }
type Voice = { midi: number; source: AudioBufferSourceNode; envelope: GainNode; start: number }

/** Réponse d'une petite salle : un bruit qui s'éteint en une seconde environ, les aigus d'abord. */
function smallHall(context: AudioContext) {
  const rate = context.sampleRate, length = Math.round(1.1 * rate), delay = Math.round(.012 * rate)
  const buffer = new AudioBuffer({ numberOfChannels: 2, length, sampleRate: rate })
  for (let channel = 0; channel < 2; channel++) {
    const data = buffer.getChannelData(channel)
    let low = 0, energy = 0
    for (let i = delay; i < length; i++) {
      const t = (i - delay) / rate
      const cutoff = 900 + 6000 * Math.exp(-t / .2)
      low += (1 - Math.exp(-2 * Math.PI * cutoff / rate)) * (Math.random() * 2 - 1 - low)
      data[i] = low * Math.exp(-t / .15) * Math.min(1, (length - i) / (.1 * rate))
      energy += data[i] ** 2
    }
    for (let i = delay; i < length; i++) data[i] /= Math.sqrt(energy)
  }
  return buffer
}

/** Le violoncelle de la salle de musique. Rien n'est téléchargé avant load(). */
function createCello(context: AudioContext, output: AudioNode, allowed: () => boolean, ready: () => void) {
  const bus = new GainNode(context, { gain: CELLO })
  const stage = new GainNode(context, { gain: 0 })
  const limiter = new DynamicsCompressorNode(context, { threshold: -9, knee: 3, ratio: 20, attack: .003, release: .25 })
  const trim = new GainNode(context, { gain: .588 })
  bus.connect(stage).connect(limiter).connect(trim).connect(output)
  // Une source unique pour la salle, quel que soit le panoramique de la note.
  const send = new BiquadFilterNode(context, { type: 'highpass', frequency: 180, channelCount: 1, channelCountMode: 'explicit' })
  const hall = new ConvolverNode(context, { disableNormalization: true })
  bus.connect(send).connect(hall).connect(new GainNode(context, { gain: WET })).connect(stage)

  const loaded: Sample[] = []
  let queue = [...SCALE, ...samples.filter(midi => !SCALE.includes(midi)).sort((a, b) => Math.abs(a - 66) - Math.abs(b - 66))]
  let failed: number[] = [], loading = 0
  let voices: Voice[] = []

  async function fetchSample(midi: number) {
    try {
      const response = await fetch(`${import.meta.env.BASE_URL}cello/pizz-${midi}.mp3`)
      if (!response.ok) throw new Error(`${response.status}`)
      const buffer = await context.decodeAudioData(await response.arrayBuffer())
      // Le silence laissé par le MP3 dépend du navigateur : on cherche l'attaque.
      const data = buffer.getChannelData(0)
      const peak = data.reduce((most, value) => Math.max(most, Math.abs(value)), 0)
      const attack = data.findIndex(value => Math.abs(value) > ONSET * peak)
      loaded.push({ midi, buffer, offset: Math.max(0, attack / buffer.sampleRate - LEAD) })
      ready()
    } catch (error) {
      // La note voisine la remplace. Le prochain retour du son réessaie.
      failed.push(midi)
      console.warn(`Could not load cello note ${midi}.`, error)
    }
  }

  function fill() {
    while (loading < LANES && queue.length && allowed()) {
      loading++
      void fetchSample(queue.shift()!).finally(() => { loading--; fill() })
    }
  }

  function load() {
    hall.buffer ??= smallHall(context)
    queue.push(...failed)
    failed = []
    fill()
  }

  /** Passe devant les autres le fichier qu'attend cette note. */
  function hurry(midi: number) {
    const next = samples.reduce((a, b) => Math.abs(b - midi) < Math.abs(a - midi) ? b : a)
    if (queue.includes(next)) queue = [next, ...queue.filter(other => other !== next)]
  }

  function release(voice: Voice, seconds: number) {
    voices = voices.filter(other => other !== voice)
    const from = Math.max(context.currentTime, voice.start + LEAD)
    voice.envelope.gain.setTargetAtTime(0, from, seconds)
    voice.source.stop(from + 8 * seconds)
  }

  /** Joue la note si un enregistrement assez proche est là ; sinon répond non. */
  function play({ midi, velocity, pan, touch: { slide = 0, vibrato = 0 } }: Note) {
    let sample: Sample | undefined
    for (const other of loaded)
      if (Math.abs(other.midi - midi) < Math.abs((sample?.midi ?? Infinity) - midi)) sample = other
    // L'extrême aigu n'a que la dernière note enregistrée pour voisine.
    if (!sample || (Math.abs(sample.midi - midi) > REACH && sample.midi !== samples.at(-1))) return false

    // Le doigt suivant étouffe doucement la note précédente : sa résonance ne brouille pas l'air.
    for (const voice of voices) release(voice, .2)

    const start = context.currentTime
    const rate = 2 ** ((midi - sample.midi) / 12)
    const source = new AudioBufferSourceNode(context, { buffer: sample.buffer, playbackRate: rate })
    if (slide) {
      source.playbackRate.setValueAtTime(rate * 2 ** (-slide / 1200), start)
      source.playbackRate.setTargetAtTime(rate, start + .03, .035)
    }
    if (vibrato) {
      // La main gauche ne se met à bercer la note qu'une fois celle-ci posée.
      const sway = new OscillatorNode(context, { frequency: 4.7 })
      const depth = new GainNode(context, { gain: 0 })
      depth.gain.setTargetAtTime(rate * (2 ** (vibrato / 1200) - 1), start + .3, .25)
      sway.connect(depth).connect(source.playbackRate)
      sway.start(start)
      sway.stop(start + 5)
    }
    const envelope = new GainNode(context, { gain: 0 })
    envelope.gain.setValueAtTime(0, start)
    envelope.gain.linearRampToValueAtTime((velocity / .7) ** 1.5, start + LEAD)
    // Un toucher léger est aussi plus sombre. Sans effet à partir de .7.
    source.connect(new BiquadFilterNode(context, { type: 'lowpass', Q: -3, frequency: Math.min(context.sampleRate / 2, 2500 * 9 ** (velocity / .7)) }))
      .connect(envelope)
      .connect(new StereoPannerNode(context, { pan }))
      .connect(bus)
    const voice = { midi, source, envelope, start }
    source.onended = () => { voices = voices.filter(other => other !== voice) }
    source.start(start, sample.offset)
    voices.push(voice)
    return true
  }

  /** Oublie les notes et leur écho, qui reprendraient sinon au retour du son. */
  function hush() {
    for (const { source } of voices) source.stop()
    voices = []
    hall.buffer = hall.buffer
  }

  return {
    load, hurry, play, hush,
    volume: (gain: number) => glide(stage.gain, gain, context.currentTime, .015),
  }
}

function createMixer(context: AudioContext, allowed: () => boolean, ready: () => void) {
  const limiter = new DynamicsCompressorNode(context, { threshold: -6, knee: 3, ratio: 20, attack: .003, release: .25 })
  // The node adds make-up gain set by its threshold and ratio. Take it off again.
  const trim = new GainNode(context, { gain: .715 })
  limiter.connect(trim).connect(context.destination)
  return createCello(context, limiter, allowed, ready)
}

export function createAmbience() {
  let muted = true, volume = .6
  let context: AudioContext | undefined
  let mixer: ReturnType<typeof createMixer> | undefined
  let suspending: ReturnType<typeof setTimeout> | undefined
  // Notes demandées avant que le son ou leur enregistrement soit prêt.
  let waiting: (Note & { until: number })[] = []

  // Hearing is roughly logarithmic; a square law makes the slider feel even.
  const loudness = () => 1.5 * volume ** 2
  const audible = () => !muted && !document.hidden

  function resume() {
    // Safari also has an 'interrupted' state, after a call or a screen lock.
    // Refusal is expected without a gesture; the next one tries again.
    if (context && audible() && context.state !== 'running') context.resume().catch(() => {})
  }

  function playWaiting() {
    if (context?.state !== 'running') return
    waiting = waiting.filter(note => note.until > performance.now() && !mixer?.play(note))
  }

  function update() {
    if (!context || !mixer) return
    clearTimeout(suspending)
    if (audible()) {
      resume()
      mixer.volume(loudness())
      mixer.load()
      return
    }
    waiting = []
    mixer.volume(0)
    suspending = setTimeout(() => {
      mixer?.hush()
      context?.suspend().catch(() => {})
    }, SUSPEND)
  }

  document.addEventListener('visibilitychange', update)
  // A touch only counts as a gesture once the finger lifts.
  for (const gesture of ['pointerdown', 'pointerup', 'keydown'])
    window.addEventListener(gesture, resume, { capture: true, passive: true })

  return {
    get muted() { return muted },
    get volume() { return volume },
    setMuted(value: boolean) {
      if (value === muted) return
      muted = value
      if (!muted && !context) {
        context = new AudioContext({ latencyHint: 'interactive' })
        mixer = createMixer(context, audible, playWaiting)
        context.addEventListener('statechange', playWaiting)
      }
      update()
    },
    setVolume(value: number) {
      value = clamp(value)
      if (value === volume) return
      volume = value
      if (audible()) mixer?.volume(loudness())
    },
    /**
     * Joue une note du violoncelle : midi de 36 à 88, velocity de 0 à 1, pan de -1 à 1.
     * Juste après l'activation du son, la note attend au plus 2,5 s d'être prête.
     */
    play(midi: number, velocity = .7, pan = 0, touch: Touch = {}) {
      if (!(midi >= LOWEST && midi <= HIGHEST) || !clamp(velocity) || !audible() || !mixer) return
      const note = { midi, velocity: clamp(velocity), pan: Math.min(1, Math.max(-1, pan || 0)), touch }
      resume()
      if (context?.state === 'running' && mixer.play(note)) return
      mixer.hurry(midi)
      waiting = [...waiting.filter(other => other.midi !== midi), { ...note, until: performance.now() + PATIENCE }].slice(-QUEUE)
    },
  }
}
