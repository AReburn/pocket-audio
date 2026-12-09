import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '../../src/state/settings';
import {
  clampHz,
  formatHz,
  MAX_GAIN,
  MAX_HZ,
  MIN_HZ,
  toneSpec,
  volumeToGain,
  WAVE_LEVEL,
  WAVEFORMS,
} from '../../src/tabs/Tone/sound';

/** Band-limited square and saw overshoot their nominal peak by about 18% (Gibbs). */
const GIBBS = 1.18;

describe('volume', () => {
  it('maps the slider to a squared, capped gain', () => {
    expect(volumeToGain(0)).toBe(0);
    expect(volumeToGain(1)).toBe(MAX_GAIN);
    expect(volumeToGain(0.5)).toBeCloseTo(MAX_GAIN / 4);
    expect(volumeToGain(2)).toBe(MAX_GAIN);
    expect(volumeToGain(-1)).toBe(0);
    expect(volumeToGain(Number.NaN)).toBe(0);
  });

  it('starts low by default and never reaches full scale', () => {
    const dbfs = 20 * Math.log10(volumeToGain(DEFAULT_SETTINGS.tone.gain));
    expect(dbfs).toBeLessThan(-18);
    expect(MAX_GAIN).toBeLessThanOrEqual(0.5);
    for (const { value } of WAVEFORMS) expect(MAX_GAIN * WAVE_LEVEL[value] * GIBBS).toBeLessThan(0.6);
  });
});

describe('toneSpec', () => {
  it('builds one voice, keyed by waveform so a new waveform crossfades', () => {
    const spec = toneSpec('square', 440);
    expect(spec.voices).toEqual([{ frequency: 440, gain: WAVE_LEVEL.square }]);
    expect(spec.type).toBe('square');
    expect(spec.cutoff).toBeNull();
    expect(toneSpec('square', 1000).key).toBe(spec.key);
    expect(toneSpec('sine', 440).key).not.toBe(spec.key);
  });

  it('clamps to the generator range', () => {
    expect(toneSpec('sine', 5).voices[0]!.frequency).toBe(MIN_HZ);
    expect(toneSpec('sine', 1e6).voices[0]!.frequency).toBe(MAX_HZ);
    expect(clampHz(Number.NaN)).toBe(MIN_HZ);
  });
});

describe('formatHz', () => {
  it('shows two decimals below 1 kHz and one above', () => {
    expect(formatHz(440)).toBe('440.00 Hz');
    expect(formatHz(261.6256)).toBe('261.63 Hz');
    expect(formatHz(1000)).toBe('1000.0 Hz');
    expect(formatHz(20000)).toBe('20000.0 Hz');
  });
});
