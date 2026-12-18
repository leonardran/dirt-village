// Synthesised sound for the site: a diesel engine that follows the machine
// and the ground under it, rain and wind that follow the weather, birds in a
// clear spell, and one-shot hydraulics, pours and impacts.
//
// Nothing is loaded from disk, so there are no audio files to ship and no
// asset to wait for. A browser keeps WebAudio silent until the player touches
// the page, so the context is built on the first gesture, where a tap or a key
// that started the game already counts.

export class SiteAudio {
  constructor() {
    this.ctx = null;
    this.ready = false;
    this.muted = false;

    this.master = null;
    this.noise = null;

    this.engineGain = null;
    this.engineFilter = null;
    this.engineThrob = null;
    this.throbLfo = null;
    this.oscA = null;
    this.oscB = null;

    this.rollGain = null;
    this.rollFilter = null;
    this.pushGain = null;
    this.pushFilter = null;
    this.rainGain = null;
    this.windGain = null;

    this.onGesture = () => this.unlock();
    window.addEventListener('pointerdown', this.onGesture);
    window.addEventListener('keydown', this.onGesture);
  }

  /// Builds the graph once, after the player's first interaction.
  unlock() {
    if (this.ready) return;
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!Context) return;

    this.ctx = new Context();
    this.ready = true;

    this.master = this.ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.6;
    this.master.connect(this.ctx.destination);

    this.noise = this.makeNoise(2);
    this.buildEngine();
    this.buildRoll();
    this.buildPush();
    this.buildRain();
    this.buildWind();

    window.removeEventListener('pointerdown', this.onGesture);
    window.removeEventListener('keydown', this.onGesture);

