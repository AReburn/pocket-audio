/**
 * Frequency ↔ note math shared by the Tuner, Tone and Analyzer tabs (#7).
 *
 * Twelve-tone equal temperament, MIDI numbering (A4 = 69, middle C = C4 = 60),
 * scientific pitch octaves (the octave number increments at C).
 * Pure functions: no DOM or Web Audio.
 */

/** Pitch-class names using sharps, indexed by `midi % 12` (0 = C). */
export const NOTE_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'] as const;

/** Pitch-class names using flats, indexed by `midi % 12` (0 = C). */
export const FLAT_NOTE_NAMES = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'G♭', 'G', 'A♭', 'A', 'B♭', 'B'] as const;

export type NoteName = (typeof NOTE_NAMES)[number];

/** Default concert pitch for A4 in Hz. */
export const DEFAULT_A4 = 440;

export interface NoteReading {
  /** MIDI note number of the nearest equal-tempered note (A4 = 69). */
  midi: number;
  /** Pitch-class name with sharps, e.g. `'C♯'`. Use `formatNote(midi)` for `'C♯4'` or flats. */
  name: NoteName;
  /** Scientific pitch octave (C4 = middle C). */
  octave: number;
  /** Deviation from the nearest note in cents, in [-50, +50). */
  cents: number;
  /** Exact frequency of the nearest note in Hz (the tuner's target). */
  targetHz: number;
}

function assertA4(a4: number): void {
  if (!(Number.isFinite(a4) && a4 > 0)) throw new RangeError(`A4 reference must be a positive number, got ${a4}`);
}

/** Fractional MIDI number for a frequency, e.g. 440 → 69, 452 → ~69.47. */
export function frequencyToMidi(hz: number, a4 = DEFAULT_A4): number {
  if (!(Number.isFinite(hz) && hz > 0)) throw new RangeError(`Frequency must be a positive number, got ${hz}`);
  assertA4(a4);
  return 69 + 12 * Math.log2(hz / a4);
}

/**
 * Nearest equal-tempered note to `hz` and how far off it is.
 * Throws `RangeError` for non-positive or non-finite input; callers should
 * check for "no pitch" (e.g. `detectPitch(...).frequency === null`) first.
 */
export function frequencyToNote(hz: number, a4 = DEFAULT_A4): NoteReading {
  const exact = frequencyToMidi(hz, a4);
  const midi = Math.round(exact);
  // Math.round(x.5) rounds up, so a quarter-tone above reads as -50 of the next note: range is [-50, 50).
  const cents = (exact - midi) * 100;
  return {
    midi,
    name: NOTE_NAMES[pitchClass(midi)]!,
    octave: midiOctave(midi),
    cents,
    targetHz: noteToFrequency(midi, a4),
  };
}

/** Frequency in Hz of a (possibly fractional) MIDI note number. Inverse of `frequencyToMidi`. */
export function noteToFrequency(midi: number, a4 = DEFAULT_A4): number {
  if (!Number.isFinite(midi)) throw new RangeError(`MIDI note must be finite, got ${midi}`);
  assertA4(a4);
  return a4 * 2 ** ((midi - 69) / 12);
}

/** Signed distance in cents from `refHz` to `hz` (positive = sharp). */
export function centsBetween(hz: number, refHz: number): number {
  if (!(hz > 0 && refHz > 0)) throw new RangeError(`Frequencies must be positive, got ${hz} and ${refHz}`);
  return 1200 * Math.log2(hz / refHz);
}

/** Pitch class 0..11 (0 = C), correct for negative MIDI numbers. */
export function pitchClass(midi: number): number {
  return ((Math.round(midi) % 12) + 12) % 12;
}

/** Scientific pitch octave of a MIDI note (60 → 4, 59 → 3). */
export function midiOctave(midi: number): number {
  return Math.floor(Math.round(midi) / 12) - 1;
}

export interface FormatNoteOptions {
  /** Spell black keys with sharps (default) or flats. */
  accidentals?: 'sharp' | 'flat';
  /** Use `#`/`b` instead of `♯`/`♭` (default false). */
  ascii?: boolean;
  /** Append the octave number (default true). */
  octave?: boolean;
}

/** Format a MIDI note: `formatNote(61)` → `'C♯4'`, `formatNote(70, { accidentals: 'flat', ascii: true })` → `'Bb4'`. */
export function formatNote(midi: number, options: FormatNoteOptions = {}): string {
  const { accidentals = 'sharp', ascii = false, octave = true } = options;
  const names = accidentals === 'flat' ? FLAT_NOTE_NAMES : NOTE_NAMES;
  let name: string = names[pitchClass(midi)]!;
  if (ascii) name = name.replace('♯', '#').replace('♭', 'b');
  return octave ? `${name}${midiOctave(midi)}` : name;
}

const LETTER_PC: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const NOTE_RE = /^\s*([A-Ga-g])(##|bb|[#♯b♭𝄪𝄫]?)\s*(-?\d+)\s*$/u;

/**
 * Parse a note name with octave into a MIDI number, or `null` if invalid.
 * Accepts `A4`, `C#3`, `C♯3`, `Bb2`, `B♭2`, `F##4`, `Cb4` (= B3), `C-1` (= 0).
 * The letter is case-insensitive; the octave is required.
 */
export function parseNote(text: string): number | null {
  const m = NOTE_RE.exec(text);
  if (!m) return null;
  const [, letter, accidental, octave] = m;
  let offset = 0;
  switch (accidental) {
    case '#':
    case '♯':
      offset = 1;
      break;
    case 'b':
    case '♭':
      offset = -1;
      break;
    case '##':
    case '𝄪':
      offset = 2;
      break;
    case 'bb':
    case '𝄫':
      offset = -2;
      break;
  }
  const midi = (Number(octave) + 1) * 12 + LETTER_PC[letter!.toUpperCase()]! + offset;
  return Number.isSafeInteger(midi) ? midi : null;
}

/** Convenience: frequency of a note name, e.g. `noteNameToFrequency('A4')` → 440. `null` if unparseable. */
export function noteNameToFrequency(text: string, a4 = DEFAULT_A4): number | null {
  const midi = parseNote(text);
  return midi === null ? null : noteToFrequency(midi, a4);
}
