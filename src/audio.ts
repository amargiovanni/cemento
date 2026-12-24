/** Tutto sintetizzato al momento: nessun file audio. */
export class Sound {
  muted = false;
  private c: AudioContext | null = null; private out!: GainNode; private noise!: AudioBuffer;
  private pourGain!: GainNode; private nature = 0; private birdAt = 0; private last: Record<string, number> = {};
  constructor() { try { this.muted = localStorage.getItem('cemento-muto') === '1'; } catch { /* pazienza */ } }
  /** Da chiamare dopo un gesto dell'utente. */
  wake() {
    if (this.c) { if (this.c.state === 'suspended') void this.c.resume(); return; }
    try { this.c = new AudioContext(); } catch { return; }
    const c = this.c; this.out = c.createGain(); this.out.gain.value = this.muted ? 0 : 0.7;
    const comp = c.createDynamicsCompressor(); this.out.connect(comp).connect(c.destination);
    this.noise = c.createBuffer(1, c.sampleRate * 2, c.sampleRate); const d = this.noise.getChannelData(0); let b = 0;
    for (let i = 0; i < d.length; i++) { const w = Math.random() * 2 - 1; b = (b + 0.03 * w) / 1.03; d[i] = w * 0.25 + b * 5; }
    const s = c.createBufferSource(); s.buffer = this.noise; s.loop = true; s.playbackRate.value = 0.55;
    const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 520; const lfo = c.createOscillator(), lg = c.createGain(); lfo.frequency.value = 5.5; lg.gain.value = 210; lfo.connect(lg).connect(f.frequency); lfo.start();
    this.pourGain = c.createGain(); this.pourGain.gain.value = 0; s.connect(f).connect(this.pourGain).connect(this.out); s.start();
  }
  toggle() { this.muted = !this.muted; if (this.c) this.out.gain.setTargetAtTime(this.muted ? 0 : 0.7, this.c.currentTime, 0.05); try { localStorage.setItem('cemento-muto', this.muted ? '1' : '0'); } catch { /* pazienza */ } }
  private ok(k: string, gap: number) { const t = performance.now(); if (!this.c || t - (this.last[k] ?? -1e9) < gap) return false; this.last[k] = t; return true; }
  private burst(freq: number, q: number, dur: number, vol: number, type: BiquadFilterType = 'lowpass', when = 0) {
    const c = this.c!, t = c.currentTime + when, s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain(); s.buffer = this.noise; f.type = type; f.frequency.value = freq; f.Q.value = q;
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur); s.connect(f).connect(g).connect(this.out); s.start(t, Math.random()); s.stop(t + dur);
  }
  private tone(f0: number, f1: number, dur: number, vol: number, type: OscillatorType = 'sine', when = 0) {
    const c = this.c!, t = c.currentTime + when, o = c.createOscillator(), g = c.createGain(); o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.008); g.gain.exponentialRampToValueAtTime(0.0001, t + dur); o.connect(g).connect(this.out); o.start(t); o.stop(t + dur + 0.02);
  }
  pouring(on: boolean) { if (this.c) this.pourGain.gain.setTargetAtTime(on ? 0.75 : 0, this.c.currentTime, on ? 0.08 : 0.35); }
  pour(m2: number) { if (!this.c || m2 < 3000) return; this.pouring(true); clearTimeout(this.t); this.t = window.setTimeout(() => this.pouring(false), 1800); }
  private t = 0;
  pop(n: number) { if (!this.ok('pop', 70)) return; for (let i = 0; i < Math.min(7, n); i++) this.tone(280 + Math.random() * 260, 900 + Math.random() * 500, 0.07, 0.13, 'sine', i * 0.055 + Math.random() * 0.03); }
  crash() { if (!this.ok('crash', 160)) return; this.burst(320, 0.7, 1.1, 1.1); this.burst(1500, 0.6, 0.35, 0.3, 'bandpass', 0.05); this.tone(75, 30, 0.6, 0.6); }
  build() { if (!this.ok('build', 220)) return; this.tone(62, 34, 0.45, 0.8); this.burst(180, 1, 0.5, 0.8); for (let i = 0; i < 3; i++) { this.tone(1900 + i * 130, 1700, 0.09, 0.045, 'triangle', 0.25 + i * 0.16); this.burst(3200, 6, 0.06, 0.25, 'bandpass', 0.25 + i * 0.16); } }
  click() { if (this.ok('click', 30)) this.burst(1400, 3, 0.05, 0.35, 'bandpass'); }
  fanfare() { if (!this.ok('fan', 900)) return; [392, 523, 659, 784].forEach((f, i) => { this.tone(f, f, i === 3 ? 0.7 : 0.17, 0.12, 'sawtooth', i * 0.13); this.tone(f / 2, f / 2, i === 3 ? 0.7 : 0.17, 0.12, 'triangle', i * 0.13); }); }
  whoosh() { if (this.c) { this.burst(700, 0.8, 4.5, 0.5); } }
  /** Gli uccellini cantano in proporzione alla natura rimasta. */
  ambient(nature: number, night: boolean) {
    this.nature = nature; if (!this.c || this.c.state !== 'running' || night) return; const t = performance.now(); if (t < this.birdAt) return;
    this.birdAt = t + 600 + Math.random() * 3800 / Math.max(0.12, this.nature); if (Math.random() > this.nature + 0.02) return;
    const f = 2600 + Math.random() * 2200, n = 2 + Math.floor(Math.random() * 4); for (let i = 0; i < n; i++) this.tone(f * (1 + Math.random() * 0.2), f * (0.8 + Math.random() * 0.5), 0.07 + Math.random() * 0.06, 0.028, 'sine', i * 0.11);
  }
}
