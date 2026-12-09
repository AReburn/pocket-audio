/**
 * Slices a stream of audio blocks (128-sample render quanta in a worklet) into
 * overlapping analysis frames. Pure, so it is unit tested directly.
 *
 * A factory rather than a class on purpose: in dev, Preact's fast refresh
 * instruments modules that export capitalized classes/functions with
 * `/@vite/client` imports, which break inside AudioWorkletGlobalScope.
 * Worklet dependencies must only export lowercase values.
 */
export interface Framer {
  readonly frameSize: number;
  readonly hopSize: number;
  /**
   * Append `samples`. `onFrame` gets the most recent `frameSize` samples,
   * oldest first, in a buffer that is reused: copy it if you keep it.
   */
  push(samples: Float32Array, onFrame: (frame: Float32Array) => void): void;
  /** Forget buffered audio (e.g. after the input was reconnected). */
  reset(): void;
}

/** Emit the latest `frameSize` samples every `hopSize` samples (the first once the frame has filled). */
export function createFramer(frameSize: number, hopSize: number): Framer {
  if (!(Number.isInteger(frameSize) && frameSize > 0 && Number.isInteger(hopSize) && hopSize > 0)) {
    throw new RangeError(`Invalid frame ${frameSize} / hop ${hopSize}`);
  }
  const ring = new Float32Array(frameSize);
  const frame = new Float32Array(frameSize);
  let write = 0;
  let untilNext = frameSize;

  return {
    frameSize,
    hopSize,
    push(samples, onFrame) {
      for (let i = 0; i < samples.length; i++) {
        ring[write] = samples[i]!;
        write = (write + 1) % frameSize;
        if (--untilNext === 0) {
          untilNext = hopSize;
          // Unwrap the ring: [write, end) is the oldest part, [0, write) the newest.
          frame.set(ring.subarray(write), 0);
          frame.set(ring.subarray(0, write), frameSize - write);
          onFrame(frame);
        }
      }
    },
    reset() {
      ring.fill(0);
      write = 0;
      untilNext = frameSize;
    },
  };
}
