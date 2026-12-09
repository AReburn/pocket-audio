/**
 * AudioWorkletGlobalScope declarations that TypeScript's DOM lib lacks.
 * Only usable inside worklet modules (`src/audio/worklets/*.worklet.ts`);
 * main-thread code uses `AudioWorkletNode` from the DOM lib instead.
 * The scope's `sampleRate`/`currentTime` globals are deliberately not declared
 * here, so main-thread code can't pick them up by accident; pass the rate in
 * `processorOptions` instead.
 */

declare abstract class AudioWorkletProcessor {
  /** Message channel to the `AudioWorkletNode` on the main thread. */
  readonly port: MessagePort;
  constructor(options?: AudioWorkletNodeOptions);
  /** Called once per render quantum (128 frames). Return false to let the processor be garbage-collected. */
  abstract process(
    inputs: Float32Array[][],
    outputs: Float32Array[][],
    parameters: Record<string, Float32Array>,
  ): boolean;
}

declare function registerProcessor(
  name: string,
  processorCtor: new (options: AudioWorkletNodeOptions) => AudioWorkletProcessor,
): void;
