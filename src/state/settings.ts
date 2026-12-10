/**
 * Persisted user settings (#6).
 *
 * One signal-backed store, saved to localStorage as `{ version, settings }`.
 * Loading migrates old versions, merges with defaults and drops anything that
 * is missing, mistyped or out of range, so bad data can never crash the app.
 *
 * Adding a setting: add it to `Settings` and `DEFAULT_SETTINGS` (and optionally
 * `VALIDATORS`). Additive changes need no version bump; stored data simply
 * picks up the new default. Renames or meaning changes need a bump of
 * `SETTINGS_VERSION` plus an entry in `MIGRATIONS`.
 */
import { signal, useComputed, type ReadonlySignal, type Signal } from '@preact/signals';
import { useMemo } from 'preact/hooks';
import { MAX_BPM, MIN_BPM } from '../dsp/tempo';

/** A saved Metronome setup (#16): tempo, meter, muted beats and trainer settings under a name. */
export interface MetronomePreset {
  id: string;
  name: string;
  bpm: number;
  beatsPerBar: number;
  subdivisions: number;
  mutedBeats: number[];
  gap: { enabled: boolean; play: number; mute: number };
  speed: { enabled: boolean; step: number; bars: number; target: number };
}

export interface Settings {
  /** Concert pitch reference shared by Tuner, Tone and Analyzer, in Hz. */
  a4: number;
  metronome: {
    bpm: number;
    beatsPerBar: number;
    subdivisions: number;
    accent: boolean;
    volume: number;
    /** Silent beats (0-based indices within the bar), tapped on the beat dots (#15). */
    mutedBeats: number[];
    /** Gap trainer: play `play` bars, then mute `mute` bars, repeating. */
    gap: { enabled: boolean; play: number; mute: number };
    /** Speed trainer: add `step` BPM every `bars` bars, up to `target`. */
    speed: { enabled: boolean; step: number; bars: number; target: number };
    /** Saved setups, in the order they were first saved (#16). */
    presets: MetronomePreset[];
  };
  tuner: { preset: string };
  tone: {
    waveform: OscillatorType;
    /** Tone frequency in Hz (the source of truth while `entry` is `'hz'`). */
    frequency: number;
    /** Volume as a 0–1 slider position; the Tone tab maps it to a capped output gain. */
    gain: number;
    /** How the tone is set: by Hz, or by note + cents (then `note`/`cents` are the source of truth). */
    entry: 'hz' | 'note';
    /** MIDI note for note entry (C1–B9). */
    note: number;
    /** Fine-tune for note entry, in cents. */
    cents: number;
    /** Single tone or drone (root plus optional fifth and octave). */
    mode: 'tone' | 'drone';
    /** Drone root (MIDI, C1–B6), optional pure fifth and octave above it, and timbre (filtered saw or sine). */
    drone: { root: number; fifth: boolean; octave: boolean; timbre: 'warm' | 'sine' };
    /** What the tab plays: a tone (or drone, see `mode`), a log frequency sweep or noise. */
    signal: 'tone' | 'sweep' | 'noise';
    /** Log sweep from `from` to `to` (Hz, either direction) over `seconds`, optionally repeating. */
    sweep: { from: number; to: number; seconds: number; loop: boolean };
    /** Noise colour. */
    noise: 'white' | 'pink';
  };
  /**
   * Spectrum resolution (bands per octave: 3, 6, 12 or 24), whether the peak-hold trace is shown,
   * the graph (spectrum or oscilloscope), and the dB(A) calibration offset: dB added to the A-weighted
   * dBFS level to estimate sound pressure level (0 = not calibrated).
   */
  analyzer: { bandsPerOctave: number; peakHold: boolean; view: 'spectrum' | 'scope'; calibrationDb: number };
}

export const DEFAULT_SETTINGS: Settings = {
  a4: 440,
  metronome: {
    bpm: 100,
    beatsPerBar: 4,
    subdivisions: 1,
    accent: true,
    volume: 0.8,
    mutedBeats: [],
    gap: { enabled: false, play: 2, mute: 1 },
    speed: { enabled: false, step: 5, bars: 4, target: 160 },
    presets: [],
  },
  tuner: { preset: 'chromatic' },
  tone: {
    waveform: 'sine',
    frequency: 440,
    gain: 0.5,
    entry: 'hz',
    note: 69,
    cents: 0,
    mode: 'tone',
    drone: { root: 55, fifth: true, octave: false, timbre: 'warm' }, // G3: banjo-friendly
    signal: 'tone',
    sweep: { from: 20, to: 20_000, seconds: 10, loop: false },
    noise: 'pink',
  },
  analyzer: { bandsPerOctave: 12, peakHold: true, view: 'spectrum', calibrationDb: 0 },
};

