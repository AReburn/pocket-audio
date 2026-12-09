import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, VALIDATORS } from '../../src/state/settings';
import {
  CENTS_MAX,
  clampHz,
  formatCents,
  formatHz,
  hzToNoteEntry,
  MAX_GAIN,
  MAX_HZ,
  MIN_HZ,
  NOTE_MAX,
  NOTE_MIN,
  noteEntryHz,
  noteFromParts,
  OCTAVE_MAX,
  OCTAVE_MIN,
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

describe('note entry', () => {
  it('gives A4 = 440 Hz at the default reference and follows A4', () => {
    expect(noteEntryHz(69, 0, 440)).toBe(440);
    expect(noteEntryHz(69, 0, 442)).toBe(442);
    expect(noteEntryHz(60, 0, 440)).toBeCloseTo(261.6256, 3);
    expect(noteEntryHz(69, 100, 440)).toBeCloseTo(466.1638, 3);
    expect(noteEntryHz(69, -50, 440)).toBeCloseTo(440 * 2 ** (-0.5 / 12), 6);
  });

  it('builds notes from pitch class and octave', () => {
    expect(noteFromParts(9, 4)).toBe(69);
    expect(noteFromParts(0, 4)).toBe(60);
    expect(noteFromParts(7, 3)).toBe(55);
    expect(noteFromParts(0, OCTAVE_MIN)).toBe(NOTE_MIN);
    expect(noteFromParts(11, OCTAVE_MAX)).toBe(NOTE_MAX);
    expect(noteFromParts(11, 20)).toBe(NOTE_MAX);
  });

  it('converts a frequency to the nearest note and whole cents', () => {
    expect(hzToNoteEntry(440, 440)).toEqual({ note: 69, cents: 0 });
    expect(hzToNoteEntry(445, 440)).toEqual({ note: 69, cents: 20 });
    expect(hzToNoteEntry(261.63, 440)).toEqual({ note: 60, cents: 0 });
    expect(hzToNoteEntry(440, 432)).toEqual({ note: 69, cents: 32 });
    // A quarter tone up reads as the next note minus 50 cents.
    expect(hzToNoteEntry(440 * 2 ** (0.5 / 12), 440)).toEqual({ note: 70, cents: -50 });
  });

  it('round-trips within half a cent across the range', () => {
    for (let midi = NOTE_MIN; midi <= NOTE_MAX; midi += 7) {
      for (const c of [-49, -10, 0, 33, 49]) {
        const hz = noteEntryHz(midi, c, 440);
        expect(hzToNoteEntry(hz, 440)).toEqual({ note: midi, cents: c });
      }
    }
  });

  it('stays inside the generator range for every A4 the app allows', () => {
    for (const a4 of [400, 440, 480]) {
      expect(noteEntryHz(NOTE_MIN, -CENTS_MAX, a4)).toBeGreaterThan(MIN_HZ);
      expect(noteEntryHz(NOTE_MAX, CENTS_MAX, a4)).toBeLessThan(MAX_HZ);
    }
  });

  it('clamps frequencies outside the note range', () => {
    expect(hzToNoteEntry(20, 440)).toEqual({ note: NOTE_MIN, cents: -CENTS_MAX });
    expect(hzToNoteEntry(20000, 440)).toEqual({ note: NOTE_MAX, cents: CENTS_MAX });
  });

  it('matches the settings validators', () => {
    const note = VALIDATORS['tone.note']!;
    const cents = VALIDATORS['tone.cents']!;
    expect([note(NOTE_MIN), note(NOTE_MAX), note(NOTE_MIN - 1), note(NOTE_MAX + 1), note(60.5)]).toEqual([
      true,
      true,
      false,
      false,
      false,
    ]);
    expect([cents(CENTS_MAX), cents(-CENTS_MAX), cents(CENTS_MAX + 1)]).toEqual([true, true, false]);
  });

  it('formats cents with a sign', () => {
    expect(formatCents(0)).toBe('+0¢');
    expect(formatCents(12.4)).toBe('+12¢');
    expect(formatCents(-7)).toBe('−7¢');
    expect(formatCents(-0.2)).toBe('+0¢');
  });
});
