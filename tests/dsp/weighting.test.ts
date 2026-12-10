import { describe, expect, it } from 'vitest';
import { BLACKMAN_SINE_CORRECTION_DB } from '../../src/dsp/fft';
import { toDb } from '../../src/dsp/level';
import { aWeightPowerGains, aWeightingDb, spectrumLevelDb } from '../../src/dsp/weighting';
import { noise, rms, sine } from '../helpers/signals';
import { analyserSpectrum } from '../helpers/spectrum';

/** What the engine holds: AnalyserNode dB plus the Blackman correction. */
const engineSpectrum = (signal: Float32Array) => analyserSpectrum(signal).map((v) => v + BLACKMAN_SINE_CORRECTION_DB);

describe('A-weighting curve (IEC 61672-1)', () => {
  it('matches the standard table values', () => {
    const table: [number, number][] = [
      [31.5, -39.4],
      [63, -26.2],
      [100, -19.1],
      [125, -16.1],
      [250, -8.6],
      [500, -3.2],
      [1000, 0],
      [2000, 1.2],
      [4000, 1.0],
      [8000, -1.1],
      [10_000, -2.5],
      [16_000, -6.6],
    ];
    // The standard tabulates rounded nominal values; the formula agrees within 0.15 dB.
    for (const [hz, db] of table) expect(Math.abs(aWeightingDb(hz) - db), `${hz} Hz`).toBeLessThan(0.15);
  });

  it('is exactly 0 dB at 1 kHz and −Infinity at DC', () => {
    expect(Math.abs(aWeightingDb(1000))).toBeLessThan(0.001);
    expect(aWeightingDb(0)).toBe(-Infinity);
  });

  it('builds per-bin linear power gains, zero at DC', () => {
    const g = aWeightPowerGains(4096, 48_000);
    expect(g).toHaveLength(4096);
    expect(g[0]).toBe(0);
    const bin1k = Math.round(1000 / (24_000 / 4096));
    expect(10 * Math.log10(g[bin1k]!)).toBeCloseTo(0, 1);
    const bin100 = Math.round(100 / (24_000 / 4096));
    expect(10 * Math.log10(g[bin100]!)).toBeCloseTo(-19.1, 0);
  });
});

describe('spectrumLevelDb', () => {
  const sr = 48_000;
  const n = 8192;
  const gains = aWeightPowerGains(n / 2, sr);

  it('reads the RMS level of a sine, whatever its bin alignment', () => {
    for (const hz of [1000, 1003.7, 997.2, 3150]) {
      const s = sine(hz, sr, n, 0.5);
      expect(spectrumLevelDb(engineSpectrum(s), null), `${hz} Hz`).toBeCloseTo(toDb(rms(s)), 0);
    }
  });

  it('reads the RMS level of white noise', () => {
    const s = noise(n, 0.3, 5);
    expect(Math.abs(spectrumLevelDb(engineSpectrum(s), null) - toDb(rms(s)))).toBeLessThan(0.7);
  });

  it('A-weighted: 1 kHz unchanged, 100 Hz −19.1 dB, 10 kHz −2.5 dB', () => {
    const level = (hz: number) => spectrumLevelDb(engineSpectrum(sine(hz, sr, n, 0.5)), gains);
    const ref = toDb(0.5 / Math.SQRT2);
    expect(level(1000)).toBeCloseTo(ref, 0);
    expect(level(100) - ref).toBeCloseTo(-19.1, 0);
    expect(level(10_000) - ref).toBeCloseTo(-2.5, 0);
  });

  it('reads the floor for silence', () => {
    expect(spectrumLevelDb(new Float32Array(n / 2).fill(-Infinity), gains, -100)).toBe(-100);
    expect(spectrumLevelDb(new Float32Array(n / 2).fill(-200), null, -100)).toBe(-100);
  });
});
