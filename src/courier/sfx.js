// courier/sfx — a few short synthesized sounds for the courier (jump, land, grapple, drop made, late). Its own small
// AudioContext, started from the click that enters courier mode. Noise comes from an LCG, not Math.random.

export class CourierSfx {
  constructor() { this.ac = null; this.out = null; this.noise = null; }

  start() {
    try {
      if (!this.ac) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        this.ac = new AC();
        this.out = this.ac.createGain();
        this.out.gain.value = 0.22;
        this.out.connect(this.ac.destination);
        const len = this.ac.sampleRate;
        this.noise = this.ac.createBuffer(1, len, this.ac.sampleRate);
        const d = this.noise.getChannelData(0);
        let s = 0x2545f491;
        for (let i = 0; i < len; i++) { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; d[i] = s / 2147483648 - 1; }
      }
      if (this.ac.state === 'suspended') this.ac.resume().catch(() => {});
    } catch (_) { this.ac = null; }
  }

  stop() { try { this.ac?.suspend(); } catch (_) { /* ignore */ } }

  tone(f0, f1, dur, type = 'square', vol = 0.5, delay = 0) {
    const ac = this.ac;
    if (!ac || ac.state !== 'running') return;
    const t = ac.currentTime + delay;
    const o = ac.createOscillator(), g = ac.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(this.out);
    o.start(t); o.stop(t + dur + 0.02);
  }

  hiss(dur, freq, vol = 0.4) {
    const ac = this.ac;
    if (!ac || ac.state !== 'running') return;
    const t = ac.currentTime;
    const src = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain();
    src.buffer = this.noise;
    f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = 1.2;
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(f).connect(g).connect(this.out);
    src.start(t, 0, dur + 0.05);
  }

  play(name, k = 1) {
    switch (name) {
      case 'jump': this.tone(330, 520, 0.12, 'square', 0.25); break;
      case 'walljump': this.tone(420, 700, 0.14, 'square', 0.28); break;
      case 'land': this.hiss(0.09 + 0.08 * k, 500, 0.25 + 0.4 * k); break;
      case 'grapple': this.hiss(0.16, 2600, 0.35); this.tone(900, 1400, 0.08, 'triangle', 0.3); break;
      case 'release': this.tone(700, 400, 0.08, 'triangle', 0.22); break;
      case 'mantle': this.hiss(0.08, 900, 0.3); break;
      case 'deliver': [523, 659, 784, 1047].forEach((f, i) => this.tone(f, f, 0.16, 'square', 0.28, i * 0.08)); break;
      case 'late': this.tone(220, 150, 0.35, 'sawtooth', 0.3); break;
      case 'done': [523, 659, 784, 659, 784, 1047].forEach((f, i) => this.tone(f, f, 0.18, 'square', 0.28, i * 0.1)); break;
      case 'splash': this.hiss(0.5, 700, 0.6); break;
      default: break;
    }
  }
}
