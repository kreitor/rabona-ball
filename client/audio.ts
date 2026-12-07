/**
 * Sound effects, synthesised with Web Audio (no files to load). Browsers only allow audio after a
 * user gesture, so the context is created on the first key press, click or tap.
 */
export class Sfx {
  private ctx: AudioContext | null = null;
  /** SETTINGS > SOUND FX. */
  enabled = true;

  constructor() {
    const unlock = () => {
      this.context()
        ?.resume()
        .catch(() => {});
    };
    for (const type of ['keydown', 'pointerdown', 'touchstart']) {
      window.addEventListener(type, unlock, { capture: true, passive: true });
    }
  }

  /**
   * A referee's whistle: a ~2.9 kHz tone with the pea's fast trill (frequency and amplitude
   * wobble) and a little breath noise.
   */
  whistle(duration = 0.32): void {
    const ctx = this.context();
    if (!this.enabled || !ctx || ctx.state !== 'running') return;
    const t0 = ctx.currentTime + 0.01;
    const t1 = t0 + duration;

    const out = ctx.createGain();
    out.gain.setValueAtTime(0, t0);
    out.gain.linearRampToValueAtTime(0.16, t0 + 0.015);
    out.gain.setValueAtTime(0.16, t1 - 0.05);
    out.gain.exponentialRampToValueAtTime(0.0001, t1);
    out.connect(ctx.destination);

    // Tone, trilled by an LFO on both pitch and level.
    const tone = ctx.createOscillator();
    tone.type = 'triangle';
    tone.frequency.setValueAtTime(2850, t0);
    tone.frequency.linearRampToValueAtTime(2950, t0 + 0.04); // a quick rise as the breath hits
    const trill = ctx.createOscillator();
    trill.frequency.value = 38;
    const trillPitch = ctx.createGain();
    trillPitch.gain.value = 120;
    trill.connect(trillPitch).connect(tone.frequency);
    const level = ctx.createGain();
    level.gain.value = 0.75;
    const trillLevel = ctx.createGain();
    trillLevel.gain.value = 0.25;
    trill.connect(trillLevel).connect(level.gain);
    tone.connect(level).connect(out);

    // Breath: band-passed noise around the tone.
    const noise = ctx.createBufferSource();
    noise.buffer = this.noiseBuffer(ctx, duration + 0.05);
    const band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.value = 3000;
    band.Q.value = 1.5;
    const breath = ctx.createGain();
    breath.gain.value = 0.35;
    noise.connect(band).connect(breath).connect(out);

    for (const node of [tone, trill, noise]) {
      node.start(t0);
      node.stop(t1 + 0.02);
    }
  }

  private context(): AudioContext | null {
    if (!this.ctx && typeof AudioContext !== 'undefined') this.ctx = new AudioContext();
    return this.ctx;
  }

  private noise: AudioBuffer | null = null;
  private noiseBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
    const length = Math.ceil(ctx.sampleRate * seconds);
    if (!this.noise || this.noise.length < length) {
      this.noise = ctx.createBuffer(1, length, ctx.sampleRate);
      const data = this.noise.getChannelData(0);
      for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
    }
    return this.noise;
  }
}
