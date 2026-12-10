import { describe, expect, it } from 'vitest';
import { createSettingsStore, DEFAULT_SETTINGS, mergeWithDefaults, parseSettings, serializeSettings } from '../../src/state/settings';

const D = DEFAULT_SETTINGS.metronome;
const merged = (metronome: unknown) => mergeWithDefaults({ metronome }, DEFAULT_SETTINGS).metronome;

describe('metronome practice settings (#15)', () => {
  it('defaults: nothing muted, both trainers off', () => {
    expect(D.mutedBeats).toEqual([]);
    expect(D.gap.enabled).toBe(false);
    expect(D.speed.enabled).toBe(false);
  });

  it('keeps valid muted beats and trainer settings', () => {
    const m = {
      mutedBeats: [1, 3],
      gap: { enabled: true, play: 4, mute: 2 },
      speed: { enabled: true, step: 10, bars: 8, target: 200 },
    };
    expect(merged(m)).toMatchObject(m);
  });

  it('replaces invalid muted beats with the default', () => {
    for (const bad of [[-1], [16], [1.5], [1, 1], ['1'], 'x', 3, Array.from({ length: 17 }, (_, i) => i)]) {
      expect(merged({ mutedBeats: bad }).mutedBeats).toEqual([]);
    }
  });

  it('replaces out-of-range trainer values one by one', () => {
    const m = merged({
      gap: { enabled: true, play: 0, mute: 99 },
      speed: { enabled: 'yes', step: 2.5, bars: 0, target: 1000 },
    });
    expect(m.gap).toEqual({ enabled: true, play: D.gap.play, mute: D.gap.mute });
    expect(m.speed).toEqual(D.speed);
  });

  it('persists through the store and survives a reload', () => {
    const storage = new Map<string, string>();
    const backing = {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => void storage.set(k, v),
      removeItem: (k: string) => void storage.delete(k),
    };
    const store = createSettingsStore(backing);
    store.set('metronome.mutedBeats', [2]);
    store.set('metronome.gap', (g) => ({ ...g, enabled: true, play: 3 }));
    store.set('metronome.speed.target', 180);
    store.set('metronome.mutedBeats', [2, 2]); // invalid: ignored
    const reloaded = createSettingsStore(backing).settings.value.metronome;
    expect(reloaded.mutedBeats).toEqual([2]);
    expect(reloaded.gap).toEqual({ enabled: true, play: 3, mute: D.gap.mute });
    expect(reloaded.speed.target).toBe(180);
  });

  it('old stored settings without the new fields get the defaults', () => {
    const old = serializeSettings({ ...DEFAULT_SETTINGS, metronome: { bpm: 90, beatsPerBar: 3, subdivisions: 2, accent: true, volume: 0.5 } as never });
    expect(parseSettings(old).metronome).toEqual({ ...D, bpm: 90, beatsPerBar: 3, subdivisions: 2, volume: 0.5 });
  });
});
