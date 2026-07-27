// ============================================================================
// Procedural ambience: the city should sound large but peaceful.
// Wind through arches, birds by day, water when near it, chisels while the
// citizens build, a soft bell on the civic hours. All synthesized — no assets.
// ============================================================================

export class Ambience {
  ctx: AudioContext | null = null
  master!: GainNode
  windGain!: GainNode
  waterGain!: GainNode
  private birdTimer = 0
  private chiselTimer = 0
  private lastBellHour = -1
  private t = 0

  start() {
    if (this.ctx) return
    const ctx = new AudioContext()
    this.ctx = ctx
    this.master = ctx.createGain()
    this.master.gain.value = 0.32
    this.master.connect(ctx.destination)

    // ---- wind: filtered noise, slowly breathing ----
    const noise = this.noiseSource(8)
    const bp = ctx.createBiquadFilter()
    bp.type = 'bandpass'
    bp.frequency.value = 480
    bp.Q.value = 0.6
    this.windGain = ctx.createGain()
    this.windGain.gain.value = 0.05
    noise.connect(bp).connect(this.windGain).connect(this.master)
    const lfo = ctx.createOscillator()
    lfo.frequency.value = 0.07
    const lfoG = ctx.createGain()
    lfoG.gain.value = 130
    lfo.connect(lfoG).connect(bp.frequency)
    lfo.start()

    // ---- water: bright noise, gain by proximity ----
    const wn = this.noiseSource(4)
    const hp = ctx.createBiquadFilter()
    hp.type = 'highpass'
    hp.frequency.value = 1400
    const lp = ctx.createBiquadFilter()
    lp.type = 'lowpass'
    lp.frequency.value = 5200
    this.waterGain = ctx.createGain()
    this.waterGain.gain.value = 0
    wn.connect(hp).connect(lp).connect(this.waterGain).connect(this.master)
  }

  private noiseSource(seconds: number): AudioBufferSourceNode {
    const ctx = this.ctx!
    const buf = ctx.createBuffer(1, ctx.sampleRate * seconds, ctx.sampleRate)
    const d = buf.getChannelData(0)
    let b0 = 0, b1 = 0, b2 = 0
    for (let i = 0; i < d.length; i++) {
      const w = Math.random() * 2 - 1
      // cheap pink-ish
      b0 = 0.997 * b0 + 0.029 * w
      b1 = 0.985 * b1 + 0.032 * w
      b2 = 0.95 * b2 + 0.048 * w
      d[i] = (b0 + b1 + b2 + w * 0.05) * 0.28
    }
    const src = ctx.createBufferSource()
    src.buffer = buf
    src.loop = true
    src.start()
    return src
  }

  private blip(freq: number, dur: number, gain: number, type: OscillatorType = 'sine', glide = 0) {
    const ctx = this.ctx!
    const o = ctx.createOscillator()
    o.type = type
    o.frequency.value = freq
    if (glide) o.frequency.linearRampToValueAtTime(freq + glide, ctx.currentTime + dur)
    const g = ctx.createGain()
    g.gain.setValueAtTime(0, ctx.currentTime)
    g.gain.linearRampToValueAtTime(gain, ctx.currentTime + 0.02)
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + dur)
    o.connect(g).connect(this.master)
    o.start()
    o.stop(ctx.currentTime + dur + 0.05)
  }

  private bell() {
    const ctx = this.ctx!
    for (const [f, g, d] of [[392, 0.10, 2.6], [587, 0.05, 1.9], [988, 0.022, 1.1]] as const) {
      const o = ctx.createOscillator()
      o.frequency.value = f * (1 + (Math.random() - 0.5) * 0.004)
      const gn = ctx.createGain()
      gn.gain.setValueAtTime(g, ctx.currentTime)
      gn.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + d)
      o.connect(gn).connect(this.master)
      o.start()
      o.stop(ctx.currentTime + d + 0.1)
    }
  }

  private chisel() {
    const ctx = this.ctx!
    const n = ctx.createBuffer(1, ctx.sampleRate * 0.03, ctx.sampleRate)
    const d = n.getChannelData(0)
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.exp(-i / (d.length * 0.18))
    const s = ctx.createBufferSource()
    s.buffer = n
    const f = ctx.createBiquadFilter()
    f.type = 'bandpass'
    f.frequency.value = 2400 + Math.random() * 1800
    f.Q.value = 6
    const g = ctx.createGain()
    g.gain.value = 0.10
    s.connect(f).connect(g).connect(this.master)
    s.start()
  }

  update(dt: number, o: { dusk: number, waterDist: number, constructing: boolean, hour: number }) {
    if (!this.ctx) return
    this.t += dt
    // wind stronger at dusk and dawn
    this.windGain.gain.value = 0.04 + o.dusk * 0.035
    // water by proximity
    const wg = Math.max(0, 1 - o.waterDist / 55)
    this.waterGain.gain.value = wg * wg * 0.16

    // birds by day
    this.birdTimer -= dt
    if (this.birdTimer <= 0) {
      this.birdTimer = 3.5 + Math.random() * 8
      if (o.dusk < 0.55 && Math.random() < 0.8) {
        const base = 2300 + Math.random() * 1600
        const n = 2 + Math.floor(Math.random() * 3)
        for (let i = 0; i < n; i++) {
          setTimeout(() => this.blip(base + Math.random() * 300, 0.09, 0.016, 'sine', -160), i * 130 + Math.random() * 60)
        }
      }
    }

    // chisels while anything is under construction
    this.chiselTimer -= dt
    if (o.constructing && this.chiselTimer <= 0) {
      this.chiselTimer = 0.55 + Math.random() * 0.5
      this.chisel()
    }

    // bell on civic hours
    const wholeHour = Math.floor(o.hour)
    if (wholeHour !== this.lastBellHour && [8, 12, 18].includes(wholeHour)) {
      this.lastBellHour = wholeHour
      this.bell()
    }
  }
}
