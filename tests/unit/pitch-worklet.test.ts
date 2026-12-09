import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createFramer } from '../../src/audio/worklets/framer';
import { PITCH_PROCESSOR, frameSizeFor, hopSizeFor, type PitchReading } from '../../src/audio/worklets/pitch-protocol';
import { centsBetween } from '../../src/dsp/notes';
import { sine } from '../helpers/signals';

describe('createFramer', () => {
  const ramp = (from: number, n: number) => Float32Array.from({ length: n }, (_, i) => from + i);

  it('emits the latest frame every hop once the first frame has filled, oldest sample first', () => {
    const framer = createFramer(8, 3);
    const frames: number[][] = [];
    framer.push(ramp(0, 20), (f) => frames.push([...f]));
    expect(frames).toEqual([
      [0, 1, 2, 3, 4, 5, 6, 7],
      [3, 4, 5, 6, 7, 8, 9, 10],
      [6, 7, 8, 9, 10, 11, 12, 13],
      [9, 10, 11, 12, 13, 14, 15, 16],
      [12, 13, 14, 15, 16, 17, 18, 19],
    ]);
  });

  it('gives the same frames however the input is split into blocks', () => {
    const whole: number[][] = [];
    createFramer(16, 5).push(ramp(0, 100), (f) => whole.push([...f]));
    const split: number[][] = [];
    const framer = createFramer(16, 5);
    for (let i = 0; i < 100; i += 7) framer.push(ramp(i, Math.min(7, 100 - i)), (f) => split.push([...f]));
    expect(split).toEqual(whole);
  });

  it('overlaps frames at the worklet sizes and starts over after reset', () => {
    expect(hopSizeFor(48_000)).toBeLessThan(frameSizeFor(48_000));
    const framer = createFramer(4, 2);
    let count = 0;
    framer.push(ramp(0, 3), () => count++);
    framer.reset();
    framer.push(ramp(0, 3), () => count++);
    expect(count).toBe(0);
    framer.push(ramp(3, 1), () => count++);
    expect(count).toBe(1);
  });

  it('rejects invalid sizes', () => {
    expect(() => createFramer(0, 1)).toThrow(RangeError);
    expect(() => createFramer(8, 0.5)).toThrow(RangeError);
  });
});

describe('pitch worklet processor', () => {
  type Processor = { port: { postMessage(m: unknown): void; onmessage: ((e: { data: unknown }) => void) | null }; process(inputs: Float32Array[][]): boolean };
  type Ctor = new (opts: { processorOptions?: unknown }) => Processor;
  const registered = new Map<string, Ctor>();
  const g = globalThis as Record<string, unknown>;

  beforeAll(async () => {
    g.AudioWorkletProcessor = class {
      port = { postMessage: (_m: unknown) => {}, onmessage: null };
    };
    g.registerProcessor = (name: string, ctor: Ctor) => registered.set(name, ctor);
    await import('../../src/audio/worklets/pitch.worklet');
  });
  afterAll(() => {
    delete g.AudioWorkletProcessor;
    delete g.registerProcessor;
  });

  /** Run `seconds` of `signal` through a processor in 128-sample render quanta. */
  function run(sampleRate: number, seconds: number, signal: Float32Array) {
    const Processor = registered.get(PITCH_PROCESSOR)!;
    const proc = new Processor({
      processorOptions: { sampleRate, frameSize: frameSizeFor(sampleRate), hopSize: hopSizeFor(sampleRate) },
    });
    const posted: PitchReading[] = [];
    proc.port.postMessage = (m) => posted.push(m as PitchReading);
    const blocks = Math.floor((sampleRate * seconds) / 128);
    for (let b = 0; b < blocks; b++) {
      expect(proc.process([[signal.subarray(b * 128, b * 128 + 128)]])).toBe(true);
    }
    return { proc, posted };
  }

  it('registers under the shared name', () => {
    expect(registered.has(PITCH_PROCESSOR)).toBe(true);
  });

  it('posts { frequency, clarity, rms } about 30 times a second', () => {
    const sampleRate = 48_000;
    const { posted } = run(sampleRate, 2, sine(196, sampleRate, sampleRate * 2, 0.4));
    expect(posted.length).toBeGreaterThanOrEqual(57);
    expect(posted.length).toBeLessThanOrEqual(60);
    for (const r of posted) {
      expect(Object.keys(r).sort()).toEqual(['clarity', 'frequency', 'rms']);
      expect(Math.abs(centsBetween(r.frequency!, 196))).toBeLessThan(0.5);
      expect(r.rms).toBeCloseTo(0.4 / Math.SQRT2, 2);
    }
  });

  it('works at 44.1 kHz and stays quiet without input', () => {
    const { proc, posted } = run(44_100, 1, sine(82.41, 44_100, 44_100, 0.4));
    expect(posted.length).toBeGreaterThanOrEqual(28);
    expect(Math.abs(centsBetween(posted.at(-1)!.frequency!, 82.41))).toBeLessThan(0.5);
    const before = posted.length;
    for (let i = 0; i < 100; i++) proc.process([[]]);
    expect(posted.length).toBe(before);
  });

  it('ends itself after a stop command', () => {
    const { proc } = run(48_000, 0.1, sine(440, 48_000, 4800, 0.4));
    proc.port.onmessage?.({ data: { type: 'stop' } });
    expect(proc.process([[new Float32Array(128)]])).toBe(false);
  });
});
