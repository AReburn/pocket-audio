/**
 * Spectrum helpers for the analyzer (#27, #29).
 *
 * Input is the dB magnitude spectrum an `AnalyserNode` produces with
 * `getFloatFrequencyData()`: `fftSize / 2` bins, bin `k` centred on
 * `k * sampleRate / fftSize` Hz, already Blackman-windowed by the node.
 * Nothing here windows again.
 *
 * Pure functions with no DOM or Web Audio dependency. The per-frame functions
 * take an optional `out` argument so the display loop can reuse buffers and
 * allocate nothing.
 */

export interface LogBand {
  lowHz: number;
  highHz: number;
  centerHz: number;
}

/** Band centres are `REFERENCE_HZ * 2^(k / bandsPerOctave)`, so 1 kHz is always a band centre (as in IEC 61260). */
export const REFERENCE_HZ = 1000;

/**
 * Offset that turns AnalyserNode dB into dB relative to a full-scale sine.
 * The node scales the FFT by 1/N and uses a Blackman window (coherent gain
 * 0.42), so a sine of amplitude 1 centred on a bin reads 20·log10(0.42 / 2)
 * ≈ −13.6 dB. Adding this makes it read 0 dB.
 */
export const BLACKMAN_SINE_CORRECTION_DB = 20 * Math.log10(2 / 0.42);

/**
 * Log-spaced bands covering minHz–maxHz, `bandsPerOctave` per octave, with
 * centres on the 1 kHz grid. A band is included when its centre lies within
 * half a band of the range, so the ends of the range are always covered.
 * Each band spans its centre ± half a band (edges are geometric means of
 * neighbouring centres), so bands tile the range with no gaps.
 */
export function logBands(minHz: number, maxHz: number, bandsPerOctave: number): LogBand[] {
  if (!(minHz > 0 && maxHz > minHz && Number.isFinite(maxHz))) {
    throw new RangeError(`Need 0 < minHz < maxHz, got ${minHz}–${maxHz}`);
  }
  if (!(bandsPerOctave > 0 && Number.isFinite(bandsPerOctave))) {
    throw new RangeError(`bandsPerOctave must be positive, got ${bandsPerOctave}`);
  }
  const half = 2 ** (1 / (2 * bandsPerOctave));
  const first = Math.ceil(bandsPerOctave * Math.log2(minHz / half / REFERENCE_HZ) - 1e-9);
  const last = Math.floor(bandsPerOctave * Math.log2((maxHz * half) / REFERENCE_HZ) + 1e-9);
  const bands: LogBand[] = [];
  for (let k = first; k <= last; k++) {
    const centerHz = REFERENCE_HZ * 2 ** (k / bandsPerOctave);
    bands.push({ lowHz: centerHz / half, highHz: centerHz * half, centerHz });
  }
  return bands;
}

/** Precomputed bin ranges for mapping an FFT spectrum onto bands. Build once per band layout. */
export interface BandMap {
  readonly bands: readonly LogBand[];
  /** First bin in each band (inclusive). */
  readonly start: Int32Array;
  /** One past the last bin in each band; `end <= start` means the band holds no bin. */
  readonly end: Int32Array;
  /** Fractional bin index of each band centre, for bands narrower than a bin. */
  readonly centerBin: Float64Array;
  /** Number of bins in the spectrum (`fftSize / 2`). */
  readonly binCount: number;
}

/** Work out which bins of a `fftSize` FFT at `sampleRate` fall into each band. Bin k is at k·sampleRate/fftSize Hz. */
export function mapBands(bands: readonly LogBand[], sampleRate: number, fftSize: number): BandMap {
  const binCount = fftSize / 2;
  const binHz = sampleRate / fftSize;
  const n = bands.length;
  const start = new Int32Array(n);
  const end = new Int32Array(n);
  const centerBin = new Float64Array(n);
  bands.forEach((b, i) => {
    // Bin k belongs to the band when lowHz <= k·binHz < highHz. DC (bin 0) is never used.
    start[i] = Math.min(binCount, Math.max(1, Math.ceil(b.lowHz / binHz)));
    end[i] = Math.min(binCount, Math.max(1, Math.ceil(b.highHz / binHz)));
    centerBin[i] = b.centerHz / binHz;
  });
  return { bands, start, end, centerBin, binCount };
}

/** How bins in one band combine: the loudest bin, or the mean power. */
export type BandMode = 'max' | 'average';

/** Default floor for silent or missing data, in dB. AnalyserNode reports silence as −Infinity. */
export const FLOOR_DB = -200;

const finite = (v: number, floor: number) => (v > floor ? v : floor); // NaN and −Infinity → floor

/**
 * Level of each band in dB from a dB spectrum. `'max'` keeps the loudest bin
 * (peaks stay visible however wide the band); `'average'` takes the mean
 * power. Bands narrower than one bin (low frequencies) are interpolated
 * linearly in dB between the two bins around the band centre. Values never
 * go below `floorDb`, so −Infinity from a silent input stays drawable.
 */
