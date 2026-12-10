/**
 * Pure helpers for the Tone tab: safe gain mapping, the source specs the
 * engine plays (tone and drone), note entry and readout formatting. No Web Audio here, so it is unit tested
 * in Node (tests/unit/tone-sound.test.ts).
 */
import { centsBetween, frequencyToMidi, noteToFrequency } from '../../dsp/notes';
import { clamp } from '../../ui/range';
import { clampSweep, type NoiseColor, type SweepOptions } from './generators';

/** Frequency range of the generator in Hz. */
export const MIN_HZ = 20;
export const MAX_HZ = 20_000;

/**
 * Output gain at 100% volume. A full-scale sine is uncomfortably loud on
 * headphones and can distort phone speakers, so the top of the slider is
 * about -8 dBFS; the default 50% (squared curve) is about -20 dBFS.
 */
export const MAX_GAIN = 0.4;

/**
 * Per-waveform level so switching waveforms keeps roughly the same loudness and
 * the band-limited square and saw (whose peaks overshoot by ~18%) never clip.
 */
export const WAVE_LEVEL: Readonly<Record<OscillatorType, number>> = {
  sine: 1,
  triangle: 1,
  square: 0.6,
  sawtooth: 0.75,
  custom: 1,
};

/** Waveforms offered in the UI, with their labels. */
export const WAVEFORMS = [
  { value: 'sine', label: 'Sine' },
  { value: 'triangle', label: 'Triangle' },
  { value: 'square', label: 'Square' },
  { value: 'sawtooth', label: 'Saw', ariaLabel: 'Sawtooth' },
] as const satisfies readonly { value: OscillatorType; label: string; ariaLabel?: string }[];

export function clampHz(hz: number): number {
  return Number.isFinite(hz) ? clamp(hz, MIN_HZ, MAX_HZ) : MIN_HZ;
}

/** Map a 0–1 volume slider position to output gain: squared (roughly perceptual) and capped at `MAX_GAIN`. */
export function volumeToGain(volume: number): number {
  const v = Number.isFinite(volume) ? clamp(volume, 0, 1) : 0;
  return MAX_GAIN * v * v;
}

/** One oscillator of a source: its frequency in Hz and its linear gain. */
export interface VoiceSpec {
  frequency: number;
  gain: number;
}

/**
 * What a source should currently play. The engine updates a running source in
 * place (gliding to the new values) while `key` stays the same, and crossfades
 * to a freshly built source when `key` changes (e.g. a new waveform or mode).
 *
 * `kind` is the extension point: each variant has a matching source class in `engine.ts`.
 */
export interface OscillatorSourceSpec {
  kind: 'oscillators';
  key: string;
  type: OscillatorType;
  /** Fixed length per key; a voice that is "off" has gain 0 so it can fade in later. */
  voices: VoiceSpec[];
  /** Low-pass cutoff in Hz, or null for no filter. Fixed per key. */
  cutoff: number | null;
  /** Time constant (s) for frequency and cutoff changes: short for a slider, longer for a drone retune. */
  glide: number;
}

/** A log sine sweep (#26). Parameter changes restart the sweep in place, so the key is fixed. */
export interface SweepSourceSpec extends SweepOptions {
  kind: 'sweep';
  key: 'sweep';
}

/** Looped white or pink noise (#26). */
export interface NoiseSourceSpec {
  kind: 'noise';
  key: `noise:${NoiseColor}`;
  color: NoiseColor;
}

export type SourceSpec = OscillatorSourceSpec | SweepSourceSpec | NoiseSourceSpec;

export interface EngineSpec {
  /** Output gain after `volumeToGain`. */
  gain: number;
  source: SourceSpec;
}

/** Time constant for frequency changes of the plain tone: follows a slider drag closely without zipper noise. */
export const TONE_GLIDE = 0.005;

/** A single oscillator at `frequency` (clamped to the generator range). */
export function toneSpec(waveform: OscillatorType, frequency: number): OscillatorSourceSpec {
  return {
    kind: 'oscillators',
    key: `tone:${waveform}`,
    type: waveform,
    voices: [{ frequency: clampHz(frequency), gain: WAVE_LEVEL[waveform] }],
    cutoff: null,
    glide: TONE_GLIDE,
  };
}

export function sweepSpec(sweep: SweepOptions): SweepSourceSpec {
  return { kind: 'sweep', key: 'sweep', ...clampSweep(sweep) };
}

export function noiseSpec(color: NoiseColor): NoiseSourceSpec {
  return { kind: 'noise', key: `noise:${color}`, color };
}

