import { describe, expect, it } from 'vitest';
import {
  BLACKMAN_SINE_CORRECTION_DB,
  FLOOR_DB,
  bandLevels,
  dominantPeak,
  levelAtFrequency,
  logBands,
  logFrequency,
  logPosition,
  mapBands,
  peakHold,
} from '../../src/dsp/fft';
import { harmonics, mix, noise, sine } from '../helpers/signals';
import { analyserSpectrum } from '../helpers/spectrum';

const SR = 48_000;
const N = 8192; // the Analyzer's fftSize
const binHz = SR / N;

/** Index of the band containing `hz`. */
const bandOf = (bands: ReturnType<typeof logBands>, hz: number) => bands.findIndex((b) => b.lowHz <= hz && hz < b.highHz);
const argmax = (a: ArrayLike<number>) => {
  let best = 0;
  for (let i = 1; i < a.length; i++) if (a[i]! > a[best]!) best = i;
  return best;
};

describe('logBands', () => {
  it('covers 20 Hz–20 kHz with the standard 31 third-octave bands', () => {
    const bands = logBands(20, 20_000, 3);
    expect(bands).toHaveLength(31);
    expect(bands[0]!.centerHz).toBeCloseTo(19.69, 2); // nominal "20 Hz"
    expect(bands.at(-1)!.centerHz).toBeCloseTo(20_159, 0); // nominal "20 kHz"
    expect(bands[0]!.lowHz).toBeLessThanOrEqual(20);
    expect(bands.at(-1)!.highHz).toBeGreaterThanOrEqual(20_000);
  });

  it('puts 1 kHz on a band centre at every resolution', () => {
    for (const n of [1, 3, 6, 12, 24]) {
      const bands = logBands(20, 20_000, n);
      expect(bands.some((b) => Math.abs(b.centerHz - 1000) < 1e-9)).toBe(true);
      // Ten octaves (plus the half bands at each end).
      expect(bands.length).toBeGreaterThanOrEqual(Math.floor(10 * n));
      expect(bands.length).toBeLessThanOrEqual(Math.ceil(10 * n) + 2);
    }
  });

  it('tiles the range: contiguous, log-spaced, each band a 1/n octave wide', () => {
    const n = 12;
    const bands = logBands(20, 20_000, n);
    for (let i = 0; i < bands.length; i++) {
      const b = bands[i]!;
      expect(Math.log2(b.highHz / b.lowHz)).toBeCloseTo(1 / n, 10);
      expect(Math.sqrt(b.lowHz * b.highHz)).toBeCloseTo(b.centerHz, 8);
      if (i > 0) expect(b.lowHz).toBeCloseTo(bands[i - 1]!.highHz, 8);
    }
  });

  it('rejects bad ranges', () => {
    expect(() => logBands(0, 20_000, 3)).toThrow(RangeError);
    expect(() => logBands(200, 100, 3)).toThrow(RangeError);
    expect(() => logBands(20, 20_000, 0)).toThrow(RangeError);
  });
});

describe('mapBands', () => {
  it('assigns every bin between the first and last band edge to exactly one band', () => {
    const bands = logBands(20, 20_000, 6);
    const map = mapBands(bands, SR, N);
    expect(map.binCount).toBe(N / 2);
    for (let i = 1; i < bands.length; i++) expect(map.start[i]).toBe(map.end[i - 1]);
    for (let i = 0; i < bands.length; i++) {
      for (let k = map.start[i]!; k < map.end[i]!; k++) {
        expect(k * binHz).toBeGreaterThanOrEqual(bands[i]!.lowHz);
        expect(k * binHz).toBeLessThan(bands[i]!.highHz);
      }
    }
  });

  it('leaves low bands narrower than a bin empty (they are interpolated)', () => {
    const map = mapBands(logBands(20, 20_000, 24), SR, N);
    expect(map.end[0]! - map.start[0]!).toBe(0);
    expect(map.centerBin[0]).toBeCloseTo(20 / binHz, 0);
  });
});