export function bandLevels(
  spectrumDb: ArrayLike<number>,
  map: BandMap,
  mode: BandMode = 'max',
  out: Float32Array = new Float32Array(map.start.length),
  floorDb = FLOOR_DB,
): Float32Array {
  const last = Math.min(map.binCount, spectrumDb.length) - 1;
  for (let i = 0; i < map.start.length; i++) {
    const s = map.start[i]!;
    const e = Math.min(map.end[i]!, last + 1);
    let v: number;
    if (e > s) {
      if (mode === 'max') {
        v = -Infinity;
        for (let k = s; k < e; k++) if (spectrumDb[k]! > v) v = spectrumDb[k]!;
      } else {
        let sum = 0;
        for (let k = s; k < e; k++) sum += 10 ** (spectrumDb[k]! / 10);
        v = 10 * Math.log10(sum / (e - s));
      }
    } else {
      const c = Math.min(Math.max(map.centerBin[i]!, 0), last);
      const k = Math.min(Math.floor(c), last - 1);
      const t = c - k;
      const a = finite(spectrumDb[k]!, floorDb);
      const b = finite(spectrumDb[k + 1]!, floorDb);
      v = a + (b - a) * t;
    }
    out[i] = finite(v, floorDb);
  }
  return out;
}

/**
 * Decaying peak hold. Each peak falls by `decayDb` per call but never below
 * the current level, which replaces it when louder. For a frame-rate
 * independent fall, pass `rateDbPerSecond * dtSeconds`. Writing into `prev`
 * (`out = prev`) updates the peaks in place.
 */
export function peakHold(
  prev: Float32Array,
  current: Float32Array,
  decayDb: number,
  out: Float32Array = new Float32Array(current.length),
): Float32Array {
  for (let i = 0; i < current.length; i++) {
    const fallen = (prev[i] ?? -Infinity) - decayDb;
    const now = current[i]!;
    out[i] = now > fallen ? now : fallen;
  }
  return out;
}

export interface SpectralPeak {
  /** Interpolated frequency in Hz. */
  hz: number;
  /** Interpolated level in dB (same reference as the input). */
  db: number;
}

/**
 * The strongest spectral peak (a bin at least as loud as both neighbours)
 * between minHz and maxHz, refined by fitting a parabola to it and its two
 * neighbours in dB (exact for a Gaussian peak, and within a few hundredths of
 * a bin for the Blackman window). Only local maxima count, so the skirt of a
 * louder tone or rumble just outside the range is never reported as a peak at
 * the range edge. Returns null when no peak is above `thresholdDb`.
 * `spectrumDb` has `fftSize / 2` bins.
 */
export function dominantPeak(
  spectrumDb: ArrayLike<number>,
  sampleRate: number,
  minHz = 20,
  maxHz = 20_000,
  thresholdDb = -Infinity,
  out: SpectralPeak = { hz: 0, db: -Infinity },
): SpectralPeak | null {
  const n = spectrumDb.length;
  const binHz = sampleRate / (2 * n);
  const lo = Math.max(1, Math.ceil(minHz / binHz));
  const hi = Math.min(n - 2, Math.floor(maxHz / binHz));
  let best = -1;
  let bestDb = thresholdDb;
  for (let k = lo; k <= hi; k++) {
    const v = spectrumDb[k]!;
    if (v > bestDb && v >= spectrumDb[k - 1]! && v >= spectrumDb[k + 1]!) {
      bestDb = v;
      best = k;
    }
  }
  if (best < 0) return null;
  const a = spectrumDb[best - 1]!;
  const c = spectrumDb[best + 1]!;
  const denom = a - 2 * bestDb + c;
  let offset = 0;
  let db = bestDb;
  if (Number.isFinite(a) && Number.isFinite(c) && denom < 0) {
    offset = (0.5 * (a - c)) / denom; // within ±0.5 because bestDb >= a, c
    db = bestDb - 0.25 * (a - c) * offset;
  }
  out.hz = (best + offset) * binHz;
  out.db = db;
  return out;
}

/** Position 0..1 of `hz` on a log axis from minHz to maxHz. */
export function logPosition(hz: number, minHz: number, maxHz: number): number {
  return Math.log(hz / minHz) / Math.log(maxHz / minHz);
}

/** Frequency at position 0..1 on a log axis from minHz to maxHz. Inverse of `logPosition`. */
export function logFrequency(position: number, minHz: number, maxHz: number): number {
  return minHz * (maxHz / minHz) ** position;
}

/**
 * Level at `hz` read from band levels, interpolating linearly in log frequency
 * between band centres (the same curve the spectrum display draws). Clamps to
 * the first and last band outside their centres.
 */
export function levelAtFrequency(levels: ArrayLike<number>, bands: readonly LogBand[], hz: number): number {
  const n = Math.min(levels.length, bands.length);
  if (n === 0) return NaN;
  if (n === 1 || hz <= bands[0]!.centerHz) return levels[0]!;
  if (hz >= bands[n - 1]!.centerHz) return levels[n - 1]!;
  // Bands are evenly spaced in log frequency.
  const step = Math.log(bands[1]!.centerHz / bands[0]!.centerHz);
  const x = Math.log(hz / bands[0]!.centerHz) / step;
  const i = Math.min(Math.floor(x), n - 2);
  const t = x - i;
  return levels[i]! + (levels[i + 1]! - levels[i]!) * t;
}
