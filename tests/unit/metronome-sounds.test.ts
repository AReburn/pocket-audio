import { afterEach, describe, expect, it, vi } from 'vitest';
import { ATTACK_SEC, clickEnvelope, createClickPlayer, VOICES, voiceFor, volumeToGain } from '../../src/tabs/Metronome/sounds';

/** Records the automation and start/stop calls the player makes. */
class FakeParam {
  value = 0;
  events: [string, number, number][] = [];
  setValueAtTime(v: number, t: number) {
    this.events.push(['set', v, t]);
    return this;
  }
  linearRampToValueAtTime(v: number, t: number) {
    this.events.push(['linear', v, t]);
    return this;
  }
  exponentialRampToValueAtTime(v: number, t: number) {
    this.events.push(['exp', v, t]);
    return this;
  }
  setTargetAtTime(v: number, t: number, c: number) {
    this.events.push(['target', v, t + c]);
    return this;
  }
}
class FakeNode {
  connected: FakeNode[] = [];
  connect(n: FakeNode) {
    this.connected.push(n);
    return n;
  }
  disconnect() {
    this.connected = [];
  }
}
class FakeGain extends FakeNode {
  gain = new FakeParam();
}
class FakeOsc extends FakeNode {
  type = 'sine';
  frequency = new FakeParam();
  starts: number[] = [];
  stops: (number | undefined)[] = [];
  onended: (() => void) | null = null;
  start(t: number) {
    this.starts.push(t);
  }
  stop(t?: number) {
    this.stops.push(t);
  }
}
function fakeContext() {
  const oscs: FakeOsc[] = [];
  const gains: FakeGain[] = [];
  const ctx = {
    currentTime: 0,
    createOscillator: () => {
      const o = new FakeOsc();
      oscs.push(o);
      return o;
    },
    createGain: () => {
      const g = new FakeGain();
      gains.push(g);
      return g;
    },
  };
  return { ctx: ctx as unknown as BaseAudioContext & { currentTime: number }, oscs, gains, raw: ctx };
}

afterEach(() => vi.useRealTimers());

describe('click voices', () => {
  it('picks accent, beat and subdivision voices', () => {
    expect(voiceFor({ index: 0, sub: 0 }, true)).toBe('accent');
    expect(voiceFor({ index: 0, sub: 0 }, false)).toBe('beat');
    expect(voiceFor({ index: 2, sub: 0 }, true)).toBe('beat');
    expect(voiceFor({ index: 0, sub: 1 }, true)).toBe('sub');
  });

  it('makes the three voices distinct: accent highest and loudest, subdivision quietest', () => {
    expect(VOICES.accent.freq).toBeGreaterThan(VOICES.beat.freq);
    expect(VOICES.beat.freq).toBeGreaterThan(VOICES.sub.freq);
    expect(VOICES.accent.peak).toBeGreaterThan(VOICES.beat.peak);
    expect(VOICES.beat.peak).toBeGreaterThan(VOICES.sub.peak);
    expect(VOICES.accent.peak).toBeLessThanOrEqual(1); // headroom: no clipping at full volume
  });

  it('shortens clicks so they die away before the next tick at high BPM', () => {
    expect(clickEnvelope('accent').length).toBeCloseTo(ATTACK_SEC + VOICES.accent.decay, 12);
    // 300 BPM with 8 subdivisions: a tick every 25 ms.
    for (const voice of ['accent', 'beat', 'sub'] as const) {
      const env = clickEnvelope(voice, 0.025);
      expect(env.length).toBeLessThanOrEqual(0.025 * 0.8 + 1e-12);
      expect(env.attack).toBeGreaterThanOrEqual(0.001); // no instant jump = no pop
    }
  });

  it('maps volume to gain on a squared curve, clamped to 0–1', () => {
    expect(volumeToGain(0)).toBe(0);
    expect(volumeToGain(0.5)).toBe(0.25);
    expect(volumeToGain(1)).toBe(1);
    expect(volumeToGain(2)).toBe(1);
    expect(volumeToGain(-1)).toBe(0);
  });
});