/** `'440.00 Hz'`; one decimal from 1 kHz up. */
export function formatHz(hz: number): string {
  return `${hz.toFixed(hz < 1000 ? 2 : 1)} Hz`;
}

/** `'+0¢'`, `'−12¢'` (rounded to whole cents, with a real minus sign). */
export function formatCents(cents: number): string {
  const c = Math.round(cents);
  return `${c < 0 ? '−' : '+'}${Math.abs(c)}¢`;
}

// ---------------------------------------------------------------------------
// Note entry (#24)

/** Note-entry range, C1–B9: inside 20 Hz–20 kHz for any A4 from 400 to 480 Hz and ±50 cents. */
export const NOTE_MIN = 24;
export const NOTE_MAX = 131;
export const OCTAVE_MIN = 1;
export const OCTAVE_MAX = 9;
export const CENTS_MAX = 50;

/** MIDI note from a pitch class (0 = C) and scientific octave, kept inside the note-entry range. */
export function noteFromParts(pitchClass: number, octave: number): number {
  return clamp((octave + 1) * 12 + pitchClass, NOTE_MIN, NOTE_MAX);
}

/** Frequency of a note plus a cents offset with the given A4, clamped to the generator range. */
export function noteEntryHz(note: number, cents: number, a4: number): number {
  return clampHz(noteToFrequency(note + cents / 100, a4));
}

/** Nearest note-entry setting for a frequency: the closest note and whole cents in ±50. */
export function hzToNoteEntry(hz: number, a4: number): { note: number; cents: number } {
  const f = clampHz(hz);
  const note = clamp(Math.round(frequencyToMidi(f, a4)), NOTE_MIN, NOTE_MAX);
  const cents = clamp(Math.round(centsBetween(f, noteToFrequency(note, a4))), -CENTS_MAX, CENTS_MAX);
  return { note, cents };
}

// ---------------------------------------------------------------------------
// Drone (#25)

/** Drone root range, C1–B6. */
export const DRONE_MIN = 24;
export const DRONE_MAX = 95;
export const DRONE_OCTAVE_MIN = 1;
export const DRONE_OCTAVE_MAX = 6;

/**
 * Just (beatless) intervals above the root. A drone is what you tune against,
 * so the fifth is a pure 3:2 rather than the equal-tempered one (2 cents flat),
 * which would beat slowly against the root.
 */
export const FIFTH_RATIO = 3 / 2;
export const OCTAVE_RATIO = 2;

/** Relative level of root, fifth and octave: the root stays the strongest. */
const DRONE_WEIGHTS = [1, 0.7, 0.6] as const;

/** Time constant for drone retunes: a smooth ~0.1 s glide instead of a jump. */
export const DRONE_GLIDE = 0.04;

export interface DroneOptions {
  root: number;
  fifth: boolean;
  octave: boolean;
  timbre: 'warm' | 'sine';
}

/** Low-pass cutoff for the warm timbre: tracks the root so every note sounds equally mellow. */
export function droneCutoff(rootHz: number): number {
  return clamp(rootHz * 4, 300, 5000);
}

/**
 * Root, fifth and octave voices (always three, so toggling an interval just
 * fades its gain). Gains are normalized to constant power, so adding intervals
 * doesn't make the drone much louder, and their sum stays below 1.7, so peaks
 * stay below 0.7 even at full volume.
 */
export function droneSpec(drone: DroneOptions, a4: number): OscillatorSourceSpec {
  const rootHz = noteToFrequency(clamp(Math.round(drone.root), DRONE_MIN, DRONE_MAX), a4);
  const weights = [DRONE_WEIGHTS[0], drone.fifth ? DRONE_WEIGHTS[1] : 0, drone.octave ? DRONE_WEIGHTS[2] : 0];
  const norm = 1 / Math.hypot(...weights);
  const warm = drone.timbre === 'warm';
  return {
    kind: 'oscillators',
    key: `drone:${drone.timbre}`,
    type: warm ? 'sawtooth' : 'sine',
    voices: [1, FIFTH_RATIO, OCTAVE_RATIO].map((ratio, i) => ({
      frequency: rootHz * ratio,
      gain: weights[i]! * norm,
    })),
    cutoff: warm ? droneCutoff(rootHz) : null,
    glide: DRONE_GLIDE,
  };
}

/** MIDI notes that sound in the drone: the root, then +7 and +12 semitones when enabled. */
export function droneNotes(drone: DroneOptions): number[] {
  return [drone.root, ...(drone.fifth ? [drone.root + 7] : []), ...(drone.octave ? [drone.root + 12] : [])];
}
