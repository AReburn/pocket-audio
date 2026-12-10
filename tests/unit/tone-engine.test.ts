import { afterEach, describe, expect, it, vi } from 'vitest';
import { FADE_SEC, ToneEngine } from '../../src/tabs/Tone/engine';
import {
  DRONE_GLIDE,
  droneCutoff,
  droneSpec,
  noiseSpec,
  sweepSpec,
  TONE_GLIDE,
  toneSpec,
  volumeToGain,
  type DroneOptions,
  type EngineSpec,
} from '../../src/tabs/Tone/sound';
import { FakeContext, reaches } from './tone-fakes';

const tone = (waveform: OscillatorType, hz: number, volume = 0.5): EngineSpec => ({
  gain: volumeToGain(volume),
  source: toneSpec(waveform, hz),
});

function setup(spec: EngineSpec) {
  const ctx = new FakeContext();
  const engine = new ToneEngine(ctx.asContext, ctx.asDestination, spec);
  const master = ctx.gains[0]!;
  return { ctx, engine, master };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('ToneEngine', () => {
  it('starts one oscillator through the master gain, fading in from silence', () => {
    const { ctx, master } = setup(tone('sine', 440));
    expect(ctx.oscillators).toHaveLength(1);
    const osc = ctx.oscillators[0]!;
    expect(osc.type).toBe('sine');
    expect(osc.frequency.value).toBe(440);
    expect(osc.startedAt).toBe(0);
    expect(reaches(osc, ctx.destination)).toBe(true);
    expect(master.outputs).toEqual([ctx.destination]);

    expect(master.gain.value).toBe(0);
    expect(master.gain.events).toEqual([{ kind: 'target', value: volumeToGain(0.5), time: 0, timeConstant: FADE_SEC / 3 }]);
  });

  it('glides frequency and volume in place without building new nodes', () => {
    const { ctx, engine, master } = setup(tone('sine', 440));
    const nodes = ctx.oscillators.length + ctx.gains.length;
    ctx.currentTime = 1;
    for (const hz of [450, 500, 1000]) engine.update(tone('sine', hz, 0.8));

    expect(ctx.oscillators.length + ctx.gains.length).toBe(nodes);
    const freq = ctx.oscillators[0]!.frequency;
    expect(freq.events.every((e) => e.kind === 'target' && e.timeConstant === TONE_GLIDE)).toBe(true);
    expect(freq.settled).toBe(1000);
    expect(master.gain.settled).toBeCloseTo(volumeToGain(0.8));
    expect(master.gain.events.at(-1)?.timeConstant).toBe(FADE_SEC / 3);
  });

  it('crossfades to a new oscillator when the waveform changes', () => {
    const { ctx, engine } = setup(tone('sine', 440));
    const [oldOsc] = ctx.oscillators;
    ctx.currentTime = 2;
    engine.update(tone('square', 440));

    expect(ctx.oscillators).toHaveLength(2);
    const newOsc = ctx.oscillators[1]!;
    expect(newOsc.type).toBe('square');
    expect(newOsc.startedAt).toBe(2);
    // Gains in creation order: master, then per source its fade (→ master) and one voice gain.
    const oldFade = ctx.gains[1]!;
    const newFade = ctx.gains[3]!;
    expect(newFade.gain.value).toBe(0);
    expect(newFade.gain.settled).toBe(1);
    expect(oldFade.gain.settled).toBe(0);
    expect(oldOsc!.stoppedAt).toBeGreaterThan(2);
    expect(oldOsc!.stoppedAt).toBeLessThan(2.1);

    oldOsc!.end();
    expect(oldOsc!.disconnected).toBe(true);
    expect(oldFade.disconnected).toBe(true);
    expect(newOsc.disconnected).toBe(false);
  });

  it('stops with a fade, then releases its nodes; stop is idempotent and later updates are ignored', () => {
    vi.useFakeTimers();
    const { ctx, engine, master } = setup(tone('triangle', 220));
    const osc = ctx.oscillators[0]!;
    ctx.currentTime = 3;
    engine.stop();
    engine.stop();
    engine.update(tone('sawtooth', 880));

    expect(engine.playing).toBe(false);
    expect(ctx.oscillators).toHaveLength(1);
    expect(master.gain.settled).toBe(0);
    expect(master.gain.events.filter((e) => e.value === 0)).toHaveLength(1);
    expect(osc.stoppedAt).toBeGreaterThan(3 + FADE_SEC);
    expect(osc.frequency.settled).toBe(220);

    expect(master.disconnected).toBe(false);
    vi.advanceTimersByTime(1000);
    expect(master.disconnected).toBe(true);
  });
});

describe('ToneEngine drone', () => {
  const G3 = { root: 55, fifth: true, octave: false, timbre: 'warm' } as const;
  const droneAt = (d: DroneOptions): EngineSpec => ({ gain: volumeToGain(0.5), source: droneSpec(d, 440) });

  it('runs three filtered saws (root, fifth, octave) through one low-pass', () => {
    const { ctx } = setup(droneAt(G3));
    expect(ctx.oscillators.map((o) => o.type)).toEqual(['sawtooth', 'sawtooth', 'sawtooth']);
    expect(ctx.oscillators.map((o) => o.frequency.value)).toEqual([
      expect.closeTo(196, 1),
      expect.closeTo(294, 1),
      expect.closeTo(392, 1),
    ]);
    expect(ctx.filters).toHaveLength(1);
    const filter = ctx.filters[0]!;
    expect(filter.type).toBe('lowpass');
    for (const osc of ctx.oscillators) {
      expect(reaches(osc, filter)).toBe(true);
      expect(reaches(osc, ctx.destination)).toBe(true);
    }
  });

  it('retunes and toggles intervals smoothly in place', () => {
    const { ctx, engine } = setup(droneAt(G3));
    ctx.currentTime = 5;
    engine.update(droneAt({ ...G3, root: 57, octave: true })); // up to A3, add the octave

    expect(ctx.oscillators).toHaveLength(3);
    const [root, fifth, octave] = ctx.oscillators;
    for (const osc of [root!, fifth!, octave!]) {
      expect(osc.frequency.events).toEqual([expect.objectContaining({ kind: 'target', time: 5, timeConstant: DRONE_GLIDE })]);
    }
    expect(root!.frequency.settled).toBeCloseTo(220, 6);
    expect(fifth!.frequency.settled).toBeCloseTo(330, 6);
    expect(octave!.frequency.settled).toBeCloseTo(440, 6);
    expect(ctx.filters[0]!.frequency.events.at(-1)).toMatchObject({ value: droneCutoff(220), timeConstant: DRONE_GLIDE });
    // Gains in creation order: master, the source fade, then one per voice. They fade rather than jump.
    const octaveGain = ctx.gains[4]!;
    expect(octaveGain.gain.value).toBe(0);
    expect(octaveGain.gain.events.at(-1)).toMatchObject({ kind: 'target', timeConstant: FADE_SEC / 3 });
    expect(octaveGain.gain.settled).toBeGreaterThan(0);
  });

  it('crossfades between tone and drone, and between timbres', () => {
    const { ctx, engine } = setup(tone('sine', 440));
    engine.update(droneAt(G3));
    expect(ctx.oscillators).toHaveLength(4);
    expect(ctx.oscillators[0]!.stoppedAt).not.toBeNull();
    engine.update(droneAt({ ...G3, timbre: 'sine' }));
    expect(ctx.oscillators).toHaveLength(7);
    expect(ctx.oscillators.slice(4).map((o) => o.type)).toEqual(['sine', 'sine', 'sine']);
    expect(ctx.oscillators.slice(1, 4).every((o) => o.stoppedAt !== null)).toBe(true);
  });
});

describe('ToneEngine sweep', () => {
  const opts = { from: 20, to: 20_000, seconds: 10, loop: false };
  const sweepAt = (sweep: typeof opts): EngineSpec => ({ gain: volumeToGain(0.5), source: sweepSpec(sweep) });

  it('schedules an exponential ramp on the audio clock through the master gain', () => {
    const { ctx, master } = setup(sweepAt(opts));
    ctx.currentTime = 0;
    expect(ctx.oscillators).toHaveLength(1);
    const osc = ctx.oscillators[0]!;
    expect(osc.type).toBe('sine');
    expect(osc.frequency.events).toEqual([
      { kind: 'set', value: 20, time: 0 },
      { kind: 'exp', value: 20_000, time: 10 },
    ]);
    expect(reaches(osc, ctx.destination)).toBe(true);
    expect(master.outputs).toEqual([ctx.destination]);
  });

  it('reports the frequency from the audio clock and ends a one-shot sweep with a fade', () => {
    const { ctx, engine } = setup(sweepAt(opts));
    const sourceFade = ctx.gains[1]!;
    expect(sourceFade.gain.events.at(-1)).toMatchObject({ kind: 'target', value: 0, time: 10 });
    ctx.currentTime = 5;
    expect(engine.sweepPosition()!.hz).toBeCloseTo(Math.sqrt(20 * 20_000));
    expect(engine.sweepPosition()!.done).toBe(false);
    ctx.currentTime = 10.5;
    expect(engine.sweepPosition()!.done).toBe(true);
  });

  it('keeps a looping sweep scheduled ahead and tops it up on a timer', () => {
    vi.useFakeTimers();
    const { ctx, engine } = setup(sweepAt({ ...opts, seconds: 4, loop: true }));
    const osc = ctx.oscillators[0]!;
    const ramps = () => osc.frequency.events.filter((e) => e.kind === 'exp').length;
    expect(ramps()).toBe(6); // passes starting at 0, 4, ..., 20 (the 20 s horizon)
    ctx.currentTime = 16;
    vi.advanceTimersByTime(2000);
    expect(ramps()).toBe(10);
    expect(osc.frequency.events.filter((e) => e.kind === 'exp').map((e) => e.time).slice(0, 3)).toEqual([4, 8, 12]);
    expect(ctx.gains[1]!.gain.events.every((e) => e.value !== 0 || e.time === 0)).toBe(true); // looping never fades out
    engine.stop();
    vi.advanceTimersByTime(60_000);
    expect(ramps()).toBe(10); // the timer is gone
  });

  it('restarts in place when the sweep changes, without building new nodes', () => {
    const { ctx, engine } = setup(sweepAt(opts));
    ctx.currentTime = 3;
    engine.update(sweepAt({ ...opts, from: 100, to: 1000, seconds: 5 }));
    expect(ctx.oscillators).toHaveLength(1);
    const osc = ctx.oscillators[0]!;
    expect(osc.frequency.cancelledFrom).toEqual([3]);
    expect(osc.frequency.events.filter((e) => e.time >= 3)).toEqual([
      { kind: 'set', value: 100, time: 3 },
      { kind: 'exp', value: 1000, time: 8 },
    ]);
    expect(engine.sweepPosition()).toMatchObject({ elapsed: 0, done: false });
    // An unchanged spec leaves the running sweep alone.
    ctx.currentTime = 4;
    engine.update(sweepAt({ ...opts, from: 100, to: 1000, seconds: 5 }));
    expect(osc.frequency.cancelledFrom).toEqual([3]);
  });

  it('crossfades to and from other sources and releases its oscillator on stop', () => {
    const { ctx, engine } = setup(sweepAt(opts));
    const sweepOsc = ctx.oscillators[0]!;
    engine.update(tone('sine', 440));
    expect(sweepOsc.stoppedAt).not.toBeNull();
    expect(ctx.oscillators).toHaveLength(2);
    expect(engine.sweepPosition()).toBeNull();
    sweepOsc.end();
    expect(sweepOsc.disconnected).toBe(true);
  });
});

describe('ToneEngine noise', () => {
  const noiseAt = (color: 'white' | 'pink', volume = 0.5): EngineSpec => ({ gain: volumeToGain(volume), source: noiseSpec(color) });

  it('loops one generated buffer through the master gain', () => {
    const { ctx, master } = setup(noiseAt('pink'));
    expect(ctx.oscillators).toHaveLength(0);
    expect(ctx.bufferSources).toHaveLength(1);
    const node = ctx.bufferSources[0]!;
    expect(node.loop).toBe(true);
    expect(node.startedAt).toBe(0);
    expect(node.buffer!.data.some((v) => v !== 0)).toBe(true);
    expect(reaches(node, ctx.destination)).toBe(true);
    expect(master.outputs).toEqual([ctx.destination]);
  });

  it('generates each colour once per context, even across restarts and crossfades', () => {
    const { ctx, engine } = setup(noiseAt('pink'));
    expect(ctx.buffers).toHaveLength(1);
    engine.update(noiseAt('white'));
    expect(ctx.buffers).toHaveLength(2);
    engine.update(noiseAt('pink'));
    expect(ctx.buffers).toHaveLength(2);
    expect(ctx.bufferSources).toHaveLength(3);
    expect(ctx.bufferSources[0]!.buffer).toBe(ctx.bufferSources[2]!.buffer);
    expect(ctx.bufferSources[0]!.stoppedAt).not.toBeNull();
    engine.stop();
    new ToneEngine(ctx.asContext, ctx.asDestination, noiseAt('white')).stop();
    expect(ctx.buffers).toHaveLength(2);
  });

  it('follows volume in place and fades out on stop', () => {
    const { ctx, engine, master } = setup(noiseAt('white'));
    ctx.currentTime = 1;
    engine.update(noiseAt('white', 1));
    expect(ctx.bufferSources).toHaveLength(1);
    expect(master.gain.settled).toBeCloseTo(volumeToGain(1));
    engine.stop();
    const node = ctx.bufferSources[0]!;
    expect(node.stoppedAt).toBeGreaterThan(1);
    expect(master.gain.settled).toBe(0);
    node.end();
    expect(node.disconnected).toBe(true);
  });
});
