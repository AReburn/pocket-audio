/**
 * Instrument presets with string targets (#21).
 *
 * Strings are listed in the order players name them on the instrument, from
 * the highest-numbered string down to string 1 (banjo: 5th string first, which
 * is the short high drone, written lowercase `g` in tunings like gDGBD).
 * Targets are note names parsed with `parseNote`, so they follow the A4 setting.
 */
import { centsBetween, noteToFrequency, parseNote } from '../../dsp/notes';

export interface TunerString {
  /** String number (1 = the highest-pitched long string). */
  number: number;
  /** Note name with octave, e.g. `'G4'`. */
  note: string;
  midi: number;
}

export interface TunerPreset {
  id: string;
  /** Instrument, e.g. `'Banjo'`. */
  instrument: string;
  /** Tuning name, e.g. `'Open G'`. */
  tuning: string;
  /** Conventional short spelling, e.g. `'gDGBD'`. */
  spelling: string;
  /** Empty for the chromatic tuner. */
  strings: readonly TunerString[];
}

/** Build the string list from note names, highest string number first. Throws on a typo (caught by unit tests). */
function strings(...notes: string[]): TunerString[] {
  return notes.map((note, i) => {
    const midi = parseNote(note);
    if (midi === null) throw new Error(`Invalid preset note ${note}`);
    return { number: notes.length - i, note, midi };
  });
}

export const CHROMATIC: TunerPreset = { id: 'chromatic', instrument: 'Chromatic', tuning: 'Any note', spelling: '', strings: [] };

export const PRESETS: readonly TunerPreset[] = [
  CHROMATIC,
  { id: 'banjo-open-g', instrument: 'Banjo', tuning: 'Open G', spelling: 'gDGBD', strings: strings('G4', 'D3', 'G3', 'B3', 'D4') },
  { id: 'banjo-double-c', instrument: 'Banjo', tuning: 'Double C', spelling: 'gCGCD', strings: strings('G4', 'C3', 'G3', 'C4', 'D4') },
  { id: 'banjo-g-modal', instrument: 'Banjo', tuning: 'G modal (Sawmill)', spelling: 'gDGCD', strings: strings('G4', 'D3', 'G3', 'C4', 'D4') },
  { id: 'banjo-c', instrument: 'Banjo', tuning: 'C tuning', spelling: 'gCGBD', strings: strings('G4', 'C3', 'G3', 'B3', 'D4') },
  { id: 'guitar-standard', instrument: 'Guitar', tuning: 'Standard', spelling: 'EADGBE', strings: strings('E2', 'A2', 'D3', 'G3', 'B3', 'E4') },
  { id: 'bass-standard', instrument: 'Bass', tuning: 'Standard', spelling: 'EADG', strings: strings('E1', 'A1', 'D2', 'G2') },
  { id: 'ukulele-standard', instrument: 'Ukulele', tuning: 'Standard (re-entrant)', spelling: 'gCEA', strings: strings('G4', 'C4', 'E4', 'A4') },
];

/** The preset with `id`, or Chromatic for an unknown id (e.g. one removed in a later version). */
export function presetById(id: string): TunerPreset {
  return PRESETS.find((p) => p.id === id) ?? CHROMATIC;
}

/** Display name, e.g. `'Banjo · Open G (gDGBD)'`. */
export function presetLabel(p: TunerPreset): string {
  return p.strings.length ? `${p.instrument} · ${p.tuning} (${p.spelling})` : p.instrument;
}

export interface StringMatch {
  /** Index into `preset.strings`. */
  index: number;
  string: TunerString;
  targetHz: number;
  /** Signed offset from the string's target (positive = sharp). Not limited to ±50. */
  cents: number;
}

/**
 * The string whose target is closest to `hz` (measured in cents, so it is
 * fair across octaves), or null for the chromatic preset.
 */
export function nearestString(hz: number, preset: TunerPreset, a4: number): StringMatch | null {
  let best: StringMatch | null = null;
  for (const [index, string] of preset.strings.entries()) {
    const targetHz = noteToFrequency(string.midi, a4);
    const cents = centsBetween(hz, targetHz);
    if (!best || Math.abs(cents) < Math.abs(best.cents)) best = { index, string, targetHz, cents };
  }
  return best;
}
