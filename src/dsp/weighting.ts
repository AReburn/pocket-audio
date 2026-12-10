/**
 * A-weighting and an A-weighted level estimate (#32). Pure; no Web Audio.
 *
 * The weighting curve is IEC 61672-1:
 *   R(f) = 12194² f⁴ / ((f² + 20.6²) √((f² + 107.7²)(f² + 737.9²)) (f² + 12194²))
 *   A(f) = 20 log10 R(f) + 2.00 dB      (0 dB at 1 kHz)
 */

/** A-weighting gain in dB at `hz` (0 at 1 kHz, −19.1 at 100 Hz, −2.5 at 10 kHz); −Infinity at 0 Hz. */
export function aWeightingDb(hz: number): number {
  if (!(hz > 0)) return -Infinity;
  const f2 = hz * hz;
  const r =
    (12194 ** 2 * f2 * f2) /
    ((f2 + 20.6 ** 2) * Math.sqrt((f2 + 107.7 ** 2) * (f2 + 737.9 ** 2)) * (f2 + 12194 ** 2));
  return 20 * Math.log10(r) + 2;
}

/**
 * Noise-equivalent bandwidth of the AnalyserNode's Blackman window, in bins:
 * N·Σw² / (Σw)² = 0.3046 / 0.42². Converts summed bin powers to mean-square.
 */
export const BLACKMAN_ENBW_BINS = 0.3046 / 0.42 ** 2;

/**
 * Per-bin A-weighting as a linear power gain (10^(A/10)) for a spectrum of
 * `binCount` bins spanning 0 Hz to Nyquist. Pass `out` to reuse an array.
 */
export function aWeightPowerGains(
  binCount: number,
  sampleRate: number,
  out: Float32Array = new Float32Array(binCount),
): Float32Array {
  const binHz = sampleRate / 2 / binCount;
  for (let k = 0; k < binCount; k++) out[k] = k === 0 ? 0 : 10 ** (aWeightingDb(k * binHz) / 10);
  return out;
}

/**
 * Overall level of a spectrum in dB re full scale (a full-scale sine reads
 * −3.01 dB RMS), optionally weighted per bin by linear power `gains`.
 *
 * `spectrumDb` is what `engine.ts` holds: AnalyserNode bin magnitudes in dB
 * with the Blackman correction added, so a full-scale sine peaks at 0 dB.
 * Summing the bin powers and dividing by 2 × the window's ENBW gives the
 * signal's mean-square (checked against sines and noise in the tests).
 * Anything at or below `floorDb` (including silence) reads `floorDb`.
 */
export function spectrumLevelDb(
  spectrumDb: ArrayLike<number>,
  gains: ArrayLike<number> | null,
  floorDb = -100,
): number {
  const ln10over10 = Math.LN10 / 10;
  let sum = 0;
  for (let k = 0; k < spectrumDb.length; k++) {
    const g = gains ? gains[k]! : 1;
    if (g > 0) sum += g * Math.exp(spectrumDb[k]! * ln10over10);
  }
  const db = 10 * Math.log10(sum / (2 * BLACKMAN_ENBW_BINS));
  return db > floorDb ? db : floorDb;
}
