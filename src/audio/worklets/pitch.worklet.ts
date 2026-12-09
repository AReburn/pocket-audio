/**
 * Pitch AudioWorklet (#18): buffers the mic into overlapping frames and runs
 * `detectPitch` off the main thread, posting `{ frequency, clarity, rms }`
 * about 30 times a second. Its output stays silent: the mic is never passed through.
 *
 * Loaded with `?worker&url` (see `pitchDetector.ts`) so Vite bundles this file
 * and its imports into one plain JS asset that respects the base path and is precached.
 */
import { detectPitch, type PitchOptions } from '../../dsp/pitch';
import { createFramer, type Framer } from './framer';
import {
  PITCH_PROCESSOR,
  frameSizeFor,
  hopSizeFor,
  type PitchCommand,
  type PitchProcessorOptions,
  type PitchReading,
} from './pitch-protocol';

class PitchProcessor extends AudioWorkletProcessor {
  private readonly framer: Framer;
  private readonly sampleRate: number;
  private readonly options: PitchOptions;
  private stopped = false;

  constructor(init: AudioWorkletNodeOptions) {
    super(init);
    const opts = (init?.processorOptions ?? {}) as Partial<PitchProcessorOptions>;
    // `sampleRate` is also a global of AudioWorkletGlobalScope; prefer the value the node passed.
    this.sampleRate = opts.sampleRate ?? (globalThis as { sampleRate?: number }).sampleRate ?? 48_000;
    this.framer = createFramer(opts.frameSize ?? frameSizeFor(this.sampleRate), opts.hopSize ?? hopSizeFor(this.sampleRate));
    this.options = { minFrequency: opts.minFrequency, maxFrequency: opts.maxFrequency };
    this.port.onmessage = (e: MessageEvent<PitchCommand>) => {
      if (e.data?.type === 'stop') this.stopped = true;
    };
  }

  process(inputs: Float32Array[][]): boolean {
    if (this.stopped) return false; // lets the node be collected once the main thread drops it
    const channel = inputs[0]?.[0]; // the node down-mixes to mono; absent while disconnected
    if (channel) this.framer.push(channel, this.analyse);
    return true;
  }

  private readonly analyse = (frame: Float32Array) => {
    const reading: PitchReading = detectPitch(frame, this.sampleRate, this.options);
    this.port.postMessage(reading);
  };
}

registerProcessor(PITCH_PROCESSOR, PitchProcessor);
