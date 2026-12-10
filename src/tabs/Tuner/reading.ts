/** Turns a tracked pitch into what the Tuner screen shows (#19, #20). Pure. */
import { frequencyToNote, NOTE_NAMES, pitchClass, midiOctave } from '../../dsp/notes';
import type { TrackedPitch } from './tracker';

/** Within this many cents of the target the display turns green. */
export const IN_TUNE_CENTS = 3;

export interface TunerReading {
  /** Pitch class of the nearest note, e.g. `'G'` or `'C♯'`. */
  name: string;
  octave: number;
  /** Signed offset from the target (positive = sharp). In [−50, 50). */
  cents: number;
  /** Detected (smoothed) frequency in Hz. */
  frequency: number;
  targetHz: number;
  inTune: boolean;
  /** False while the display is holding the last note. */
  live: boolean;
}

export function toReading(pitch: TrackedPitch, a4: number): TunerReading {
  const note = frequencyToNote(pitch.frequency, a4);
  return {
    name: NOTE_NAMES[pitchClass(note.midi)]!,
    octave: midiOctave(note.midi),
    cents: note.cents,
    frequency: pitch.frequency,
    targetHz: note.targetHz,
    inTune: Math.abs(note.cents) <= IN_TUNE_CENTS,
    live: pitch.live,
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
