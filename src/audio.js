// Procedural Web Audio API Foley Synthesizer (STRICTLY MUTED BY DEFAULT)

export class SoundEngine {
  constructor() {
    this.muted = true;
    this.ctx = null;
    this.lastPlayed = {};
    this.noiseBuffer = null;
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
    if (!this.muted) {
      this.ensureContext();
    }
  }

  ensureContext() {
    if (this.muted || typeof window === 'undefined') return null;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    if (!this.ctx) {
      try {
        this.ctx = new AudioCtx();
      } catch {
        return null;
      }
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    if (!this.noiseBuffer && this.ctx) {
      const sr = this.ctx.sampleRate;
      const len = Math.floor(sr * 0.4);
      const buf = this.ctx.createBuffer(1, len, sr);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        data[i] = Math.random() * 2 - 1;
      }
      this.noiseBuffer = buf;
    }
    return this.ctx;
  }

  canPlay(tag, minGapMs = 70) {
    if (this.muted) return false;
    const now = performance.now();
    if (this.lastPlayed[tag] && now - this.lastPlayed[tag] < minGapMs) return false;
    this.lastPlayed[tag] = now;
    return true;
  }

  playTone(freq, endFreq, dur, type = 'sine', gain = 0.08, delay = 0) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const t0 = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (endFreq !== freq) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), t0 + dur);
    }
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(gain, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g);
    g.connect(ctx.destination);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  playNoise(filterFreq, q, dur, gain = 0.06, delay = 0) {
    const ctx = this.ensureContext();
    if (!ctx || !this.noiseBuffer) return;
    const t0 = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(filterFreq, t0);
    filter.Q.setValueAtTime(q, t0);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(gain, t0 + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(filter);
    filter.connect(g);
    g.connect(ctx.destination);
    src.start(t0);
    src.stop(t0 + dur + 0.02);
  }

  kettleHiss() {
    if (!this.canPlay('kettle', 260)) return;
    this.playNoise(3400, 1.8, 0.14, 0.022);
  }

  mortarPop() {
    if (!this.canPlay('mortar', 140)) return;
    this.playTone(220, 75, 0.12, 'triangle', 0.08);
    this.playNoise(4200, 1.2, 0.15, 0.03, 0.06);
  }

  mistShimmer() {
    if (!this.canPlay('mist', 260)) return;
    this.playTone(392, 440, 0.28, 'sine', 0.032, 0);
    this.playTone(587.3, 622, 0.26, 'sine', 0.025, 0.04);
  }

  wifiChirp() {
    if (!this.canPlay('wifi', 110)) return;
    this.playTone(880, 1320, 0.07, 'sine', 0.036);
  }

  blanketThud() {
    if (!this.canPlay('blanket', 220)) return;
    this.playTone(130, 52, 0.16, 'sine', 0.09);
  }

  build() {
    if (!this.canPlay('build', 60)) return;
    this.playTone(330, 440, 0.09, 'triangle', 0.07, 0);
    this.playTone(523.25, 659.25, 0.14, 'sine', 0.065, 0.05);
  }

  sell() {
    if (!this.canPlay('sell', 60)) return;
    this.playTone(523, 392, 0.11, 'sine', 0.06);
  }

  uiTap() {
    if (!this.canPlay('ui', 40)) return;
    this.playTone(494, 587, 0.05, 'sine', 0.035);
  }

  squadCast() {
    if (!this.canPlay('squad', 120)) return;
    this.playTone(440, 440, 0.14, 'triangle', 0.07, 0);
    this.playTone(554.37, 554.37, 0.16, 'triangle', 0.065, 0.06);
    this.playTone(659.25, 659.25, 0.22, 'sine', 0.075, 0.12);
  }

  comboFanfare() {
    if (!this.canPlay('combo', 200)) return;
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((n, i) => {
      this.playTone(n, n * 1.01, 0.28, 'triangle', 0.09, i * 0.055);
    });
    this.playNoise(3000, 0.8, 0.25, 0.05, 0.18);
  }

  shieldBlock() {
    if (!this.canPlay('shield', 120)) return;
    this.playTone(620, 420, 0.16, 'triangle', 0.08);
  }

  leakHit() {
    if (!this.canPlay('leak', 100)) return;
    this.playTone(170, 68, 0.22, 'sawtooth', 0.06);
  }

  firework() {
    if (!this.canPlay('fw', 160)) return;
    this.playTone(260, 740, 0.18, 'sine', 0.05);
    this.playNoise(2600, 0.7, 0.28, 0.07, 0.18);
  }
}