/** Version written with the data. Bump it (and add a migration) for breaking changes. */
export const SETTINGS_VERSION = 1;

/** localStorage key. */
export const STORAGE_KEY = 'pocket-audio:settings';

// ---------------------------------------------------------------------------
// Typed dotted paths: 'a4' | 'metronome' | 'metronome.bpm' | ...

type PathsOf<T> = {
  [K in keyof T & string]: T[K] extends readonly unknown[]
    ? K
    : T[K] extends object
      ? K | `${K}.${PathsOf<T[K]>}`
      : K;
}[keyof T & string];

type ValueAt<T, P extends string> = P extends `${infer K}.${infer Rest}`
  ? K extends keyof T
    ? ValueAt<T[K], Rest>
    : never
  : P extends keyof T
    ? T[P]
    : never;

/** Every valid dotted path into `Settings`, e.g. `'metronome.bpm'`. */
export type SettingPath = PathsOf<Settings>;
/** The type stored at a path, e.g. `SettingValue<'metronome.bpm'>` is `number`. */
export type SettingValue<P extends SettingPath> = ValueAt<Settings, P>;

// ---------------------------------------------------------------------------
// Validation, migration and merging (pure, unit tested)

const inRange = (min: number, max: number) => (v: unknown) => typeof v === 'number' && v >= min && v <= max;
const intInRange = (min: number, max: number) => (v: unknown) => Number.isInteger(v) && inRange(min, max)(v);

/** A list of distinct beat indices, each 0–15. */
const isMutedBeats = (v: unknown) =>
  Array.isArray(v) && v.length <= 16 && v.every((n, i) => intInRange(0, 15)(n) && v.indexOf(n) === i);

/** Most presets kept, and the longest name. */
export const MAX_PRESETS = 30;
export const MAX_PRESET_NAME = 40;

/** A list of well-formed, uniquely identified presets (#16). One bad entry rejects the list. */
const isPresets = (v: unknown): boolean => {
  if (!Array.isArray(v) || v.length > MAX_PRESETS) return false;
  const ids = new Set<unknown>();
  return v.every((p) => {
    if (!isPlainObject(p) || ids.has(p.id)) return false;
    ids.add(p.id);
    const { gap, speed } = p;
    return (
      typeof p.id === 'string' &&
      p.id.length > 0 &&
      typeof p.name === 'string' &&
      p.name.trim().length > 0 &&
      p.name.length <= MAX_PRESET_NAME &&
      inRange(MIN_BPM, MAX_BPM)(p.bpm) &&
      intInRange(1, 16)(p.beatsPerBar) &&
      intInRange(1, 8)(p.subdivisions) &&
      isMutedBeats(p.mutedBeats) &&
      isPlainObject(gap) &&
      typeof gap.enabled === 'boolean' &&
      intInRange(1, 16)(gap.play) &&
      intInRange(1, 16)(gap.mute) &&
      isPlainObject(speed) &&
      typeof speed.enabled === 'boolean' &&
      intInRange(1, 50)(speed.step) &&
      intInRange(1, 64)(speed.bars) &&
      intInRange(MIN_BPM, MAX_BPM)(speed.target)
    );
  });
};

/**
 * Extra checks beyond "same type as the default". A stored value failing its
 * validator is replaced by the default.
 */
