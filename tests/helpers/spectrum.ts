/**
 * A pure stand-in for `AnalyserNode.getFloatFrequencyData()` so DSP tests can
 * build realistic spectra from `signals.ts` without Web Audio.
 *
 * Follows the Web Audio spec: Blackman window (α = 0.16), FFT scaled by 1/N,
 * magnitude in dB, `fftSize / 2` bins. No smoothing (smoothingTimeConstant 0).
 */

/** In-place iterative radix-2 FFT. `re.length` must be a power of two. */
export function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  if (n & (n - 1)) throw new RangeError(`FFT size must be a power of two, got ${n}`);
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j]!, re[i]!];
      [im[i], im[j]] = [im[j]!, im[i]!];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    for (let i = 0; i < n; i += len) {
      for (let k = 0; k < len / 2; k++) {
        const wr = Math.cos(ang * k);
        const wi = Math.sin(ang * k);
        const a = i + k;
        const b = a + len / 2;
        const xr = re[b]! * wr - im[b]! * wi;
        const xi = re[b]! * wi + im[b]! * wr;
        re[b] = re[a]! - xr;
        im[b] = im[a]! - xi;
        re[a] = re[a]! + xr;
        im[a] = im[a]! + xi;
      }
    }
  }
}

/** Blackman window as defined for AnalyserNode. */
export function blackman(n: number): Float64Array {
  const w = new Float64Array(n);
  const a0 = 0.42;
  const a1 = 0.5;
  const a2 = 0.08;
  for (let i = 0; i < n; i++) w[i] = a0 - a1 * Math.cos((2 * Math.PI * i) / n) + a2 * Math.cos((4 * Math.PI * i) / n);
  return w;
}

/** dB spectrum of the first `fftSize` samples, as `getFloatFrequencyData()` would return it. */
export function analyserSpectrum(signal: Float32Array, fftSize = signal.length): Float32Array {
  const re = new Float64Array(fftSize);
  const im = new Float64Array(fftSize);
  const w = blackman(fftSize);
  for (let i = 0; i < fftSize; i++) re[i] = (signal[i] ?? 0) * w[i]!;
  fft(re, im);
  const out = new Float32Array(fftSize / 2);
  for (let k = 0; k < fftSize / 2; k++) out[k] = 20 * Math.log10(Math.hypot(re[k]!, im[k]!) / fftSize);
  return out;
}
