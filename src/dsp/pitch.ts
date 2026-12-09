/**
 * Monophonic pitch detection with the McLeod Pitch Method (#17).
 *
 * McLeod & Wyvill, "A Smarter Way to Find Pitch" (ICMC 2005):
 * 1. Normalized square difference function (NSDF)
 *        n(τ) = 2·r(τ) / m(τ),  r(τ) = Σ x[j]·x[j+τ],  m(τ) = Σ x[j]² + x[j+τ]²
 *    which is 1 at a lag where the signal repeats exactly and is bounded by ±1.
 *    r(τ) is computed with an FFT (Wiener–Khinchin), m(τ) incrementally.
 * 2. "Key maxima": the highest point of each positive lobe after the first
 *    negative-going zero crossing.
 * 3. The first key maximum that reaches `cutoff × highest key maximum` is the
 *    period. Taking the first one (not the highest) avoids octave-down errors;
 *    the cutoff skips the small lobes that strong upper harmonics produce
 *    (octave-up errors).
 * 4. Parabolic interpolation around that lag gives a sub-sample period and the
 *    clarity (the interpolated NSDF peak height).
 *
 * Pure (no DOM or Web Audio), allocation-free after the first call for a given
 * frame size, so it runs in the pitch AudioWorklet and in Vitest.
 */

export interface PitchResult {
  /** Detected fundamental in Hz, or null if no clear pitch in range. */
  frequency: number | null;
  /** 0..1 confidence (normalized autocorrelation peak). */
  clarity: number;
  /** RMS level of the frame (1 = full-scale sine × √2), after removing DC. */
  rms: number;
}

export interface PitchOptions {
  /** Lowest fundamental to report, in Hz (default 40). */
  minFrequency?: number;
  /** Highest fundamental to report, in Hz (default 2000). */
  maxFrequency?: number;
  /** McLeod's k: pick the first key maximum ≥ cutoff × the highest one (default 0.9). */
  cutoff?: number;
  /** Below this clarity `frequency` is null (default 0.5). Gate on clarity in the UI for stricter checks. */
  minClarity?: number;
}

export const DEFAULT_MIN_FREQUENCY = 40;
export const DEFAULT_MAX_FREQUENCY = 2000;
export const DEFAULT_CUTOFF = 0.9;
export const DEFAULT_MIN_CLARITY = 0.5;

/** The search range is widened by this ratio (~a semitone) so a note just outside the range, e.g. a flat low E1, still reads. */
const RANGE_MARGIN = 2 ** (1 / 12);

/**
 * Detect the fundamental frequency of `frame` (mono samples, any length that
 * holds at least two periods of the lowest note; 2048 at 48 kHz covers 40 Hz).
 */
export function detectPitch(frame: Float32Array, sampleRate: number, options: PitchOptions = {}): PitchResult {
  const {
    minFrequency = DEFAULT_MIN_FREQUENCY,
    maxFrequency = DEFAULT_MAX_FREQUENCY,
    cutoff = DEFAULT_CUTOFF,
    minClarity = DEFAULT_MIN_CLARITY,
  } = options;
  const size = frame.length;
  // Longest lag searched: the lowest period plus margin, but keep at least a quarter of the frame overlapping.
  const maxLag = Math.min(Math.ceil((sampleRate / minFrequency) * RANGE_MARGIN), Math.floor(size * 0.75));
  const minLag = sampleRate / (maxFrequency * RANGE_MARGIN);
  if (size < 4 || maxLag < 2 || !(sampleRate > 0)) return { frequency: null, clarity: 0, rms: 0 };

  const ws = workspace(size, maxLag + 2);
  const { x, re, im, nsdf } = ws;

  // Remove DC (mics often have an offset); it would bias the NSDF upwards and hide zero crossings.
  let mean = 0;
  for (let i = 0; i < size; i++) mean += frame[i]!;
  mean /= size;
  let energy = 0;
  for (let i = 0; i < size; i++) {
    const v = frame[i]! - mean;
    x[i] = v;
    energy += v * v;
  }
  const rms = Math.sqrt(energy / size);
  if (!(energy > 1e-12) || !Number.isFinite(energy)) return { frequency: null, clarity: 0, rms };

  // r(τ) for τ ≤ maxLag + 1 via |FFT|² → inverse FFT, zero-padded so the circular correlation doesn't wrap.
  re.fill(0);
  im.fill(0);
  re.set(x);
  fft(re, im, ws.plan);
  for (let k = 0; k < ws.plan.size; k++) {
    re[k] = re[k]! * re[k]! + im[k]! * im[k]!;
    im[k] = 0;
  }
  // The power spectrum is real and even, so a forward FFT equals the inverse up to the 1/N scale.
  fft(re, im, ws.plan);
  const scale = 1 / ws.plan.size;

  // n(τ) = 2 r(τ) / m(τ), with m(τ) updated incrementally.
  const last = maxLag + 1;
  let m = 2 * energy;
  for (let tau = 0; tau <= last; tau++) {
    if (tau > 0) m -= x[tau - 1]! * x[tau - 1]! + x[size - tau]! * x[size - tau]!;
    nsdf[tau] = m > 1e-12 ? (2 * re[tau]! * scale) / m : 0;
  }

  // Key maxima: one per positive lobe, starting after the first negative-going zero crossing.
  let tau = 1;
  while (tau <= maxLag && nsdf[tau]! > 0) tau++;
  let count = 0;
  let highest = 0;
  const peaks = ws.peaks;
  while (tau <= maxLag) {
    while (tau <= maxLag && nsdf[tau]! <= 0) tau++;
    if (tau > maxLag) break;
    let best = tau;
    while (tau <= maxLag && nsdf[tau]! > 0) {
      if (nsdf[tau]! > nsdf[best]!) best = tau;
      tau++;
    }
    // A lobe still rising at the end of the search range peaks outside it: ignore.
    if (best === maxLag && nsdf[last]! >= nsdf[best]!) break;
    peaks[count++] = best;
    if (nsdf[best]! > highest) highest = nsdf[best]!;
  }
  if (count === 0) return { frequency: null, clarity: 0, rms };

  const threshold = cutoff * highest;
  let pick = peaks[0]!;
  for (let i = 0; i < count; i++) {
    if (nsdf[peaks[i]!]! >= threshold) {
      pick = peaks[i]!;
      break;
    }
  }

  // Parabolic interpolation through the peak and its neighbours.
  const a = nsdf[pick - 1]!;
  const b = nsdf[pick]!;
  const c = nsdf[pick + 1]!;
  const curvature = a - 2 * b + c;
  const shift = curvature < 0 ? (0.5 * (a - c)) / curvature : 0;
  const period = pick + shift;
  const clarity = Math.min(1, Math.max(0, b - 0.25 * (a - c) * shift));

  if (period < minLag || clarity < minClarity) return { frequency: null, clarity, rms };
  return { frequency: sampleRate / period, clarity, rms };
}

