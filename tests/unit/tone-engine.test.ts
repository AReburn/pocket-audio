import { afterEach, describe, expect, it, vi } from 'vitest';
import { FADE_SEC, ToneEngine } from '../../src/tabs/Tone/engine';
import {
  DRONE_GLIDE,
  droneCutoff,
  droneSpec,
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