export const VALIDATORS: Partial<Record<SettingPath, (value: unknown) => boolean>> = {
  a4: inRange(400, 480),
  'metronome.bpm': inRange(MIN_BPM, MAX_BPM),
  'metronome.beatsPerBar': intInRange(1, 16),
  'metronome.subdivisions': intInRange(1, 8),
  'metronome.volume': inRange(0, 1),
  'metronome.mutedBeats': isMutedBeats,
  'metronome.gap.play': intInRange(1, 16),
  'metronome.gap.mute': intInRange(1, 16),
  'metronome.speed.step': intInRange(1, 50),
  'metronome.speed.bars': intInRange(1, 64),
  'metronome.speed.target': intInRange(MIN_BPM, MAX_BPM),
  'metronome.presets': isPresets,
  'tone.waveform': (v) => v === 'sine' || v === 'square' || v === 'triangle' || v === 'sawtooth',
  'tone.frequency': inRange(20, 20_000),
  'tone.gain': inRange(0, 1),
  'tone.entry': (v) => v === 'hz' || v === 'note',
  'tone.note': intInRange(24, 131),
  'tone.cents': inRange(-50, 50),
  'tone.mode': (v) => v === 'tone' || v === 'drone',
  'tone.drone.root': intInRange(24, 95),
  'tone.drone.timbre': (v) => v === 'warm' || v === 'sine',
  'tone.signal': (v) => v === 'tone' || v === 'sweep' || v === 'noise',
  'tone.sweep.from': inRange(20, 20_000),
  'tone.sweep.to': inRange(20, 20_000),
  'tone.sweep.seconds': inRange(1, 120),
  'tone.noise': (v) => v === 'white' || v === 'pink',
  'analyzer.bandsPerOctave': (v) => v === 3 || v === 6 || v === 12 || v === 24,
  'analyzer.view': (v) => v === 'spectrum' || v === 'scope',
  'analyzer.calibrationDb': inRange(0, 160),
};

/** Upgrade functions: `MIGRATIONS[n]` turns version-n data into version n+1. */
export type Migrations = Record<number, (data: unknown) => unknown>;

export const MIGRATIONS: Migrations = {
  // v0 = unversioned settings object (never shipped; kept as the template for future migrations).
  0: (data) => data,
};

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * Bring stored data up to `target`. Accepts `{ version, settings }` or a bare
 * (unversioned, v0) settings object. Data from a newer version is returned
 * as-is and left for `mergeWithDefaults` to salvage.
 */
export function migrate(raw: unknown, migrations: Migrations = MIGRATIONS, target = SETTINGS_VERSION): unknown {
  let version = 0;
  let data: unknown = raw;
  if (isPlainObject(raw) && typeof raw.version === 'number' && 'settings' in raw) {
    version = raw.version;
    data = raw.settings;
  }
  while (version < target) {
    const step = migrations[version];
    if (!step) return undefined; // No path forward: fall back to defaults.
    data = step(data);
    version++;
  }
  return data;
}

/**
 * Deep-merge `raw` over `defaults`. Keys absent from the defaults are dropped;
 * values whose type differs from the default, non-finite numbers and values
 * rejected by `validators` are replaced by the default.
 */
export function mergeWithDefaults<T extends object>(
  raw: unknown,
  defaults: T,
  validators: Partial<Record<string, (value: unknown) => boolean>> = VALIDATORS,
  prefix = '',
): T {
  const src = isPlainObject(raw) ? raw : {};
  const out: Record<string, unknown> = {};
  for (const [key, def] of Object.entries(defaults)) {
    const path = prefix + key;
    const value = src[key];
    if (isPlainObject(def)) {
      out[key] = mergeWithDefaults(value, def, validators, `${path}.`);
    } else {
      const typeOk = Array.isArray(def) ? Array.isArray(value) : typeof value === typeof def;
      const finite = typeof value !== 'number' || Number.isFinite(value);
      out[key] = typeOk && finite && (validators[path]?.(value) ?? true) ? value : def;
    }
  }
  return out as T;
}

/** Parse the stored JSON string (or null) into valid settings. Never throws. */
export function parseSettings(text: string | null | undefined): Settings {
  if (!text) return DEFAULT_SETTINGS;
  try {
    return mergeWithDefaults(migrate(JSON.parse(text)), DEFAULT_SETTINGS);
  } catch {
    return DEFAULT_SETTINGS;
  }
}

/** The string written to storage. */
export function serializeSettings(s: Settings): string {
  return JSON.stringify({ version: SETTINGS_VERSION, settings: s });
}

export function getPath<P extends SettingPath>(s: Settings, path: P): SettingValue<P> {
  let cur: unknown = s;
  for (const key of path.split('.')) cur = (cur as Record<string, unknown>)[key];
  return cur as SettingValue<P>;
}

