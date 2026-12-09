/** Frequency ↔ note math. Implementation tracked in #7. */

export const NOTE_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'] as const;

export interface NoteReading {
  /** MIDI note number (A4 = 69). */
  midi: number;
  name: (typeof NOTE_NAMES)[number];
  octave: number;
  /** Deviation from the nearest equal-tempered note, -50..+50. */
  cents: number;
}

export function frequencyToNote(_hz: number, _a4 = 440): NoteReading {
  throw new Error('frequencyToNote not implemented — see #7');
}

export function noteToFrequency(_midi: number, _a4 = 440): number {
  throw new Error('noteToFrequency not implemented — see #7');
}
