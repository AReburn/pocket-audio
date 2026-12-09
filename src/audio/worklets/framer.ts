/**
 * Slices a stream of audio blocks (128-sample render quanta in a worklet) into
 * overlapping analysis frames. Pure, so it is unit tested directly.
 */
export class Framer {
  readonly frameSize: number;
  readonly hopSize: number;
  private readonly ring: Float32Array;
  private readonly frame: Float32Array;
  private write = 0;
  private untilNext: number;

  /** Emit the latest `frameSize` samples every `hopSize` samples (first once the frame has filled). */
  constructor(frameSize: number, hopSize: number) {
    if (!(Number.isInteger(frameSize) && frameSize > 0 && Number.isInteger(hopSize) && hopSize > 0)) {
      throw new RangeError(`Invalid frame ${frameSize} / hop ${hopSize}`);
    }
    this.frameSize = frameSize;
    this.hopSize = hopSize;
    this.ring = new Float32Array(frameSize);
    this.frame = new Float32Array(frameSize);
    this.untilNext = frameSize;
  }

  /**
   * Append `samples`. `onFrame` gets the most recent `frameSize` samples,
   * oldest first, in a buffer that is reused: copy it if you keep it.
   */
  push(samples: Float32Array, onFrame: (frame: Float32Array) => void): void {
    const { ring, frameSize } = this;
    for (let i = 0; i < samples.length; i++) {
      ring[this.write] = samples[i]!;
      this.write = (this.write + 1) % frameSize;
      if (--this.untilNext === 0) {
        this.untilNext = this.hopSize;
        // Unwrap the ring: [write, end) is the oldest part, [0, write) the newest.
        this.frame.set(ring.subarray(this.write), 0);
        this.frame.set(ring.subarray(0, this.write), frameSize - this.write);
        onFrame(this.frame);
      }
    }
  }

  /** Forget buffered audio (e.g. after the input was reconnected). */
  reset(): void {
    this.ring.fill(0);
    this.write = 0;
    this.untilNext = this.frameSize;
  }
}
