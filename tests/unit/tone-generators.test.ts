import { describe, expect, it } from 'vitest';
import {
  clampSweep,
  createRandom,
  formatSweepHz,
  generateNoise,
  NOISE_RMS,
  pinkFilter,
  pinkResponseDb,
  sweepPassesToSchedule,
  sweepPosition,
  type SweepOptions,
} from '../../src/tabs/Tone/generators';
import { rms } from '../helpers/signals';
import { fft } from '../helpers/spectrum';

const SR = 48_000;
const SEG = 4096;

/** Welch power spectrum (Hann, 50% overlap), one value per bin. */
function welch(x: Float32Array): Float64Array {
  const psd = new Float64Array(SEG / 2);
  const win = Float64Array.from({ length: SEG }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / SEG));
  let count = 0;
  for (let start = 0; start + SEG <= x.length; start += SEG / 2) {
    const re = new Float64Array(SEG);
    const im = new Float64Array(SEG);
    for (let i = 0; i < SEG; i++) re[i] = x[start + i]! * win[i]!;
    fft(re, im);
    for (let k = 0; k < SEG / 2; k++) psd[k]! += re[k]! ** 2 + im[k]! ** 2;
    count++;
  }
  return psd.map((v) => v / count);
}

/** Mean power per bin (dB) in each octave band [f, 2f) for f = lo, 2·lo, ... */
function octaveDensityDb(psd: Float64Array, lo: number, octaves: number): number[] {
  const out: number[] = [];
  for (let o = 0; o < octaves; o++) {
    const a = Math.ceil(((lo * 2 ** o) / SR) * SEG);
    const b = Math.ceil(((lo * 2 ** (o + 1)) / SR) * SEG);
    let sum = 0;
    for (let k = a; k < b; k++) sum += psd[k]!;
    out.push(10 * Math.log10(sum / (b - a)));
  }
  return out;
}

/** Least-squares slope of values against their index. */
function slope(values: number[]): number {
  const n = values.length;
  const mx = (n - 1) / 2;
  const my = values.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let den = 0;
  values.forEach((v, i) => {
    num += (i - mx) * (v - my);
    den += (i - mx) ** 2;
  });
  return num / den;
}

const N = SR * 4;

describe('noise buffers', () => {
  const white = generateNoise('white', N, 1);
  const pink = generateNoise('pink', N, 1);

  it('are deterministic for a seed and different across seeds', () => {
    expect(generateNoise('pink', 1000, 7)).toEqual(generateNoise('pink', 1000, 7));
    expect(generateNoise('pink', 1000, 7)).not.toEqual(generateNoise('pink', 1000, 8));
    const r = createRandom(3);
    const v = Array.from({ length: 1000 }, r);
    expect(Math.min(...v)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...v)).toBeLessThan(1);
  });

  it('have the same RMS for white and pink, no DC and stay within full scale', () => {
    for (const buf of [white, pink]) {
      expect(buf).toHaveLength(N);
      expect(rms(buf)).toBeCloseTo(NOISE_RMS, 2);
      let mean = 0;
      let peak = 0;
      for (const v of buf) {
        mean += v;
        peak = Math.max(peak, Math.abs(v));
      }
      expect(Math.abs(mean / buf.length)).toBeLessThan(1e-4);
      expect(peak).toBeLessThanOrEqual(1);
      expect(buf.every(Number.isFinite)).toBe(true);
    }
  });

  it('white noise is flat: the same power per bin in every octave', () => {
    const bands = octaveDensityDb(welch(white), 125, 7); // 125 Hz to 16 kHz
    expect(Math.abs(slope(bands))).toBeLessThan(0.15);
    for (const b of bands) expect(Math.abs(b - bands[0]!)).toBeLessThan(0.6);
  });

  it('pink noise falls by 3 dB per octave (equal power per octave)', () => {
    const bands = octaveDensityDb(welch(pink), 125, 7);
    expect(slope(bands)).toBeGreaterThan(-3.3);
    expect(slope(bands)).toBeLessThan(-2.7);
    bands.forEach((b, i) => expect(Math.abs(b - bands[0]! + 3 * i)).toBeLessThan(1));
  });
});

