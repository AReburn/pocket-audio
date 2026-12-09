import { effect } from '@preact/signals';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SETTINGS,
  SETTINGS_VERSION,
  STORAGE_KEY,
  createSettingsStore,
  getPath,
  mergeWithDefaults,
  migrate,
  parseSettings,
  serializeSettings,
  setPath,
  type StorageLike,
} from '../../src/state/settings';

function memoryStorage(initial?: string): StorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>();
  if (initial !== undefined) data.set(STORAGE_KEY, initial);
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
  };
}

const stored = (settings: unknown, version = SETTINGS_VERSION) => JSON.stringify({ version, settings });

describe('parseSettings', () => {
  it('returns defaults for missing data', () => {
    expect(parseSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings('')).toEqual(DEFAULT_SETTINGS);
  });

  it.each(['{', 'null', '42', '"text"', '[]', '{"version":1}', '{"version":1,"settings":null}'])(
    'falls back to defaults for corrupt data %j',
    (text) => {
      expect(parseSettings(text)).toEqual(DEFAULT_SETTINGS);
    },
  );

  it('round-trips through serializeSettings', () => {
    const s = setPath(setPath(DEFAULT_SETTINGS, 'a4', 442), 'metronome.bpm', 133);
    expect(parseSettings(serializeSettings(s))).toEqual(s);
  });

  it('keeps valid values and fills in new keys from defaults', () => {
    const s = parseSettings(stored({ a4: 442, metronome: { bpm: 90 } }));
    expect(s.a4).toBe(442);
    expect(s.metronome).toEqual({ ...DEFAULT_SETTINGS.metronome, bpm: 90 });
    expect(s.tone).toEqual(DEFAULT_SETTINGS.tone);
  });
});

describe('mergeWithDefaults', () => {
  it('drops unknown keys and replaces mistyped, non-finite or invalid values', () => {
    const merged = mergeWithDefaults(
      {
        a4: 'loud',
        extra: true,
        metronome: { bpm: Number.NaN, beatsPerBar: 3.5, subdivisions: 2, accent: 'yes' },
        tuner: 'banjo',
        tone: { waveform: 'custom', frequency: 1e9, gain: 0.25 },
      },
      DEFAULT_SETTINGS,
    );
    expect(merged).toEqual({
      ...DEFAULT_SETTINGS,
      metronome: { ...DEFAULT_SETTINGS.metronome, subdivisions: 2 },
      tone: { ...DEFAULT_SETTINGS.tone, gain: 0.25 },
    });
    expect(merged).not.toHaveProperty('extra');
  });

  it('enforces ranges', () => {
    expect(mergeWithDefaults({ a4: 300 }, DEFAULT_SETTINGS).a4).toBe(440);
    expect(mergeWithDefaults({ a4: 432 }, DEFAULT_SETTINGS).a4).toBe(432);
    expect(mergeWithDefaults({ metronome: { bpm: 1000 } }, DEFAULT_SETTINGS).metronome.bpm).toBe(100);
  });

  it('does not share structure with the input', () => {
    const raw = { metronome: { bpm: 90 } };
    const merged = mergeWithDefaults(raw, DEFAULT_SETTINGS);
    expect(merged.metronome).not.toBe(raw.metronome);
  });
});

describe('migrate', () => {
  it('treats a bare object as unversioned (v0) data', () => {
    expect(parseSettings(JSON.stringify({ a4: 441 })).a4).toBe(441);
  });

  it('runs each step from the stored version to the current one', () => {
    const migrations = {
      1: (d: unknown) => ({ ...(d as object), renamed: (d as { old: number }).old }),
      2: (d: unknown) => ({ ...(d as object), doubled: (d as { renamed: number }).renamed * 2 }),
    };
    expect(migrate({ version: 1, settings: { old: 4 } }, migrations, 3)).toEqual({ old: 4, renamed: 4, doubled: 8 });
    expect(migrate({ version: 2, settings: { renamed: 5 } }, migrations, 3)).toEqual({ renamed: 5, doubled: 10 });
  });

  it('gives up (defaults) when no migration exists for an old version', () => {
    expect(migrate({ version: 0, settings: {} }, {}, 2)).toBeUndefined();
    expect(parseSettings(stored({ a4: 441 }, -5))).toEqual(DEFAULT_SETTINGS);
  });

  it('salvages data written by a newer version', () => {
    expect(parseSettings(stored({ a4: 441, futureThing: 1 }, SETTINGS_VERSION + 1)).a4).toBe(441);
  });
});

