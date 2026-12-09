import { describe, expect, it } from 'vitest';
import { sine } from './signals';
import { analyserSpectrum, blackman, fft } from './spectrum';

/** Direct O(N²) DFT, the reference for the FFT. */
function dft(x: Float64Array): { re: Float64Array; im: Float64Array } {
  const n = x.length;
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    for (let t = 0; t < n; t++) {
      re[k]! += x[t]! * Math.cos((-2 * Math.PI * k * t) / n);
      im[k]! += x[t]! * Math.sin((-2 * Math.PI * k * t) / n);
    }
  }
  return { re, im };
}

describe('test spectrum helper', () => {
  it('FFT matches a direct DFT', () => {
    const x = Float64Array.from({ length: 64 }, (_, i) => Math.sin(i * 0.7) + 0.3 * Math.cos(i * 2.1) + (i % 5) * 0.1);
    const ref = dft(x);
    const re = Float64Array.from(x);
    const im = new Float64Array(64);
    fft(re, im);
    for (let k = 0; k < 64; k++) {
      expect(re[k]).toBeCloseTo(ref.re[k]!, 9);
      expect(im[k]).toBeCloseTo(ref.im[k]!, 9);
    }
  });

  it('Blackman window has the AnalyserNode coefficients', () => {
    const w = blackman(8);
    expect(w[0]).toBeCloseTo(0, 12);
    expect(w[4]).toBeCloseTo(1, 12);
    expect(w.reduce((s, v) => s + v, 0) / 8).toBeCloseTo(0.42, 12);
  });

  it('a bin-centred unit sine reads 20·log10(0.42/2) dB, like AnalyserNode', () => {
    const n = 1024;
    const spectrum = analyserSpectrum(sine((64 * 48_000) / n, 48_000, n), n);
    expect(spectrum).toHaveLength(n / 2);
    expect(spectrum[64]).toBeCloseTo(20 * Math.log10(0.21), 4);
  });
});
