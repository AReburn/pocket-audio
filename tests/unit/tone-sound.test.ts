import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, VALIDATORS } from '../../src/state/settings';
import {
  CENTS_MAX,
  clampHz,
  DRONE_MAX,
  DRONE_MIN,
  DRONE_OCTAVE_MAX,
  DRONE_OCTAVE_MIN,
  droneCutoff,
  droneNotes,
  droneSpec,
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

  it('formats cents with a sign (note-entry readout)', () => {
    expect(formatCents(0)).toBe('+0¢');
    expect(formatCents(12.4)).toBe('+12¢');
    expect(formatCents(-7)).toBe('−7¢');
    expect(formatCents(-0.2)).toBe('+0¢');
  });
});

describe('drone', () => {
  const base = { root: 55, fifth: false, octave: false, timbre: 'warm' } as const;

  it('defaults to a warm G3 drone with a fifth', () => {
    const d = DEFAULT_SETTINGS.tone.drone;
    expect(droneNotes(d)).toEqual([55, 62]); // G3 + D4
    const spec = droneSpec(d, 440);
    expect(spec.type).toBe('sawtooth');
    expect(spec.cutoff).not.toBeNull();
    expect(spec.voices[0]!.frequency).toBeCloseTo(196.0, 1);
  });

  it('uses a pure fifth and octave above the root, at the shared A4', () => {
    const spec = droneSpec({ ...base, root: 57, fifth: true, octave: true }, 440);
    expect(spec.voices.map((v) => v.frequency)).toEqual([220, 330, 440]);
    expect(droneSpec({ ...base, root: 69 }, 442).voices[0]!.frequency).toBe(442);
  });

  it('always has three voices; disabled intervals are silent and the total power stays constant', () => {
    for (const fifth of [false, true]) {
      for (const octave of [false, true]) {
        const { voices } = droneSpec({ ...base, fifth, octave }, 440);
        expect(voices).toHaveLength(3);
        expect(voices[1]!.gain > 0).toBe(fifth);
        expect(voices[2]!.gain > 0).toBe(octave);
        expect(Math.hypot(...voices.map((v) => v.gain))).toBeCloseTo(1, 10);
        expect(voices[0]!.gain).toBeGreaterThan(Math.max(voices[1]!.gain, voices[2]!.gain));
        // Peak stays well below full scale even at 100% volume.
        expect(voices.reduce((s, v) => s + v.gain, 0) * MAX_GAIN).toBeLessThan(0.7);
      }
    }
  });

  it('keeps one key per timbre, so retuning and toggling glide instead of rebuilding', () => {
    const a = droneSpec(base, 440);
    expect(droneSpec({ ...base, root: 60, fifth: true, octave: true }, 432).key).toBe(a.key);
    expect(droneSpec({ ...base, timbre: 'sine' }, 440).key).not.toBe(a.key);
    expect(droneSpec(base, 440).glide).toBeGreaterThan(toneSpec('sine', 440).glide);
  });

  it('offers a sine timbre without a filter', () => {
    const spec = droneSpec({ ...base, timbre: 'sine' }, 440);
    expect(spec.type).toBe('sine');
    expect(spec.cutoff).toBeNull();
  });

  it('tracks the root with the low-pass cutoff, within limits', () => {
    expect(droneCutoff(196)).toBe(784);
    expect(droneCutoff(40)).toBe(300);
    expect(droneCutoff(2000)).toBe(5000);
  });

  it('clamps the root to the drone range, which matches the octave stepper and the settings validator', () => {
    expect(droneSpec({ ...base, root: 10 }, 440).voices[0]!.frequency).toBeCloseTo(32.703, 3);
    expect(DRONE_MIN).toBe((DRONE_OCTAVE_MIN + 1) * 12);
    expect(DRONE_MAX).toBe((DRONE_OCTAVE_MAX + 1) * 12 + 11);
    const valid = VALIDATORS['tone.drone.root']!;
    expect([valid(DRONE_MIN), valid(DRONE_MAX), valid(DRONE_MIN - 1), valid(DRONE_MAX + 1)]).toEqual([true, true, false, false]);
  });
});
