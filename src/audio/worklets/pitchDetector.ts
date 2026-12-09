/**
 * Main-thread side of pitch detection (#18).
 *
 * `startPitchDetector(ctx, source, sink, onReading)` feeds `source` (the mic)
 * into the pitch AudioWorklet and calls `onReading` ~30 times a second. Where
 * AudioWorklet is missing or the module fails to load, it falls back to an
 * AnalyserNode polled on the main thread (`mode: 'analyser'`), so the tuner
 * still works, just with more main-thread load.
 *
 * Graph: source → detector → gain(0) → sink. The detector writes no output
 * and the gain is 0, so the mic never reaches the speakers; the connection to
 * `sink` (the tab's output bus) only keeps every browser pulling the node.
 */
// `?worker&url` makes Vite bundle the worklet and its imports into one JS asset and return its URL (base-path aware).
import workletUrl from './pitch.worklet.ts?worker&url';
import {
  PITCH_PROCESSOR,
  frameSizeFor,
  hopSizeFor,
  type PitchCommand,
  type PitchProcessorOptions,
  type PitchReading,
} from './pitch-protocol';

export type { PitchReading } from './pitch-protocol';

export type PitchDetectorMode = 'worklet' | 'analyser';

export interface PitchDetector {
  /** `'analyser'` means the AudioWorklet fallback is in use. */
  readonly mode: PitchDetectorMode;
  /** Why the fallback is in use, for a notice. */
  readonly fallbackReason: string | null;
  /** Disconnect and stop. Idempotent. */
  stop(): void;
}

export interface PitchDetectorOptions {
  /** Skip the worklet (tests, or to compare). */
  forceAnalyser?: boolean;
  minFrequency?: number;
  maxFrequency?: number;
}

const loaded = new WeakMap<BaseAudioContext, Promise<void>>();

/** Add the pitch worklet module to `ctx` once. Rejects if AudioWorklet is unsupported or the module fails to load. */
export function loadPitchWorklet(ctx: BaseAudioContext): Promise<void> {
  let p = loaded.get(ctx);
  if (!p) {
    p =
      typeof AudioWorkletNode === 'undefined' || !ctx.audioWorklet
        ? Promise.reject(new Error('AudioWorklet is not supported'))
        : ctx.audioWorklet.addModule(workletUrl);
    // Let a later call retry after a failure (e.g. offline before the asset was cached).
    p.catch(() => loaded.delete(ctx));
    loaded.set(ctx, p);
  }
  return p;
}

export async function startPitchDetector(
  ctx: AudioContext,
  source: AudioNode,
  sink: AudioNode,
  onReading: (reading: PitchReading) => void,
  options: PitchDetectorOptions = {},
): Promise<PitchDetector> {
  const config: PitchProcessorOptions = {
    sampleRate: ctx.sampleRate,
    frameSize: frameSizeFor(ctx.sampleRate),
    hopSize: hopSizeFor(ctx.sampleRate),
    minFrequency: options.minFrequency,
    maxFrequency: options.maxFrequency,
  };
  const mute = new GainNode(ctx, { gain: 0 });

  let fallbackReason: string;
  if (options.forceAnalyser) {
    fallbackReason = 'forced';
  } else {
    try {
      await loadPitchWorklet(ctx);
      const node = new AudioWorkletNode(ctx, PITCH_PROCESSOR, {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [1],
        channelCount: 1,
        channelCountMode: 'explicit',
        channelInterpretation: 'speakers',
        processorOptions: config,
      });
      node.port.onmessage = (e: MessageEvent<PitchReading>) => onReading(e.data);
      source.connect(node);
      node.connect(mute).connect(sink);
      let stopped = false;
      return {
        mode: 'worklet',
        fallbackReason: null,
        stop() {
          if (stopped) return;
          stopped = true;
          node.port.onmessage = null;
          node.port.postMessage({ type: 'stop' } satisfies PitchCommand);
          safeDisconnect(source, node);
          node.disconnect();
          mute.disconnect();
        },
      };
    } catch (e) {
      fallbackReason = e instanceof Error ? e.message : String(e);
      console.warn('[pitch] AudioWorklet unavailable, using the main-thread fallback:', e);
    }
  }

  // Fallback: poll an AnalyserNode on the main thread at the same rate. Loaded on demand to keep the main bundle small.
  const { detectPitch } = await import('../../dsp/pitch');
  const analyser = new AnalyserNode(ctx, { fftSize: config.frameSize, smoothingTimeConstant: 0 });
  analyser.channelCount = 1;
  analyser.channelCountMode = 'explicit';
  source.connect(analyser);
  analyser.connect(mute).connect(sink);
  const frame = new Float32Array(config.frameSize);
  const timer = setInterval(() => {
    analyser.getFloatTimeDomainData(frame);
    onReading(detectPitch(frame, ctx.sampleRate, config));
  }, 1000 / (ctx.sampleRate / config.hopSize));
  let stopped = false;
  return {
    mode: 'analyser',
    fallbackReason,
    stop() {
      if (stopped) return;
      stopped = true;
      clearInterval(timer);
      safeDisconnect(source, analyser);
      analyser.disconnect();
      mute.disconnect();
    },
  };
}

/** `source.disconnect(dest)` throws if they're no longer connected (e.g. the mic handle already disconnected it). */
function safeDisconnect(source: AudioNode, dest: AudioNode): void {
  try {
    source.disconnect(dest);
  } catch {
    // already disconnected
  }
}