describe('bandLevels', () => {
  const bands = logBands(20, 20_000, 3);
  const map = mapBands(bands, SR, N);

  it('a 1 kHz sine lands in the 1 kHz band', () => {
    const spectrum = analyserSpectrum(sine(1000, SR, N, 0.5));
    for (const mode of ['max', 'average'] as const) {
      const levels = bandLevels(spectrum, map, mode);
      const loudest = argmax(levels);
      expect(bands[loudest]!.centerHz).toBeCloseTo(1000, 6);
      expect(loudest).toBe(bandOf(bands, 1000));
    }
  });

  it('separates tones in different bands at fine resolution', () => {
    const fine = logBands(20, 20_000, 12);
    const fineMap = mapBands(fine, SR, N);
    const levels = bandLevels(analyserSpectrum(mix(sine(440, SR, N, 0.5), sine(3000, SR, N, 0.05))), fineMap);
    const a = bandOf(fine, 440);
    const b = bandOf(fine, 3000);
    // Each tone's band stands well above its neighbours two bands away.
    expect(levels[a]! - levels[a + 2]!).toBeGreaterThan(30);
    expect(levels[b]! - levels[b + 2]!).toBeGreaterThan(30);
    // −20 dB amplitude ratio between the tones.
    expect(levels[a]! - levels[b]!).toBeCloseTo(20, 0);
  });

  it('max reads the sine level (corrected to a full-scale sine) regardless of band width', () => {
    const spectrum = analyserSpectrum(sine(1000, SR, N, 0.5)).map((v) => v + BLACKMAN_SINE_CORRECTION_DB);
    const levels = bandLevels(spectrum, map, 'max');
    // 0.5 amplitude = −6 dB; up to ~1.1 dB Blackman scalloping loss between bins.
    expect(levels[bandOf(bands, 1000)]).toBeGreaterThan(-6.02 - 1.2);
    expect(levels[bandOf(bands, 1000)]).toBeLessThan(-6.02 + 0.1);
  });

  it('average reads wider bands of white noise higher, max does not drop below average', () => {
    const spectrum = analyserSpectrum(noise(N, 0.5));
    const avg = bandLevels(spectrum, map, 'average');
    const max = bandLevels(spectrum, map, 'max');
    for (let i = 0; i < bands.length; i++) expect(max[i]!).toBeGreaterThanOrEqual(avg[i]! - 1e-3);
    // White noise is flat per bin, so the per-bin average is roughly the same in every band that holds many bins.
    const hi = avg.slice(bandOf(bands, 2000), bandOf(bands, 16_000));
    expect(Math.max(...hi) - Math.min(...hi)).toBeLessThan(3);
  });

  it('interpolates bands that hold no bin and floors silence', () => {
    const fine = logBands(20, 20_000, 24);
    const fineMap = mapBands(fine, SR, N);
    const spectrum = new Float32Array(N / 2).fill(-Infinity);
    const silent = bandLevels(spectrum, fineMap);
    expect([...silent].every((v) => v === FLOOR_DB)).toBe(true);

    // A linear ramp in dB across bins is reproduced at the band centres.
    for (let k = 0; k < spectrum.length; k++) spectrum[k] = -100 + k * 0.01;
    const levels = bandLevels(spectrum, fineMap);
    expect(fineMap.end[0]! - fineMap.start[0]!).toBe(0);
    expect(levels[0]).toBeCloseTo(-100 + fineMap.centerBin[0]! * 0.01, 4);
  });

  it('reuses the output buffer', () => {
    const out = new Float32Array(bands.length);
    expect(bandLevels(analyserSpectrum(sine(1000, SR, N)), map, 'max', out)).toBe(out);
  });
});

describe('peakHold', () => {
  it('tracks the louder of the current level and the decayed peak', () => {
    const peaks = peakHold(new Float32Array([-50, -50]), new Float32Array([-10, -80]), 1);
    expect([...peaks]).toEqual([-10, -51]);
  });

  it('decays at the configured rate', () => {
    const peaks = new Float32Array([0]);
    const quiet = new Float32Array([-120]);
    const rateDbPerSecond = 12;
    const dt = 1 / 60;
    for (let frame = 1; frame <= 60; frame++) {
      peakHold(peaks, quiet, rateDbPerSecond * dt, peaks);
      expect(peaks[0]).toBeCloseTo(-rateDbPerSecond * dt * frame, 4);
    }
    expect(peaks[0]).toBeCloseTo(-12, 4); // one second at 12 dB/s
  });

  it('never falls below the current level', () => {
    const peaks = new Float32Array([0]);
    for (let i = 0; i < 100; i++) peakHold(peaks, new Float32Array([-30]), 1, peaks);
    expect(peaks[0]).toBe(-30);
  });

  it('holds a spectral peak where the tone was and lets it fall after the tone stops', () => {
    const bands = logBands(20, 20_000, 6);
    const map = mapBands(bands, SR, N);
    const tone = bandLevels(analyserSpectrum(sine(1000, SR, N, 0.5)), map);
    const quiet = bandLevels(analyserSpectrum(noise(N, 1e-4)), map);
    const peaks = new Float32Array(bands.length).fill(FLOOR_DB);
    peakHold(peaks, tone, 0, peaks);
    for (let i = 0; i < 30; i++) peakHold(peaks, quiet, 0.5, peaks);
    const b = bandOf(bands, 1000);
    expect(peaks[b]).toBeCloseTo(tone[b]! - 15, 3);
    expect(argmax(peaks)).toBe(b);
  });
});

