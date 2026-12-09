/**
 * The Tone tab's audio graph. One long-lived graph per play: parameter changes
 * glide with `setTargetAtTime` instead of rebuilding nodes.
 *
 *     source (oscillators → voice gains → [low-pass]) → fade ─┐
 *                                                            master (volume) → tab bus
 *     next source, crossfaded in when the spec key changes ──┘
 *
 * Every gain change (start, stop, volume, voice on/off, crossfade) uses a time
 * constant of FADE_SEC / 3, so it settles within ~15 ms and never clicks.
 * Leaving the tab also fades the tab bus (`scope.output()`), see lifecycle.tsx.
 */
import type { EngineSpec, OscillatorSourceSpec, SourceSpec } from './sound';

/** Start, stop and crossfade time (about 95% settled). */
export const FADE_SEC = 0.015;
const GAIN_TC = FADE_SEC / 3;
/** When nodes are stopped after a fade-out: ten time constants, well below -80 dB. */
const STOP_AFTER_SEC = GAIN_TC * 10;

/** Glide an AudioParam from wherever it is now to `value`. */
export function glide(param: AudioParam, value: number, t: number, timeConstant: number): void {
  // Only "now" events are ever scheduled, so nothing in the future needs cancelling:
  // each new target simply takes over from the current value.
  param.setTargetAtTime(value, t, timeConstant);
}

/** A sound generator the engine can run and crossfade. Add new kinds (noise, sweep) here. */
export interface ToneSource {
  /** Connect this to the master gain. Starts silent; `start` fades it in. */
  readonly output: AudioNode;
  start(t: number, fadeIn: boolean): void;
  /** Glide to a spec with the same key. */
  update(spec: SourceSpec, t: number): void;
  /** Fade out, stop and disconnect. */
  stop(t: number): void;
}

export type SourceFactory = (ctx: BaseAudioContext, spec: SourceSpec) => ToneSource;

/** A bank of oscillators (one per voice) with their gains and an optional low-pass filter. */
export class OscillatorSource implements ToneSource {
  readonly output: GainNode;
  private readonly oscs: OscillatorNode[] = [];
  private readonly gains: GainNode[] = [];
  private readonly filter: BiquadFilterNode | null = null;

  constructor(ctx: BaseAudioContext, spec: OscillatorSourceSpec) {
    this.output = ctx.createGain();
    this.output.gain.value = 0;
    let sink: AudioNode = this.output;
    if (spec.cutoff !== null) {
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = spec.cutoff;
      filter.Q.value = 0.5; // no resonant bump: just softer upper harmonics
      filter.connect(this.output);
      this.filter = filter;
      sink = filter;
    }
    for (const voice of spec.voices) {
      const osc = ctx.createOscillator();
      osc.type = spec.type;
      osc.frequency.value = voice.frequency;
      const gain = ctx.createGain();
      gain.gain.value = voice.gain;
      osc.connect(gain);
      gain.connect(sink);
      this.oscs.push(osc);
      this.gains.push(gain);
    }
  }

  start(t: number, fadeIn: boolean): void {
    for (const osc of this.oscs) osc.start(t);
    if (fadeIn) glide(this.output.gain, 1, t, GAIN_TC);
    else this.output.gain.setValueAtTime(1, t);
  }

  update(spec: SourceSpec, t: number): void {
    spec.voices.forEach((voice, i) => {
      const osc = this.oscs[i];
      const gain = this.gains[i];
      if (!osc || !gain) return;
      glide(osc.frequency, voice.frequency, t, spec.glide);
      glide(gain.gain, voice.gain, t, GAIN_TC);
    });
    if (this.filter && spec.cutoff !== null) glide(this.filter.frequency, spec.cutoff, t, spec.glide);
  }

  stop(t: number): void {
    glide(this.output.gain, 0, t, GAIN_TC);
    const last = this.oscs[this.oscs.length - 1];
    if (last) {
      last.onended = () => {
        for (const node of [...this.oscs, ...this.gains]) node.disconnect();
        this.filter?.disconnect();
        this.output.disconnect();
      };
    }
    for (const osc of this.oscs) osc.stop(t + STOP_AFTER_SEC);
  }
}

export const createSource: SourceFactory = (ctx, spec) => {
  switch (spec.kind) {
    case 'oscillators':
      return new OscillatorSource(ctx, spec);
  }
};

/**
 * Plays an `EngineSpec` into `destination` from construction until `stop()`.
 * Call `update()` as often as you like (e.g. on every slider move).
 */
export class ToneEngine {
  private readonly master: GainNode;
  private source: ToneSource | null = null;
  private key = '';
  private stopped = false;

  constructor(
    private readonly ctx: BaseAudioContext,
    destination: AudioNode,
    spec: EngineSpec,
    private readonly makeSource: SourceFactory = createSource,
  ) {
    this.master = ctx.createGain();
    this.master.gain.value = 0;
    this.master.connect(destination);
    this.update(spec);
  }

  get playing(): boolean {
    return !this.stopped;
  }

  update(spec: EngineSpec): void {
    if (this.stopped) return;
    const t = this.ctx.currentTime;
    glide(this.master.gain, spec.gain, t, GAIN_TC);
    if (this.source && spec.source.key === this.key) {
      this.source.update(spec.source, t);
      return;
    }
    // New waveform or mode: crossfade (the very first source rides the master fade-in instead).
    const previous = this.source;
    previous?.stop(t);
    const next = this.makeSource(this.ctx, spec.source);
    next.output.connect(this.master);
    next.start(t, previous !== null);
    this.source = next;
    this.key = spec.source.key;
  }

  /** Fade out and release every node. Idempotent. */
  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    const t = this.ctx.currentTime;
    glide(this.master.gain, 0, t, GAIN_TC);
    this.source?.stop(t);
    this.source = null;
    const master = this.master;
    setTimeout(() => master.disconnect(), (STOP_AFTER_SEC + 0.05) * 1000);
  }
}
