/**
 * Pure helpers for the Tone tab: safe gain mapping, the source specs the
 * engine plays, and readout formatting. No Web Audio here, so it is unit tested
 * in Node (tests/unit/tone-sound.test.ts).
 */
import { clamp } from '../../ui/range';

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
 * `kind` is the extension point: a future noise or sweep generator (#26) adds
 * its own variant here and a matching source class in `engine.ts`.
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

export type SourceSpec = OscillatorSourceSpec;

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

/** `'440.00 Hz'`; one decimal from 1 kHz up. */
export function formatHz(hz: number): string {
  return `${hz.toFixed(hz < 1000 ? 2 : 1)} Hz`;
}
