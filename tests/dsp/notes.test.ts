import { describe, expect, it } from 'vitest';
import {
  centsBetween,
  formatNote,
  frequencyToMidi,
  frequencyToNote,
  midiOctave,
  noteNameToFrequency,
  noteToFrequency,
  parseNote,
  pitchClass,
} from '../../src/dsp/notes';

describe('noteToFrequency', () => {
  it('maps reference notes at A4 = 440', () => {
    expect(noteToFrequency(69)).toBe(440);
    expect(noteToFrequency(81)).toBeCloseTo(880, 9);
    expect(noteToFrequency(57)).toBeCloseTo(220, 9);
    expect(noteToFrequency(60)).toBeCloseTo(261.6256, 3);
    expect(noteToFrequency(0)).toBeCloseTo(8.1758, 3);
  });

  it('scales with the A4 reference', () => {
    expect(noteToFrequency(69, 442)).toBe(442);
    expect(noteToFrequency(69, 432)).toBe(432);
    expect(noteToFrequency(60, 432)).toBeCloseTo(256.8687, 3);
  });

  it('accepts fractional MIDI numbers', () => {
    expect(noteToFrequency(69.5)).toBeCloseTo(440 * 2 ** (1 / 24), 9);
  });

  it('rejects bad input', () => {
    expect(() => noteToFrequency(Number.NaN)).toThrow(RangeError);
    expect(() => noteToFrequency(69, 0)).toThrow(RangeError);
  });
});

describe('frequencyToNote', () => {
  it.each([440, 442, 432])('reads A4 exactly at A4 = %d', (a4) => {
    const r = frequencyToNote(a4, a4);
    expect(r).toMatchObject({ midi: 69, name: 'A', octave: 4, targetHz: a4 });
    expect(r.cents).toBeCloseTo(0, 9);
  });

  it('reads 440 Hz as 7.85 cents flat of A4 when A4 = 442', () => {
    const r = frequencyToNote(440, 442);
    expect(r.midi).toBe(69);
    expect(r.cents).toBeCloseTo(centsBetween(440, 442), 9);
    expect(r.cents).toBeCloseTo(-7.85, 2);
  });

  it('reads 440 Hz as 31.77 cents sharp of A4 when A4 = 432', () => {
    const r = frequencyToNote(440, 432);
    expect(r.midi).toBe(69);
    expect(r.cents).toBeCloseTo(31.77, 2);
  });

  it('handles the B→C octave boundary', () => {
    const b3 = frequencyToNote(noteToFrequency(59));
    expect(b3).toMatchObject({ name: 'B', octave: 3, midi: 59 });
    const c4 = frequencyToNote(noteToFrequency(60));
    expect(c4).toMatchObject({ name: 'C', octave: 4, midi: 60 });
    // 40 cents above B3 is still B3; 60 cents above is C4, 40 cents flat.
    const sharpB = frequencyToNote(noteToFrequency(59.4));
    expect(sharpB).toMatchObject({ name: 'B', octave: 3 });
    expect(sharpB.cents).toBeCloseTo(40, 6);
    const flatC = frequencyToNote(noteToFrequency(59.6));
    expect(flatC).toMatchObject({ name: 'C', octave: 4 });
    expect(flatC.cents).toBeCloseTo(-40, 6);
  });

  it('keeps cents within [-50, 50)', () => {
    for (let m = 20; m < 110; m += 0.037) {
      const { cents } = frequencyToNote(noteToFrequency(m));
      expect(cents).toBeGreaterThanOrEqual(-50);
      expect(cents).toBeLessThan(50);
    }
  });

  it('round-trips every MIDI note at several references', () => {
    for (const a4 of [432, 440, 442]) {
      for (let midi = 0; midi <= 127; midi++) {
        const r = frequencyToNote(noteToFrequency(midi, a4), a4);
        expect(r.midi).toBe(midi);
        expect(Math.abs(r.cents)).toBeLessThan(1e-6);
        expect(parseNote(formatNote(midi))).toBe(midi);
        expect(parseNote(formatNote(midi, { accidentals: 'flat', ascii: true }))).toBe(midi);
      }
    }
  });

  it('round-trips frequencies through fractional MIDI', () => {
    for (const hz of [27.5, 82.41, 146.83, 293.66, 1000, 4186]) {
      expect(noteToFrequency(frequencyToMidi(hz))).toBeCloseTo(hz, 6);
    }
  });

  it('rejects non-positive and non-finite frequencies', () => {
    expect(() => frequencyToNote(0)).toThrow(RangeError);
    expect(() => frequencyToNote(-1)).toThrow(RangeError);
    expect(() => frequencyToNote(Number.POSITIVE_INFINITY)).toThrow(RangeError);
  });
});

describe('parseNote', () => {
  it.each([
    ['A4', 69],
    ['a4', 69],
    ['C4', 60],
    ['C#3', 49],
    ['C♯3', 49],
    ['Bb2', 46],
    ['B♭2', 46],
    ['Db4', 61],
    ['F##4', 67],
    ['Ebb4', 62],
    ['Cb4', 59],
    ['B#3', 60],
    ['E#4', 65],
    ['C-1', 0],
    ['G9', 127],
    [' A 4 ', 69],
  ])('%s → %d', (text, midi) => {
    expect(parseNote(text)).toBe(midi);
  });

  it.each(['', 'H4', 'A', '4', 'A#', 'A4.5', 'A#b4', 'Ax4', 'C#-'])('rejects %j', (text) => {
    expect(parseNote(text)).toBeNull();
  });

  it('noteNameToFrequency converts names directly', () => {
    expect(noteNameToFrequency('A4')).toBe(440);
    expect(noteNameToFrequency('A4', 442)).toBe(442);
    expect(noteNameToFrequency('nope')).toBeNull();
  });
});

describe('formatNote', () => {
  it('uses sharps with unicode accidentals by default', () => {
    expect(formatNote(69)).toBe('A4');
    expect(formatNote(61)).toBe('C♯4');
    expect(formatNote(0)).toBe('C-1');
  });

  it('supports flats, ASCII and omitting the octave', () => {
    expect(formatNote(70, { accidentals: 'flat' })).toBe('B♭4');
    expect(formatNote(70, { accidentals: 'flat', ascii: true })).toBe('Bb4');
    expect(formatNote(49, { ascii: true })).toBe('C#3');
    expect(formatNote(49, { octave: false })).toBe('C♯');
  });

  it('pitchClass and midiOctave handle negatives and boundaries', () => {
    expect(pitchClass(-1)).toBe(11);
    expect(midiOctave(-1)).toBe(-2);
    expect(midiOctave(59)).toBe(3);
    expect(midiOctave(60)).toBe(4);
  });
});