    if (this.ctx.state === 'suspended') this.ctx.resume();
    this.engineStart();
  }

  makeNoise(seconds) {
    const length = Math.floor(this.ctx.sampleRate * seconds);
    const buffer = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
    return buffer;
  }

  loopNoise(filterType, frequency, q) {
    const ctx = this.ctx;
    const source = ctx.createBufferSource();
    source.buffer = this.noise;
    source.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.value = frequency;
    filter.Q.value = q;

    const gain = ctx.createGain();
    gain.gain.value = 0;

    source.connect(filter);
    filter.connect(gain);
    gain.connect(this.master);
    source.start();

    return { gain, filter };
  }

  buildEngine() {
    const ctx = this.ctx;

    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0;

    // A slow amplitude throb makes the two oscillators read as a diesel
    // firing rather than a steady tone.
    this.engineThrob = ctx.createGain();
    this.engineThrob.gain.value = 0.75;
    this.engineThrob.connect(this.master);

    this.throbLfo = ctx.createOscillator();
    this.throbLfo.type = 'sine';
    this.throbLfo.frequency.value = 8;
    const throbDepth = ctx.createGain();
    throbDepth.gain.value = 0.25;
    this.throbLfo.connect(throbDepth);
    throbDepth.connect(this.engineThrob.gain);
    this.throbLfo.start();

    this.engineFilter = ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.frequency.value = 260;
    this.engineFilter.Q.value = 4;

    this.oscA = ctx.createOscillator();
    this.oscA.type = 'sawtooth';
    this.oscA.frequency.value = 46;

    this.oscB = ctx.createOscillator();
    this.oscB.type = 'square';
    this.oscB.frequency.value = 23;

    const gainA = ctx.createGain();
    gainA.gain.value = 0.55;
    const gainB = ctx.createGain();
    gainB.gain.value = 0.4;

    this.oscA.connect(gainA);
    gainA.connect(this.engineFilter);
    this.oscB.connect(gainB);
    gainB.connect(this.engineFilter);
    this.engineFilter.connect(this.engineGain);
    this.engineGain.connect(this.engineThrob);

    this.oscA.start();
    this.oscB.start();
  }

  buildRoll() {
    // Tracks clank and wheels rumble; the filter and gain follow the machine.
    const roll = this.loopNoise('bandpass', 220, 0.9);
    this.rollFilter = roll.filter;
    this.rollGain = roll.gain;
  }

  buildPush() {
    // A loaded blade grinding through the ground: a low grainy roar that
    // follows the weight of dirt riding the plate, so the push is heard as
    // well as seen. An empty blade makes no sound here.
    const push = this.loopNoise('lowpass', 420, 0.7);
    this.pushFilter = push.filter;
    this.pushGain = push.gain;
  }

  buildRain() {
    const rain = this.loopNoise('bandpass', 1500, 0.7);
    this.rainGain = rain.gain;
  }

  buildWind() {
    const wind = this.loopNoise('lowpass', 420, 0.6);
    this.windGain = wind.gain;
  }

  /// `ratio` is 0 at a standstill and 1 at full speed; `tracked` machines
  /// grumble lower and clank more than the wheeled truck.
  setEngine(ratio, tracked) {
    if (!this.ready) return;
    const now = this.ctx.currentTime;
    const base = tracked ? 34 : 46;
    const span = tracked ? 34 : 62;
    const frequency = base + ratio * span;

    this.oscA.frequency.setTargetAtTime(frequency, now, 0.12);
    this.oscB.frequency.setTargetAtTime(frequency * 0.5, now, 0.12);
    this.engineFilter.frequency.setTargetAtTime(200 + ratio * 640, now, 0.16);
    this.engineGain.gain.setTargetAtTime(0.12 + ratio * 0.2, now, 0.16);
    this.throbLfo.frequency.setTargetAtTime(7 + ratio * 13, now, 0.2);

    this.rollFilter.frequency.setTargetAtTime(tracked ? 150 + ratio * 190 : 260 + ratio * 320, now, 0.2);
    this.rollGain.gain.setTargetAtTime(ratio * (tracked ? 0.12 : 0.09), now, 0.18);
  }

  setRain(amount) {
    if (!this.ready) return;
    this.rainGain.gain.setTargetAtTime(amount * 0.1, this.ctx.currentTime, 0.4);
  }

  setWind(amount) {
    if (!this.ready) return;
    this.windGain.gain.setTargetAtTime(clamp01(amount) * 0.08, this.ctx.currentTime, 0.6);
  }

  /// What the dozer's blade is pushing: 0 with an empty plate, 1 with a full
  /// bow wave grinding over it. The blade's roar follows the load, so the
  /// dirt is heard climbing the plate and easing again as it spills off.
  setPush(amount) {
    if (!this.ready) return;
    const now = this.ctx.currentTime;
    const load = clamp01(amount);
    this.pushGain.gain.setTargetAtTime(load * 0.15, now, 0.12);
    this.pushFilter.frequency.setTargetAtTime(300 + load * 540, now, 0.14);
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.ready) {
      this.master.gain.setTargetAtTime(this.muted ? 0 : 0.6, this.ctx.currentTime, 0.05);
    }
    return this.muted;
  }

  burst({ duration = 0.2, gain = 0.25, frequency = 800, q = 1, type = 'bandpass', delay = 0 }) {
    if (!this.ready) return;
    const ctx = this.ctx;
    const start = ctx.currentTime + delay;

    const source = ctx.createBufferSource();
    source.buffer = this.noise;

    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = frequency;
    filter.Q.value = q;

    const envelope = ctx.createGain();
    envelope.gain.setValueAtTime(0.001, start);
    envelope.gain.linearRampToValueAtTime(gain, start + 0.01);
    envelope.gain.exponentialRampToValueAtTime(0.001, start + duration);

    source.connect(filter);
    filter.connect(envelope);
    envelope.connect(this.master);
    source.start(start);
    source.stop(start + duration + 0.05);
  }

  tone({ frequency = 600, duration = 0.2, gain = 0.16, type = 'sine', slide = 0, delay = 0 }) {
    if (!this.ready) return;
    const ctx = this.ctx;
    const start = ctx.currentTime + delay;

    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(frequency, start);
    if (slide !== 0) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(30, frequency + slide), start + duration);
    }

    const envelope = ctx.createGain();
    envelope.gain.setValueAtTime(0.001, start);
    envelope.gain.linearRampToValueAtTime(gain, start + 0.012);
    envelope.gain.exponentialRampToValueAtTime(0.001, start + duration);

    osc.connect(envelope);
    envelope.connect(this.master);
    osc.start(start);
    osc.stop(start + duration + 0.05);
  }

  /// The starter turning over, once the player first touches the site.
  engineStart() {
    this.burst({ duration: 0.32, gain: 0.18, frequency: 240, q: 1.1 });
    this.tone({ frequency: 34, slide: 44, duration: 0.7, gain: 0.22, type: 'sawtooth' });
  }

  /// A blade biting into gravel.
  dig() {
    this.burst({ duration: 0.22, gain: 0.14, frequency: 700, q: 0.9 });
    this.burst({ duration: 0.12, gain: 0.07, frequency: 2100, q: 0.7, delay: 0.04 });
  }

  /// Something heavy hitting something solid.
  thud(strength = 1) {
    this.burst({ duration: 0.24, gain: 0.24 * strength, frequency: 320, q: 0.8 });
    this.tone({ frequency: 120, slide: -70, duration: 0.26, gain: 0.22 * strength, type: 'triangle' });
  }

  /// A load giving way.
  crunch(strength = 1) {
    this.burst({ duration: 0.34, gain: 0.26 * strength, frequency: 1300, q: 0.5 });
    this.thud(strength);
  }

  /// Rams, pins and the arm: a short hiss with a hydraulic whine under it.
  hydraulic(strength = 1) {
    this.burst({ duration: 0.4, gain: 0.1 * strength, frequency: 1150, q: 0.65 });
    this.tone({ frequency: 250, slide: 130, duration: 0.34, gain: 0.05 * strength, type: 'sawtooth' });
    this.tick();
  }

  /// Loose material leaving a bucket or a tipped bed.
  pour(strength = 1) {
    for (let i = 0; i < 5; i++) {
      this.burst({
        duration: 0.16 + i * 0.02,
        gain: (0.13 - i * 0.015) * strength,
        frequency: 520 + i * 240,
        q: 0.6,
        delay: i * 0.1
      });
    }
    this.thud(0.45 * strength);
  }

  /// The truck's reversing warning.
  reverseBeep() {
    this.tone({ frequency: 880, duration: 0.1, gain: 0.05, type: 'square' });
    this.tone({ frequency: 880, duration: 0.1, gain: 0.05, type: 'square', delay: 0.16 });
  }

  /// A long low rumble with a crack on top.
  thunder() {
    this.burst({ duration: 1.5, gain: 0.45, frequency: 90, q: 0.4, type: 'lowpass' });
    this.tone({ frequency: 48, slide: -18, duration: 1.3, gain: 0.26, type: 'sawtooth', delay: 0.08 });
    this.burst({ duration: 0.22, gain: 0.22, frequency: 2200, q: 0.4, delay: 0.04 });
  }

  /// Two or three small calls in a clear sky.
  birds() {
    const base = 1500 + Math.random() * 800;
    this.tone({ frequency: base, slide: 250, duration: 0.1, gain: 0.03, type: 'sine' });
    this.tone({ frequency: base * 1.15, slide: -220, duration: 0.09, gain: 0.025, type: 'sine', delay: 0.14 });
    this.tone({ frequency: base * 0.9, slide: 180, duration: 0.08, gain: 0.02, type: 'sine', delay: 0.3 });
  }

  /// A machine action landing: rebuilt pole, rescued worker, a load delivered.
  chime() {
    this.tone({ frequency: 620, duration: 0.14, gain: 0.1, type: 'triangle' });
    this.tone({ frequency: 930, duration: 0.2, gain: 0.09, type: 'triangle', delay: 0.12 });
  }

  /// A control being pressed.
  tick() {
    this.tone({ frequency: 420, duration: 0.05, gain: 0.06, type: 'square' });
  }

  dispose() {
    window.removeEventListener('pointerdown', this.onGesture);
    window.removeEventListener('keydown', this.onGesture);
    if (this.ctx) {
      this.ready = false;
      this.ctx.close();
      this.ctx = null;
    }
  }
}

function clamp01(value) {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}