describe('createClickPlayer', () => {
  it('plays each click from silence with a short attack and decay, through the volume bus', () => {
    const { ctx, oscs, gains } = fakeContext();
    const out = new FakeNode();
    const player = createClickPlayer(ctx, out as unknown as AudioNode, 0.5);
    const master = gains[0]!;
    expect(master.gain.value).toBe(0.25);
    expect(master.connected).toEqual([out]);

    player.play('accent', 1, 0.5);
    const osc = oscs[0]!;
    const env = gains[1]!;
    expect(osc.frequency.value).toBe(VOICES.accent.freq);
    expect(osc.connected).toEqual([env]);
    expect(env.connected).toEqual([master]);
    const { attack, length, peak } = clickEnvelope('accent', 0.5);
    expect(env.gain.events).toEqual([
      ['set', 0, 1],
      ['linear', peak, 1 + attack],
      ['exp', peak * 1e-4, 1 + length],
      ['set', 0, 1 + length],
    ]);
    expect(osc.starts).toEqual([1]);
    expect(osc.stops[0]).toBeGreaterThan(1 + length);
  });

  it('changes volume smoothly', () => {
    const { ctx, gains } = fakeContext();
    const player = createClickPlayer(ctx, new FakeNode() as unknown as AudioNode, 1);
    player.setVolume(0.5);
    expect(gains[0]!.gain.events).toEqual([['target', 0.25, 0.015]]);
  });

  it('on stop cancels clicks that have not started and ignores later ones', () => {
    vi.useFakeTimers();
    const { ctx, oscs, gains, raw } = fakeContext();
    const player = createClickPlayer(ctx, new FakeNode() as unknown as AudioNode, 1);
    player.play('beat', 0.98);
    player.play('beat', 1.05);
    raw.currentTime = 1;
    player.stop();
    expect(oscs[0]!.stops).toHaveLength(1); // sounding: rings out
    expect(oscs[1]!.stops).toEqual([expect.any(Number), undefined]); // future: stopped now
    expect(oscs[1]!.connected).toEqual([]);
    player.play('beat', 1.2);
    expect(oscs).toHaveLength(2);
    vi.advanceTimersByTime(200);
    expect(gains[0]!.connected).toEqual([]);
  });
});

describe('group accents (#67)', () => {
  it('gives group starts a voice between the accent and a plain beat, only with the accent on', () => {
    expect(voiceFor({ index: 3, sub: 0 }, true, 6)).toBe('group');
    expect(voiceFor({ index: 0, sub: 0 }, true, 6)).toBe('accent');
    expect(voiceFor({ index: 2, sub: 0 }, true, 7)).toBe('group');
    expect(voiceFor({ index: 4, sub: 0 }, true, 7)).toBe('group');
    expect(voiceFor({ index: 1, sub: 0 }, true, 7)).toBe('beat');
    expect(voiceFor({ index: 3, sub: 0 }, false, 6)).toBe('beat');
    expect(voiceFor({ index: 3, sub: 1 }, true, 6)).toBe('sub');
    expect(voiceFor({ index: 2, sub: 0 }, true, 5)).toBe('beat'); // simple meters are unchanged
    expect(voiceFor({ index: 2, sub: 0 }, true)).toBe('beat');
  });

  it('is softer than the bar accent and louder than a plain beat', () => {
    expect(VOICES.group.peak).toBeLessThan(VOICES.accent.peak);
    expect(VOICES.group.peak).toBeGreaterThan(VOICES.beat.peak);
    expect(VOICES.group.freq).toBeLessThan(VOICES.accent.freq);
    expect(VOICES.group.freq).toBeGreaterThan(VOICES.beat.freq);
  });
});