// ---------------------------------------------------------------------------
// Scratch buffers and a radix-2 FFT, cached per frame size so steady-state calls don't allocate.

interface FftPlan {
  size: number;
  cos: Float64Array;
  sin: Float64Array;
  rev: Uint32Array;
}

interface Workspace {
  plan: FftPlan;
  x: Float64Array;
  re: Float64Array;
  im: Float64Array;
  nsdf: Float64Array;
  peaks: Int32Array;
}

const workspaces = new Map<string, Workspace>();

function workspace(size: number, lags: number): Workspace {
  const key = `${size}:${lags}`;
  let ws = workspaces.get(key);
  if (!ws) {
    // Zero padding to ≥ size + lags keeps the circular correlation exact for every lag we read.
    let n = 1;
    while (n < size + lags) n <<= 1;
    const plan = fftPlan(n);
    ws = {
      plan,
      x: new Float64Array(size),
      re: new Float64Array(n),
      im: new Float64Array(n),
      nsdf: new Float64Array(lags + 1),
      peaks: new Int32Array(lags + 1),
    };
    if (workspaces.size > 8) workspaces.clear();
    workspaces.set(key, ws);
  }
  return ws;
}

function fftPlan(size: number): FftPlan {
  const half = size >> 1;
  const cos = new Float64Array(half);
  const sin = new Float64Array(half);
  for (let i = 0; i < half; i++) {
    cos[i] = Math.cos((2 * Math.PI * i) / size);
    sin[i] = -Math.sin((2 * Math.PI * i) / size);
  }
  const bits = Math.log2(size);
  const rev = new Uint32Array(size);
  for (let i = 0; i < size; i++) {
    let r = 0;
    for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
    rev[i] = r;
  }
  return { size, cos, sin, rev };
}

/** In-place iterative radix-2 forward FFT. */
function fft(re: Float64Array, im: Float64Array, plan: FftPlan): void {
  const { size, cos, sin, rev } = plan;
  for (let i = 0; i < size; i++) {
    const j = rev[i]!;
    if (j > i) {
      const tr = re[i]!;
      re[i] = re[j]!;
      re[j] = tr;
      const ti = im[i]!;
      im[i] = im[j]!;
      im[j] = ti;
    }
  }
  for (let len = 2; len <= size; len <<= 1) {
    const half = len >> 1;
    const step = size / len;
    for (let start = 0; start < size; start += len) {
      for (let k = 0, t = 0; k < half; k++, t += step) {
        const wr = cos[t]!;
        const wi = sin[t]!;
        const p = start + k;
        const q = p + half;
        const xr = re[q]! * wr - im[q]! * wi;
        const xi = re[q]! * wi + im[q]! * wr;
        re[q] = re[p]! - xr;
        im[q] = im[p]! - xi;
        re[p] = re[p]! + xr;
        im[p] = im[p]! + xi;
      }
    }
  }
}
