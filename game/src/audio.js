// Synthesised sound: no audio files, everything is oscillators and filtered
// noise made in the browser. A flat-four engine putter that follows the
// throttle, wind rush that follows airspeed, a stall horn, a soft chime for
// each rescue beacon, and the thump-and-rumble of the skis on the strip.
// The context only starts after a user gesture, per browser rules.

export class FlightAudio {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.engine = null;
    this.wind = null;
  }

  /** Create the graph on first gesture; safe to call repeatedly. */
  ensure() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.5;
    this.master.connect(ctx.destination);

    // Engine: two detuned saws through a lowpass, amplitude-chopped by an
    // LFO so it putters like a piston single instead of humming.
    const engGain = ctx.createGain();
    engGain.gain.value = 0;
    const engFilter = ctx.createBiquadFilter();
    engFilter.type = 'lowpass';
    engFilter.frequency.value = 420;
    const oscA = ctx.createOscillator();
    oscA.type = 'sawtooth';
    const oscB = ctx.createOscillator();
    oscB.type = 'square';
    const chop = ctx.createOscillator();
    chop.type = 'sine';
    const chopGain = ctx.createGain();
    chopGain.gain.value = 0.35;
    const chopBase = ctx.createConstantSource();
    chopBase.offset.value = 0.65;
    chop.connect(chopGain);
    chopGain.connect(engGain.gain);
    chopBase.connect(engGain.gain);
    oscA.connect(engFilter);
    oscB.connect(engFilter);
    engFilter.connect(engGain);
    engGain.connect(this.master);
    oscA.start(); oscB.start(); chop.start(); chopBase.start();
    this.engine = { oscA, oscB, chop, engFilter, engGain };

    // Wind: looping white noise through a bandpass that opens with speed.
    const noise = ctx.createBufferSource();
    const buf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    noise.buffer = buf;
    noise.loop = true;
    const windFilter = ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 600;
    windFilter.Q.value = 0.6;
    const windGain = ctx.createGain();
    windGain.gain.value = 0;
    noise.connect(windFilter);
    windFilter.connect(windGain);
    windGain.connect(this.master);
    noise.start();
    this.wind = { windFilter, windGain };
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.master) this.master.gain.value = muted ? 0 : 0.5;
  }

  /** Continuous update from the flight state, called every frame. */
  update(s) {
    if (!this.ctx || !this.engine) return;
    const t = this.ctx.currentTime;
    const rpm = 0.25 + s.throttle * 0.75;
    this.engine.oscA.frequency.setTargetAtTime(52 + rpm * 88, t, 0.08);
    this.engine.oscB.frequency.setTargetAtTime(26 + rpm * 44, t, 0.08);
    this.engine.chop.frequency.setTargetAtTime(9 + rpm * 21, t, 0.08);
    this.engine.engFilter.frequency.setTargetAtTime(320 + s.throttle * 900, t, 0.1);
    const engLevel = s.crashed ? 0 : 0.05 + s.throttle * 0.16;
    this.engine.engGain.gain.setTargetAtTime(engLevel, t, 0.12);
    const windLevel = Math.min(0.22, Math.max(0, (s.speed - 18) / 320));
    this.wind.windGain.gain.setTargetAtTime(windLevel, t, 0.15);
    this.wind.windFilter.frequency.setTargetAtTime(420 + s.speed * 14, t, 0.15);
  }

  /** One short tone with an envelope. */
  blip(freq, dur = 0.18, type = 'sine', level = 0.22, when = 0) {
    if (!this.ctx) return;
    const t0 = this.ctx.currentTime + when;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0, t0);
    gain.gain.linearRampToValueAtTime(level, t0 + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(gain);
    gain.connect(this.master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.05);
  }

  gateChime(index) {
    // A rising two-note beacon ident; pitch climbs as the sortie progresses.
    const base = 660 + index * 40;
    this.blip(base, 0.22, 'sine', 0.24);
    this.blip(base * 1.5, 0.3, 'sine', 0.2, 0.11);
  }

  stallHorn() {
    this.blip(1180, 0.16, 'square', 0.07);
    this.blip(1180, 0.16, 'square', 0.07, 0.2);
  }

  gearClunk() {
    this.blip(120, 0.14, 'triangle', 0.3);
    this.blip(84, 0.2, 'sine', 0.3, 0.05);
  }

  touchdownThump(sink) {
    const level = Math.min(0.5, 0.18 + sink * 0.09);
    this.blip(66, 0.28, 'sine', level);
    this.blip(140, 0.12, 'triangle', level * 0.6, 0.02);
  }

  fanfare(grade) {
    const notes = grade === 'S' || grade === 'A' ? [523, 659, 784, 1047] : [523, 659, 784];
    notes.forEach((f, i) => this.blip(f, 0.42, 'triangle', 0.22, i * 0.14));
  }

  crashNoise() {
    if (!this.ctx) return;
    const t0 = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    const buf = this.ctx.createBuffer(1, this.ctx.sampleRate * 0.5, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length);
    src.buffer = buf;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(900, t0);
    filter.frequency.exponentialRampToValueAtTime(120, t0 + 0.45);
    const gain = this.ctx.createGain();
    gain.gain.value = 0.5;
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.master);
    src.start(t0);
  }
}
