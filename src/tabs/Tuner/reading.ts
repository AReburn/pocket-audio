/** Turns a tracked pitch into what the Tuner screen shows (#19, #20, #21). Pure. */
import { frequencyToNote, midiOctave, NOTE_NAMES, pitchClass, formatNote } from '../../dsp/notes';
import { nearestString, type StringMatch, type TunerPreset } from './presets';
import type { TrackedPitch } from './tracker';

/** Within this many cents of the target the display turns green. */
export const IN_TUNE_CENTS = 3;

export interface TunerReading {
  /** Target pitch class, e.g. `'G'` or `'C♯'`: the nearest note, or the nearest string's note. */
  name: string;
  octave: number;
  /** Signed offset from the target (positive = sharp). In [−50, 50) chromatically; unbounded for a string. */
  cents: number;
  /** Detected (smoothed) frequency in Hz. */
  frequency: number;
  targetHz: number;
  inTune: boolean;
  /** False while the display is holding the last note. */
  live: boolean;
  /** The matched string when an instrument preset is selected. */
  string: StringMatch | null;
  /** The nearest chromatic note actually heard, e.g. `'C♯3'`. */
  heard: string;
}

export function toReading(pitch: TrackedPitch, preset: TunerPreset, a4: number): TunerReading {
  const note = frequencyToNote(pitch.frequency, a4);
  const string = nearestString(pitch.frequency, preset, a4);
  const midi = string ? string.string.midi : note.midi;
  const cents = string ? string.cents : note.cents;
  return {
    name: NOTE_NAMES[pitchClass(midi)]!,
    octave: midiOctave(midi),
    cents,
    frequency: pitch.frequency,
    targetHz: string ? string.targetHz : note.targetHz,
    inTune: Math.abs(cents) <= IN_TUNE_CENTS,
    live: pitch.live,
    string,
    heard: formatNote(note.midi),
  };
}

/** `+3 ¢`, `−12 ¢`, `0 ¢` (rounded to whole cents; the detector is good to well under 1). */
export function formatCents(cents: number): string {
  const r = Math.round(cents);
  if (r === 0) return '0 ¢';
  return `${r > 0 ? '+' : '−'}${Math.abs(r)} ¢`;
}

/** `392.0 Hz`, `41.20 Hz` (an extra decimal below 100 Hz, where 0.1 Hz is ~4 cents). */
export function formatHz(hz: number): string {
  return `${hz.toFixed(hz < 100 ? 2 : 1)} Hz`;
}
