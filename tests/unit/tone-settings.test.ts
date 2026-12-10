import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, mergeWithDefaults } from '../../src/state/settings';

describe('tone signal settings (#26)', () => {
  it('default to a plain tone, a 10 s one-shot full-range sweep and pink noise', () => {
    expect(DEFAULT_SETTINGS.tone.signal).toBe('tone');
    expect(DEFAULT_SETTINGS.tone.sweep).toEqual({ from: 20, to: 20_000, seconds: 10, loop: false });
    expect(DEFAULT_SETTINGS.tone.noise).toBe('pink');
  });

  it('keep valid stored values', () => {
    const tone = { signal: 'sweep', noise: 'white', sweep: { from: 1000, to: 100, seconds: 30, loop: true } };
    expect(mergeWithDefaults({ tone }, DEFAULT_SETTINGS).tone).toEqual({ ...DEFAULT_SETTINGS.tone, ...tone });
  });

  it('replace invalid stored values with defaults, key by key', () => {
    const merged = mergeWithDefaults(
      { tone: { signal: 'chirp', noise: 'brown', sweep: { from: 5, to: 1e6, seconds: 0, loop: 'yes' } } },
      DEFAULT_SETTINGS,
    );
    expect(merged.tone).toEqual(DEFAULT_SETTINGS.tone);
    const partial = mergeWithDefaults({ tone: { sweep: { from: 200, to: Number.NaN, seconds: 500 } } }, DEFAULT_SETTINGS);
    expect(partial.tone.sweep).toEqual({ ...DEFAULT_SETTINGS.tone.sweep, from: 200 });
  });

  it('old stored data without the new keys still loads', () => {
    const merged = mergeWithDefaults({ tone: { waveform: 'square', frequency: 880 } }, DEFAULT_SETTINGS);
    expect(merged.tone).toEqual({ ...DEFAULT_SETTINGS.tone, waveform: 'square', frequency: 880 });
  });
});
