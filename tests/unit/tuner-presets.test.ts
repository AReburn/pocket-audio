import { describe, expect, it } from 'vitest';
import { formatNote, noteNameToFrequency } from '../../src/dsp/notes';
import { CHROMATIC, PRESETS, nearestString, presetById, presetLabel } from '../../src/tabs/Tuner/presets';
import { DEFAULT_SETTINGS } from '../../src/state/settings';

const hz = (note: string, a4 = 440) => noteNameToFrequency(note, a4)!;
const notes = (id: string) => presetById(id).strings.map((s) => formatNote(s.midi, { ascii: true }));

describe('tuner presets', () => {
  it('has the required tunings, Chromatic first and the default', () => {
    expect(PRESETS[0]).toBe(CHROMATIC);
    expect(presetById(DEFAULT_SETTINGS.tuner.preset)).toBe(CHROMATIC);
    expect(CHROMATIC.strings).toEqual([]);
    expect(notes('guitar-standard')).toEqual(['E2', 'A2', 'D3', 'G3', 'B3', 'E4']);
    expect(notes('bass-standard')).toEqual(['E1', 'A1', 'D2', 'G2']);
    expect(notes('ukulele-standard')).toEqual(['G4', 'C4', 'E4', 'A4']); // re-entrant: G4 above C4
  });

  it('tunes the banjo short 5th string to G4, above the 3rd string G3', () => {
    expect(notes('banjo-open-g')).toEqual(['G4', 'D3', 'G3', 'B3', 'D4']);
    expect(notes('banjo-double-c')).toEqual(['G4', 'C3', 'G3', 'C4', 'D4']);
    expect(notes('banjo-g-modal')).toEqual(['G4', 'D3', 'G3', 'C4', 'D4']);
    expect(notes('banjo-c')).toEqual(['G4', 'C3', 'G3', 'B3', 'D4']);
    expect(presetById('banjo-open-g').strings.map((s) => s.number)).toEqual([5, 4, 3, 2, 1]);
  });

  it('spells each tuning the conventional way', () => {
    for (const p of PRESETS.filter((x) => x.strings.length)) {
      const spelled = p.strings.map((s) => s.note[0]).join('');
      expect(p.spelling.toUpperCase(), p.id).toBe(spelled);
    }
    expect(presetLabel(presetById('banjo-open-g'))).toBe('Banjo · Open G (gDGBD)');
  });

  it('has unique ids and falls back to Chromatic for unknown ones', () => {
    expect(new Set(PRESETS.map((p) => p.id)).size).toBe(PRESETS.length);
    expect(presetById('banjo-open-g').tuning).toBe('Open G');
    expect(presetById('no-such-tuning')).toBe(CHROMATIC);
  });
});

describe('nearestString', () => {
  const openG = presetById('banjo-open-g');

  it('returns null for the chromatic preset', () => {
    expect(nearestString(440, CHROMATIC, 440)).toBeNull();
  });

  it('picks each string at its exact target with 0 cents', () => {
    for (const p of PRESETS) {
      p.strings.forEach((s, i) => {
        const m = nearestString(hz(s.note), p, 440)!;
        expect(m.index, `${p.id} ${s.note}`).toBe(i);
        expect(m.cents).toBeCloseTo(0, 9);
      });
    }
  });

  it('tells the banjo 5th string (G4) from the 3rd (G3) an octave below', () => {
    expect(nearestString(hz('G4') * 1.01, openG, 440)!.string.number).toBe(5);
    expect(nearestString(hz('G3') * 0.99, openG, 440)!.string.number).toBe(3);
  });

  it('reports a flat or sharp string with its signed offset, beyond ±50 cents', () => {
    const flatD = nearestString(hz('D3') * 2 ** (-80 / 1200), openG, 440)!; // still nearest the 4th string
    expect(flatD.string.note).toBe('D3');
    expect(flatD.cents).toBeCloseTo(-80, 6);
    const sharpB = nearestString(hz('B3') * 2 ** (12 / 1200), openG, 440)!;
    expect(sharpB.string.number).toBe(2);
    expect(sharpB.cents).toBeCloseTo(12, 6);
  });

  it('switches string at the midpoint in cents, not in Hz', () => {
    // Guitar G3 (196 Hz) and B3 (246.9 Hz) are 400 cents apart: the boundary is 200 cents above G3 (A3, 220 Hz).
    const guitar = presetById('guitar-standard');
    expect(nearestString(hz('A3') * 0.999, guitar, 440)!.string.note).toBe('G3');
    expect(nearestString(hz('A3') * 1.001, guitar, 440)!.string.note).toBe('B3');
  });

  it('follows the A4 reference', () => {
    const m = nearestString(hz('D4', 432), openG, 432)!;
    expect(m.string.number).toBe(1);
    expect(m.cents).toBeCloseTo(0, 9);
    expect(m.targetHz).toBeCloseTo(hz('D4', 432), 9);
    // The same 440-based D4 reads ~31.8 cents sharp against A4 = 432.
    expect(nearestString(hz('D4'), openG, 432)!.cents).toBeCloseTo(1200 * Math.log2(440 / 432), 6);
  });
});