describe('dominantPeak', () => {
  it('finds a sine between bins to within a fraction of a hertz', () => {
    for (const hz of [55, 82.41, 440, 1000, 1234.5, 3520, 9876.5, 15_000]) {
      const peak = dominantPeak(analyserSpectrum(sine(hz, SR, N, 0.3)), SR)!;
      expect(Math.abs(peak.hz - hz)).toBeLessThan(0.1 * binHz); // < 0.6 Hz
    }
  });

  it('is accurate halfway between bins, the worst case', () => {
    const hz = 200.5 * binHz;
    const peak = dominantPeak(analyserSpectrum(sine(hz, SR, N)), SR)!;
    expect(Math.abs(peak.hz - hz)).toBeLessThan(0.1 * binHz);
    // The interpolated level recovers most of the 1.1 dB scalloping loss.
    expect(peak.db + BLACKMAN_SINE_CORRECTION_DB).toBeCloseTo(0, 0);
  });

  it('picks the strongest partial of a harmonic tone', () => {
    const peak = dominantPeak(analyserSpectrum(harmonics(220, [0.3, 1, 0.5], SR, N)), SR)!;
    expect(peak.hz).toBeCloseTo(440, 0);
  });

  it('works with a noisy input and a 44.1 kHz context', () => {
    const sr = 44_100;
    const peak = dominantPeak(analyserSpectrum(mix(sine(2000, sr, N, 0.2), noise(N, 0.05))), sr)!;
    expect(Math.abs(peak.hz - 2000)).toBeLessThan(1);
  });

  it('respects the frequency range and threshold', () => {
    const spectrum = analyserSpectrum(mix(sine(30, SR, N, 1), sine(5000, SR, N, 0.1)));
    expect(dominantPeak(spectrum, SR)!.hz).toBeCloseTo(30, 0);
    expect(dominantPeak(spectrum, SR, 100)!.hz).toBeCloseTo(5000, 0);
    expect(dominantPeak(spectrum, SR, 20, 20_000, 0)).toBeNull();
    expect(dominantPeak(new Float32Array(N / 2).fill(-Infinity), SR)).toBeNull();
  });

  it('ignores the skirt of louder energy below the range (no peak pinned to the range edge)', () => {
    // Strong 8 Hz rumble whose skirt is still falling at 20 Hz, plus a quieter 1 kHz tone.
    const spectrum = analyserSpectrum(mix(sine(8, SR, N, 1), sine(1000, SR, N, 0.005)));
    const lo = Math.ceil(20 / binHz);
    expect(spectrum[lo]!).toBeGreaterThan(spectrum[Math.round(1000 / binHz)]!);
    const peak = dominantPeak(spectrum, SR)!;
    expect(Math.abs(peak.hz - 1000)).toBeLessThan(0.5);
  });

  it('always reports a positive frequency inside the range', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const peak = dominantPeak(analyserSpectrum(noise(N, 0.5, seed)), SR)!;
      expect(peak.hz).toBeGreaterThanOrEqual(20 - binHz / 2);
      expect(peak.hz).toBeLessThanOrEqual(20_000 + binHz / 2);
    }
  });

  it('writes into the given result object', () => {
    const out = { hz: 0, db: 0 };
    expect(dominantPeak(analyserSpectrum(sine(1000, SR, N)), SR, 20, 20_000, -Infinity, out)).toBe(out);
    expect(out.hz).toBeCloseTo(1000, 0);
  });
});

describe('log axis helpers', () => {
  it('round-trips positions and frequencies', () => {
    expect(logPosition(20, 20, 20_000)).toBe(0);
    expect(logPosition(20_000, 20, 20_000)).toBeCloseTo(1, 12);
    expect(logPosition(632.46, 20, 20_000)).toBeCloseTo(0.5, 4); // geometric mean
    for (const p of [0, 0.1, 0.5, 0.9, 1]) expect(logPosition(logFrequency(p, 20, 20_000), 20, 20_000)).toBeCloseTo(p, 12);
  });

  it('reads levels between band centres', () => {
    const bands = logBands(20, 20_000, 3);
    const levels = new Float32Array(bands.length).map((_, i) => -i);
    const i = bandOf(bands, 1000);
    expect(levelAtFrequency(levels, bands, 1000)).toBeCloseTo(-i, 5);
    expect(levelAtFrequency(levels, bands, Math.sqrt(bands[i]!.centerHz * bands[i + 1]!.centerHz))).toBeCloseTo(-i - 0.5, 5);
    expect(levelAtFrequency(levels, bands, 1)).toBeCloseTo(0, 9);
    expect(levelAtFrequency(levels, bands, 1e6)).toBe(-(bands.length - 1));
  });
});
