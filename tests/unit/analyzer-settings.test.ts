import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, createSettingsStore, mergeWithDefaults } from '../../src/state/settings';

describe('analyzer settings', () => {
  it('defaults to 1/12 octave with peak hold on', () => {
    expect(DEFAULT_SETTINGS.analyzer).toEqual({ bandsPerOctave: 12, peakHold: true, view: 'spectrum', calibrationDb: 0 });
  });

  it('accepts only the offered resolutions', () => {
    for (const n of [3, 6, 12, 24]) {
      expect(mergeWithDefaults({ analyzer: { bandsPerOctave: n } }, DEFAULT_SETTINGS).analyzer.bandsPerOctave).toBe(n);
    }
    for (const bad of [0, 5, 48, 12.5, '12']) {
      expect(mergeWithDefaults({ analyzer: { bandsPerOctave: bad } }, DEFAULT_SETTINGS).analyzer.bandsPerOctave).toBe(12);
    }
  });

  it('accepts only the spectrum and scope views', () => {
    expect(mergeWithDefaults({ analyzer: { view: 'scope' } }, DEFAULT_SETTINGS).analyzer.view).toBe('scope');
    for (const bad of ['waterfall', '', 1, null]) {
      expect(mergeWithDefaults({ analyzer: { view: bad } }, DEFAULT_SETTINGS).analyzer.view).toBe('spectrum');
    }
  });

  it('keeps a calibration offset between 0 (off) and 160 dB', () => {
    const offset = (v: unknown) => mergeWithDefaults({ analyzer: { calibrationDb: v } }, DEFAULT_SETTINGS).analyzer.calibrationDb;
    expect(offset(94.5)).toBe(94.5);
    expect(offset(160)).toBe(160);
    for (const bad of [-1, 161, '90', NaN, null]) expect(offset(bad)).toBe(0);
    const store = createSettingsStore(null);
    store.set('analyzer.calibrationDb', 200);
    expect(store.get('analyzer.calibrationDb')).toBe(0);
    store.set('analyzer.calibrationDb', 103);
    expect(store.get('analyzer.calibrationDb')).toBe(103);
  });

  it('stored data from before the analyzer block picks up the defaults', () => {
    const merged = mergeWithDefaults({ a4: 442 }, DEFAULT_SETTINGS);
    expect(merged.a4).toBe(442);
    expect(merged.analyzer).toEqual(DEFAULT_SETTINGS.analyzer);
  });

  it('rejects invalid writes through the store', () => {
    const store = createSettingsStore(null);
    store.set('analyzer.bandsPerOctave', 7);
    expect(store.get('analyzer.bandsPerOctave')).toBe(12);
    store.set('analyzer.bandsPerOctave', 24);
    store.set('analyzer.peakHold', false);
    expect(store.get('analyzer')).toEqual({ bandsPerOctave: 24, peakHold: false, view: 'spectrum', calibrationDb: 0 });
  });
});
