import { describe, expect, it } from 'vitest';
import { harmonics, mix, noise, rms, sine } from './signals';

describe('signal helpers', () => {
  it('sine has RMS of amplitude / √2', () => {
    expect(rms(sine(440, 48000, 48000, 0.5))).toBeCloseTo(0.5 / Math.SQRT2, 4);
  });

  it('noise is deterministic per seed and bounded', () => {
    const a = noise(1024, 0.1, 42);
    expect(noise(1024, 0.1, 42)).toEqual(a);
    expect(noise(1024, 0.1, 7)).not.toEqual(a);
    expect(Math.max(...a.map(Math.abs))).toBeLessThanOrEqual(0.1);
  });

  it('harmonics and mix sum sample-wise', () => {
    const h = harmonics(100, [1, 0.5], 8000, 800);
    const m = mix(sine(100, 8000, 800), sine(200, 8000, 800, 0.5));
    h.forEach((v, i) => expect(v).toBeCloseTo(m[i]!, 6));
  });
});
