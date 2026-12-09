import { describe, expect, it } from 'vitest';
import { measureLevel, toDb } from '../../src/dsp/level';
import { noise, rms, sine } from '../helpers/signals';

describe('level meter math', () => {
  it('measures RMS and peak of a sine', () => {
    const s = sine(1000, 48_000, 48_000, 0.5);
    const level = measureLevel(s);
    expect(level.rms).toBeCloseTo(0.5 / Math.SQRT2, 4);
    expect(level.rms).toBeCloseTo(rms(s), 6);
    expect(level.peak).toBeCloseTo(0.5, 4);
    expect(toDb(level.peak)).toBeCloseTo(-6.02, 2);
    expect(toDb(level.rms)).toBeCloseTo(-9.03, 2);
  });

  it('peak reads the largest magnitude, including negative samples', () => {
    expect(measureLevel(new Float32Array([0.1, -0.8, 0.3])).peak).toBeCloseTo(0.8, 6);
    const n = noise(4096, 0.25);
    expect(measureLevel(n).peak).toBeLessThanOrEqual(0.25);
  });

  it('floors silence instead of returning −Infinity', () => {
    const silent = measureLevel(new Float32Array(128));
    expect(silent).toEqual({ rms: 0, peak: 0 });
    expect(toDb(silent.rms)).toBe(-Infinity);
    expect(toDb(silent.rms, -100)).toBe(-100);
    expect(measureLevel(new Float32Array(0)).rms).toBe(0);
  });
});
