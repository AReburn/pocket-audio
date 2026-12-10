/**
 * Pure math behind the Tone tab's test signals (#26): white and pink noise
 * buffers, the pink-noise filter coefficients and its theoretical response,
 * and log-sweep timing. No Web Audio here, so it is unit tested in Node
 * (tests/unit/tone-generators.test.ts).
 */
import { clamp } from '../../ui/range';

// ---------------------------------------------------------------------------
// Noise

export type NoiseColor = 'white' | 'pink';

/** RMS of every noise buffer (about -10.5 dBFS), so white and pink are equally loud and the master gain caps the level. */
export const NOISE_RMS = 0.3;
/** Length of a looped noise buffer. Long enough that the repeat isn't heard as a pattern. */
export const NOISE_SECONDS = 4;

/** Deterministic PRNG (mulberry32) returning values in [0, 1). */
export function createRandom(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Paul Kellet's refined pink-noise filter: six parallel one-pole filters fed
 * with white noise plus a direct and a one-sample-delayed term. The result is
 * within about 0.5 dB of -3 dB/octave from ~10 Hz up to near Nyquist.
 * `pole[k]` and `gain[k]` define stage k: `b[k] = pole[k] * b[k] + white * gain[k]`.
 */
export const KELLET_POLES = [0.99886, 0.99332, 0.969, 0.8665, 0.55, -0.7616] as const;
export const KELLET_GAINS = [0.0555179, 0.0750759, 0.153852, 0.3104856, 0.5329522, -0.016898] as const;
/** Direct and one-sample-delayed white terms of the output. */
export const KELLET_DIRECT = 0.5362;
export const KELLET_DELAYED = 0.115926;

/** Number of samples the pink filter needs to settle before its output is used. */
const PINK_WARMUP = 4096;

/** Filter white noise into pink noise (same length, unnormalised). */
export function pinkFilter(white: Float32Array): Float32Array {
  const out = new Float32Array(white.length);
  const b = [0, 0, 0, 0, 0, 0];
  let delayed = 0;
  for (let i = 0; i < white.length; i++) {
    const w = white[i]!;
    let sum = 0;
    for (let k = 0; k < 6; k++) {
      b[k] = KELLET_POLES[k]! * b[k]! + w * KELLET_GAINS[k]!;
      sum += b[k]!;
    }
    out[i] = sum + delayed + w * KELLET_DIRECT;
    delayed = w * KELLET_DELAYED;
  }
  return out;
}

/** Theoretical magnitude of the Kellet filter at `hz`, in dB (relative to unity gain on the white input). */
export function pinkResponseDb(hz: number, sampleRate: number): number {
  const w = (2 * Math.PI * hz) / sampleRate;
  const zr = Math.cos(w); // z^-1 = zr + i*zi
  const zi = -Math.sin(w);
  let re = KELLET_DIRECT + KELLET_DELAYED * zr;
  let im = KELLET_DELAYED * zi;
  for (let k = 0; k < 6; k++) {
    // g / (1 - a z^-1)
    const dr = 1 - KELLET_POLES[k]! * zr;
    const di = -KELLET_POLES[k]! * zi;
    const n = dr * dr + di * di;
    re += (KELLET_GAINS[k]! * dr) / n;
    im += (KELLET_GAINS[k]! * -di) / n;
  }
  return 10 * Math.log10(re * re + im * im);
}

/** Subtract the mean (no DC), scale to `rms` and clamp to ±1. Mutates and returns `buf`. */
export function normalize(buf: Float32Array, rms = NOISE_RMS): Float32Array {
  let mean = 0;
  for (const v of buf) mean += v;
  mean /= buf.length;
  let sum = 0;
  for (let i = 0; i < buf.length; i++) {
    buf[i] = buf[i]! - mean;
    sum += buf[i]! * buf[i]!;
  }
  const scale = sum > 0 ? rms / Math.sqrt(sum / buf.length) : 0;
  for (let i = 0; i < buf.length; i++) buf[i] = clamp(buf[i]! * scale, -1, 1);
  return buf;
}

/** `length` samples of white or pink noise at `NOISE_RMS`, zero mean, within ±1. */
export function generateNoise(color: NoiseColor, length: number, seed: number): Float32Array {
  const random = createRandom(seed);
  const extra = color === 'pink' ? PINK_WARMUP : 0;
  const white = new Float32Array(length + extra);
  for (let i = 0; i < white.length; i++) white[i] = random() * 2 - 1;
  if (color === 'white') return normalize(white);
  return normalize(pinkFilter(white).subarray(extra).slice());
}

export const NOISE_LABELS: Readonly<Record<NoiseColor, { label: string; note: string }>> = {
  white: { label: 'White noise', note: 'Flat spectrum' },
  pink: { label: 'Pink noise', note: '−3 dB per octave' },
};

// ---------------------------------------------------------------------------
// Log sweep

export const SWEEP_MIN_HZ = 20;
export const SWEEP_MAX_HZ = 20_000;
export const SWEEP_MIN_SEC = 1;
export const SWEEP_MAX_SEC = 120;

export interface SweepOptions {
  /** Start and end frequency in Hz (the sweep may go down as well as up). */
  from: number;
  to: number;
  seconds: number;
  loop: boolean;
}

/** Keep a sweep inside the generator range with a usable duration. */
export function clampSweep(sweep: SweepOptions): SweepOptions {
  const hz = (v: number, fallback: number) => (Number.isFinite(v) ? clamp(v, SWEEP_MIN_HZ, SWEEP_MAX_HZ) : fallback);
  return {
    from: hz(sweep.from, SWEEP_MIN_HZ),
    to: hz(sweep.to, SWEEP_MAX_HZ),
    seconds: Number.isFinite(sweep.seconds) ? clamp(sweep.seconds, SWEEP_MIN_SEC, SWEEP_MAX_SEC) : 10,
    loop: sweep.loop,
  };
}

export interface SweepPosition {
  hz: number;
  /** Seconds into the current pass (0 to `seconds`). */
  elapsed: number;
  /** A one-shot sweep has finished. */
  done: boolean;
}

/**
 * Where a sweep is `elapsed` seconds after it started. The frequency follows the
 * exponential curve that `exponentialRampToValueAtTime` draws: `from · (to/from)^(t/T)`.
 */
export function sweepPosition(elapsed: number, sweep: SweepOptions): SweepPosition {
  const { from, to, seconds, loop } = sweep;
  const t = Math.max(0, Number.isFinite(elapsed) ? elapsed : 0);
  const done = !loop && t >= seconds;
  const pass = done ? seconds : loop ? t % seconds : t;
  return { hz: from * Math.pow(to / from, pass / seconds), elapsed: pass, done };
}

/** How far ahead (s) a looping sweep keeps its ramps scheduled, and how often it tops up. */
export const SWEEP_HORIZON_SEC = 20;
export const SWEEP_REFILL_MS = 2000;

/**
 * Passes (0-based) that still have to be scheduled so the audio clock has ramps
 * up to `horizon`. A one-shot sweep has exactly one pass.
 */
export function sweepPassesToSchedule(startTime: number, seconds: number, loop: boolean, scheduled: number, horizon: number): number[] {
  const passes: number[] = [];
  const last = loop ? Math.floor((horizon - startTime) / seconds) : 0;
  for (let k = scheduled; k <= last; k++) passes.push(k);
  return passes;
}

/** `'20 Hz'`, `'1.5 kHz'`, `'20 kHz'`: compact frequency for sweep ranges. */
export function formatSweepHz(hz: number): string {
  if (hz < 1000) return `${Math.round(hz)} Hz`;
  return `${Number((hz / 1000).toFixed(2))} kHz`;
}
