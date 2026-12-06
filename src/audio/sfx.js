// ─── src/audio/sfx.js ────────────────────────────────────────────────────────
// Zero-asset procedural Web Audio API synthesizer

export class SFX {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.windGain = null;
    this.windFilter = null;
    this.windSource = null;
    this._initialized = false;
  }

  init() {
    if (this._initialized) {
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return;
    }
    this._initialized = true;
    try {
      this.ctx = new (window.AudioContext || window.webkitAudioContext)();
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0.5;
      this.masterGain.connect(this.ctx.destination);

      // Persistent wind loop
      this._startWindLoop();
    } catch (e) {
      console.warn('Web Audio not available:', e);
    }
  }

  // ── Wind loop (noise filtered by speed) ───────────────────────────────────

  _startWindLoop() {
    const bufLen = this.ctx.sampleRate * 2;
    const buf = this.ctx.createBuffer(1, bufLen, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < bufLen; i++) data[i] = Math.random() * 2 - 1;

    this.windSource = this.ctx.createBufferSource();
    this.windSource.buffer = buf;
    this.windSource.loop = true;

    this.windFilter = this.ctx.createBiquadFilter();
    this.windFilter.type = 'lowpass';
    this.windFilter.frequency.value = 200;
    this.windFilter.Q.value = 0.5;

    this.windGain = this.ctx.createGain();
    this.windGain.gain.value = 0;

    this.windSource.connect(this.windFilter);
    this.windFilter.connect(this.windGain);
    this.windGain.connect(this.masterGain);
    this.windSource.start();
  }

  updateWind(speed) {
    if (!this.ctx || !this.windGain) return;
    // Map speed 0-80 to volume 0-0.3 and filter freq 200-3000
    const t = Math.min(speed / 80, 1);
    const now = this.ctx.currentTime;
    this.windGain.gain.setTargetAtTime(t * 0.3, now, 0.1);
    this.windFilter.frequency.setTargetAtTime(200 + t * 2800, now, 0.1);
  }

  // ── Thwip (crisp noise burst) ─────────────────────────────────────────────

  thwip() {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;

    // Short noise burst
    const bufLen = Math.floor(this.ctx.sampleRate * 0.08);
    const buf = this.ctx.createBuffer(1, bufLen, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < bufLen; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (bufLen * 0.15));
    }
    const src = this.ctx.createBufferSource();
    src.buffer = buf;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 3000;
    filter.Q.value = 2;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.4, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    src.start(now);
    src.stop(now + 0.1);

    // High "thwip" tone
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(2200, now);
    osc.frequency.exponentialRampToValueAtTime(800, now + 0.06);
    const oscGain = this.ctx.createGain();
    oscGain.gain.setValueAtTime(0.15, now);
    oscGain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
    osc.connect(oscGain);
    oscGain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.08);
  }

  // ── Release boost whoosh ──────────────────────────────────────────────────

  boostWhoosh() {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;

    const bufLen = Math.floor(this.ctx.sampleRate * 0.3);
    const buf = this.ctx.createBuffer(1, bufLen, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < bufLen; i++) {
      const env = Math.sin((i / bufLen) * Math.PI);
      data[i] = (Math.random() * 2 - 1) * env;
    }
    const src = this.ctx.createBufferSource();
    src.buffer = buf;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1500, now);
    filter.frequency.exponentialRampToValueAtTime(300, now + 0.3);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.3, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.3);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    src.start(now);
    src.stop(now + 0.35);

    // Bass thump
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(80, now);
    osc.frequency.exponentialRampToValueAtTime(30, now + 0.15);
    const tGain = this.ctx.createGain();
    tGain.gain.setValueAtTime(0.4, now);
    tGain.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
    osc.connect(tGain);
    tGain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.2);
  }

  // ── Ground-slam shockwave impact ──────────────────────────────────────────

  playGroundSlam(intensity = 0.8) {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const level = Math.max(0.5, Math.min(1.0, intensity));

    // Sub-bass sine sweep (110Hz -> 32Hz) through low-pass filter
    const subOsc = this.ctx.createOscillator();
    subOsc.type = 'sine';
    subOsc.frequency.setValueAtTime(110, now);
    subOsc.frequency.exponentialRampToValueAtTime(32, now + 0.32);

    const subFilter = this.ctx.createBiquadFilter();
    subFilter.type = 'lowpass';
    subFilter.frequency.setValueAtTime(220, now);

    const subGain = this.ctx.createGain();
    subGain.gain.setValueAtTime(0.65 * level, now);
    subGain.gain.exponentialRampToValueAtTime(0.001, now + 0.36);

    subOsc.connect(subFilter);
    subFilter.connect(subGain);
    subGain.connect(this.masterGain);
    subOsc.start(now);
    subOsc.stop(now + 0.38);

    // Heavy noise crack
    const bufLen = Math.floor(this.ctx.sampleRate * 0.18);
    const buf = this.ctx.createBuffer(1, bufLen, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < bufLen; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (bufLen * 0.16));
    }
    const noiseSrc = this.ctx.createBufferSource();
    noiseSrc.buffer = buf;

    const crackFilter = this.ctx.createBiquadFilter();
    crackFilter.type = 'lowpass';
    crackFilter.frequency.setValueAtTime(1100, now);
    crackFilter.frequency.exponentialRampToValueAtTime(180, now + 0.16);

    const crackGain = this.ctx.createGain();
    crackGain.gain.setValueAtTime(0.55 * level, now);
    crackGain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);

    noiseSrc.connect(crackFilter);
    crackFilter.connect(crackGain);
    crackGain.connect(this.masterGain);
    noiseSrc.start(now);
    noiseSrc.stop(now + 0.2);
  }
}