describe('getPath / setPath', () => {
  it('reads and writes nested values without mutating', () => {
    const next = setPath(DEFAULT_SETTINGS, 'tone.gain', 0.1);
    expect(getPath(next, 'tone.gain')).toBe(0.1);
    expect(DEFAULT_SETTINGS.tone.gain).toBe(0.5);
    expect(next.metronome).toBe(DEFAULT_SETTINGS.metronome); // untouched branches are shared
    expect(getPath(next, 'tone')).toEqual({ ...DEFAULT_SETTINGS.tone, gain: 0.1 });
  });
});

describe('createSettingsStore', () => {
  it('loads from storage and saves on every change', () => {
    const storage = memoryStorage(stored({ a4: 442 }));
    const store = createSettingsStore(storage);
    expect(store.get('a4')).toBe(442);

    store.set('metronome.bpm', 150);
    store.set('metronome.bpm', (b) => b + 1);
    expect(store.get('metronome.bpm')).toBe(151);
    expect(JSON.parse(storage.data.get(STORAGE_KEY)!)).toEqual({
      version: SETTINGS_VERSION,
      settings: setPath(setPath(DEFAULT_SETTINGS, 'a4', 442), 'metronome.bpm', 151),
    });

    // A new store (app restart) sees the saved values.
    expect(createSettingsStore(storage).get('metronome.bpm')).toBe(151);
  });

  it('notifies signal subscribers only on real changes', () => {
    const store = createSettingsStore(memoryStorage());
    const seen: number[] = [];
    const dispose = effect(() => void seen.push(store.settings.value.a4));
    store.set('a4', 441);
    store.set('a4', 441);
    store.set('a4', 442);
    dispose();
    expect(seen).toEqual([440, 441, 442]);
  });

  it('rejects invalid writes and sanitizes subtree writes', () => {
    const store = createSettingsStore(memoryStorage());
    store.set('metronome.bpm', Number.NaN);
    store.set('metronome.bpm', 5000);
    store.set('a4', 'x' as unknown as number);
    expect(store.get('metronome.bpm')).toBe(100);
    expect(store.get('a4')).toBe(440);

    store.set('tone', { ...DEFAULT_SETTINGS.tone, waveform: 'square', frequency: -1, gain: 0.2 });
    expect(store.get('tone')).toEqual({ ...DEFAULT_SETTINGS.tone, waveform: 'square', frequency: 440, gain: 0.2 });
  });

  it('survives corrupt storage and storage that throws', () => {
    expect(createSettingsStore(memoryStorage('{not json')).settings.value).toEqual(DEFAULT_SETTINGS);

    const throwing: StorageLike = {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => {},
    };
    const store = createSettingsStore(throwing);
    expect(store.get('a4')).toBe(440);
    store.set('a4', 441); // write fails silently, memory value still updates
    expect(store.get('a4')).toBe(441);
  });

  it('resets to defaults and reloads from storage', () => {
    const storage = memoryStorage();
    const store = createSettingsStore(storage);
    store.set('tuner.preset', 'banjo-open-g');
    store.reset();
    expect(store.settings.value).toEqual(DEFAULT_SETTINGS);

    storage.setItem(STORAGE_KEY, stored({ a4: 435 }));
    store.reload();
    expect(store.get('a4')).toBe(435);
  });

  it('works without storage', () => {
    const store = createSettingsStore(null);
    store.set('tone.waveform', 'triangle');
    expect(store.get('tone.waveform')).toBe('triangle');
  });
});