/** Immutable set: returns a new object with fresh copies along the path only. */
export function setPath<P extends SettingPath>(s: Settings, path: P, value: SettingValue<P>): Settings {
  const keys = path.split('.');
  const write = (obj: Record<string, unknown>, i: number): Record<string, unknown> => {
    const key = keys[i]!;
    const next = i === keys.length - 1 ? value : write(obj[key] as Record<string, unknown>, i + 1);
    return { ...obj, [key]: next };
  };
  return write(s as unknown as Record<string, unknown>, 0) as unknown as Settings;
}

// ---------------------------------------------------------------------------
// Store

/** The subset of the Web Storage API the store uses. */
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export type SettingUpdate<P extends SettingPath> = SettingValue<P> | ((prev: SettingValue<P>) => SettingValue<P>);

export interface SettingsStore {
  /** Current settings. Read `.value` in a component to subscribe to every change. */
  readonly settings: ReadonlySignal<Settings>;
  get<P extends SettingPath>(path: P): SettingValue<P>;
  /** Set one value (or update it from the previous one) and save. Invalid values are ignored. */
  set<P extends SettingPath>(path: P, update: SettingUpdate<P>): void;
  /** Restore defaults and save. */
  reset(): void;
  /** Re-read from storage (e.g. after another window changed it). */
  reload(): void;
}

/** Create a store backed by `storage` (null = in-memory only). Exposed for tests. */
export function createSettingsStore(storage: StorageLike | null): SettingsStore {
  const read = (): Settings => {
    try {
      return parseSettings(storage?.getItem(STORAGE_KEY));
    } catch {
      return DEFAULT_SETTINGS;
    }
  };
  const state: Signal<Settings> = signal(read());

  const save = (s: Settings) => {
    try {
      storage?.setItem(STORAGE_KEY, serializeSettings(s));
    } catch {
      // Quota exceeded or storage disabled (private mode): keep working in memory.
    }
  };

  return {
    settings: state,
    get: (path) => getPath(state.value, path),
    set(path, update) {
      const prev = getPath(state.peek(), path);
      const value =
        typeof update === 'function' ? (update as (p: typeof prev) => typeof prev)(prev) : update;
      if (Object.is(value, prev)) return;
      let next = setPath(state.peek(), path, value);
      // Re-validate so a bad write (NaN, out of range, wrong type) is never stored.
      const clean = getPath(mergeWithDefaults(next, DEFAULT_SETTINGS), path);
      if (isPlainObject(value)) next = setPath(state.peek(), path, clean); // Fix invalid fields of a subtree.
      else if (!Object.is(clean, value)) return; // Reject an invalid leaf write.
      state.value = next;
      save(next);
    },
    reset() {
      state.value = DEFAULT_SETTINGS;
      save(DEFAULT_SETTINGS);
    },
    reload() {
      state.value = read();
    },
  };
}

function browserStorage(): StorageLike | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null; // Access can throw when storage is blocked.
  }
}

/** The app-wide store. */
export const settingsStore: SettingsStore = createSettingsStore(browserStorage());

if (typeof addEventListener === 'function') {
  // Keep several open windows/tabs of the app in sync.
  addEventListener('storage', (e: StorageEvent) => {
    if (e.key === STORAGE_KEY || e.key === null) settingsStore.reload();
  });
}

/** All settings as a signal. Read `.value` inside a component or `effect()` to subscribe. */
export const settings: ReadonlySignal<Settings> = settingsStore.settings;

/** Read one setting outside of components (not reactive). */
export function getSetting<P extends SettingPath>(path: P): SettingValue<P> {
  return settingsStore.get(path);
}

/** Write one setting and persist it. Accepts a value or an updater `(prev) => next`. */
export function setSetting<P extends SettingPath>(path: P, update: SettingUpdate<P>): void {
  settingsStore.set(path, update);
}

/** Restore all defaults. */
export function resetSettings(): void {
  settingsStore.reset();
}

/**
 * Subscribe a component to one setting. Re-renders only when that value changes.
 *
 *     const [bpm, setBpm] = useSetting('metronome.bpm');
 *     setBpm(120); setBpm((b) => b + 1);
 */
export function useSetting<P extends SettingPath>(
  path: P,
): [SettingValue<P>, (update: SettingUpdate<P>) => void] {
  const value = useComputed(() => getPath(settingsStore.settings.value, path));
  const set = useMemo(() => (update: SettingUpdate<P>) => settingsStore.set(path, update), [path]);
  return [value.value, set];
}
