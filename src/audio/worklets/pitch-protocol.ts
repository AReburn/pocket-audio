/** Shared between the pitch worklet and the main thread. Keep it free of DOM and Web Audio references. */
import type { PitchResult } from '../../dsp/pitch';

/** Name the processor is registered under. */
export const PITCH_PROCESSOR = 'pocket-audio-pitch';

/** Readings per second the detector aims for. */
export const READINGS_PER_SECOND = 30;

/** `processorOptions` of the pitch `AudioWorkletNode`. */
export interface PitchProcessorOptions {
  sampleRate: number;
  frameSize: number;
  hopSize: number;
  minFrequency?: number;
  maxFrequency?: number;
}

/** Posted by the worklet about 30 times a second. */
export type PitchReading = PitchResult;

/** Messages the main thread sends to the worklet. */
export type PitchCommand = { type: 'stop' };

/** Analysis frame: 2048 samples at 44.1/48 kHz (≥ 2 periods of 40 Hz), doubled at higher rates. */
export function frameSizeFor(sampleRate: number): number {
  return sampleRate > 50_000 ? 4096 : 2048;
}

/** Hop between frames, so readings arrive ~30 times a second; frames overlap because hop < frame size. */
export function hopSizeFor(sampleRate: number): number {
  return Math.round(sampleRate / READINGS_PER_SECOND);
}