describe('pink filter coefficients', () => {
  it('have a theoretical response within 0.6 dB of -3 dB/octave from 20 Hz to 16 kHz', () => {
    const ref = pinkResponseDb(1000, SR);
    for (let hz = 20; hz <= 16_000; hz *= 2 ** 0.5) {
      const expected = ref - 3.0103 * Math.log2(hz / 1000);
      expect(Math.abs(pinkResponseDb(hz, SR) - expected)).toBeLessThan(0.6);
    }
  });

  it('agree with what the filter does to a signal', () => {
    // A unit-amplitude sine through the filter comes out with the predicted gain.
    const hz = 1000;
    const x = Float32Array.from({ length: SR }, (_, i) => Math.sin((2 * Math.PI * hz * i) / SR));
    const y = pinkFilter(x).subarray(SR / 2);
    const gainDb = 20 * Math.log10(rms(y) / (1 / Math.SQRT2));
    expect(gainDb).toBeCloseTo(pinkResponseDb(hz, SR), 1);
  });
});

describe('log sweep timing', () => {
  const sweep: SweepOptions = { from: 20, to: 20_000, seconds: 10, loop: false };

  it('is exponential: equal time per octave, hitting both ends', () => {
    expect(sweepPosition(0, sweep).hz).toBeCloseTo(20);
    expect(sweepPosition(5, sweep).hz).toBeCloseTo(Math.sqrt(20 * 20_000)); // geometric midpoint
    expect(sweepPosition(10, sweep).hz).toBeCloseTo(20_000);
    const octaves = Math.log2(1000);
    expect(sweepPosition(10 / octaves, sweep).hz).toBeCloseTo(40);
  });

  it('can sweep down', () => {
    const down = { ...sweep, from: 20_000, to: 20 };
    expect(sweepPosition(5, down).hz).toBeCloseTo(Math.sqrt(20 * 20_000));
  });

  it('ends a one-shot sweep and wraps a looping one', () => {
    expect(sweepPosition(9.9, sweep).done).toBe(false);
    expect(sweepPosition(10, sweep)).toMatchObject({ done: true, elapsed: 10 });
    expect(sweepPosition(99, sweep).hz).toBeCloseTo(20_000);
    const loop = { ...sweep, loop: true };
    expect(sweepPosition(12.5, loop)).toMatchObject({ done: false, elapsed: 2.5 });
    expect(sweepPosition(12.5, loop).hz).toBeCloseTo(sweepPosition(2.5, loop).hz);
    expect(sweepPosition(-1, sweep).hz).toBeCloseTo(20);
    expect(sweepPosition(Number.NaN, sweep).hz).toBeCloseTo(20);
  });

  it('clamps to the generator range and a usable duration', () => {
    expect(clampSweep({ from: 1, to: 1e6, seconds: 0, loop: true })).toEqual({ from: 20, to: 20_000, seconds: 1, loop: true });
    expect(clampSweep({ from: Number.NaN, to: Number.NaN, seconds: 1e6, loop: false })).toEqual({
      from: 20,
      to: 20_000,
      seconds: 120,
      loop: false,
    });
  });

  it('plans which passes to schedule ahead of the audio clock', () => {
    expect(sweepPassesToSchedule(0, 10, false, 0, 100)).toEqual([0]);
    expect(sweepPassesToSchedule(0, 10, false, 1, 100)).toEqual([]);
    expect(sweepPassesToSchedule(0, 10, true, 0, 25)).toEqual([0, 1, 2]);
    expect(sweepPassesToSchedule(0, 10, true, 3, 25)).toEqual([]);
    expect(sweepPassesToSchedule(0, 10, true, 3, 41)).toEqual([3, 4]);
    expect(sweepPassesToSchedule(5, 1, true, 0, 7)).toEqual([0, 1, 2]);
  });

  it('formats compact ranges', () => {
    expect(formatSweepHz(20)).toBe('20 Hz');
    expect(formatSweepHz(999.6)).toBe('1000 Hz');
    expect(formatSweepHz(1500)).toBe('1.5 kHz');
    expect(formatSweepHz(20_000)).toBe('20 kHz');
  });
});
