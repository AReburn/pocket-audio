import { describe, expect, it } from 'vitest';
import {
  createSettingsStore,
  DEFAULT_SETTINGS,
  MAX_PRESET_NAME,
  MAX_PRESETS,
  mergeWithDefaults,
  type MetronomePreset,
} from '../../src/state/settings';
import {
  cleanName,
  copySetup,
  defaultName,
  deletePreset,
  describePreset,
  newId,
  sameSetup,
  savePreset,
  signatureLabel,
  type Setup,
} from '../../src/tabs/Metronome/presets';
import { TIME_SIGNATURES } from '../../src/tabs/Metronome/Metronome';

const setup: Setup = {
  bpm: 126,
  beatsPerBar: 4,
  subdivisions: 2,
  mutedBeats: [1, 3],
  gap: { enabled: true, play: 3, mute: 1 },
  speed: { enabled: false, step: 5, bars: 4, target: 160 },
};

let n = 0;
const id = () => `id-${++n}`;

describe('presets (pure helpers)', () => {
  it('labels time signatures like the picker', () => {
    TIME_SIGNATURES.forEach((t) => expect(signatureLabel(t.value)).toBe(t.label));
  });

  it('saves a setup under a name, as a copy', () => {
    const r = savePreset([], '  Blackberry   Blossom ', setup, id);
    expect(r.status).toBe('saved');
    if (r.status === 'full') throw new Error('unexpected');
    expect(r.preset).toMatchObject({ ...setup, name: 'Blackberry Blossom' });
    expect(r.presets).toEqual([r.preset]);
    expect(r.preset.mutedBeats).not.toBe(setup.mutedBeats);
    expect(r.preset.gap).not.toBe(setup.gap);
  });

  it('names an unnamed preset after its tempo and meter', () => {
    const r = savePreset([], '   ', { ...setup, beatsPerBar: 6 }, id);
    if (r.status === 'full') throw new Error('unexpected');
    expect(r.preset.name).toBe('126 BPM 6/8');
    expect(defaultName(setup)).toBe('126 BPM 4/4');
  });

  it('limits names to the longest allowed', () => {
    expect(cleanName('x'.repeat(100))).toHaveLength(MAX_PRESET_NAME);
  });

  it('saving under an existing name (any case) updates that preset in place', () => {
    const a = savePreset([], 'Reel', setup, id);
    if (a.status === 'full') throw new Error('unexpected');
    const b = savePreset(a.presets, 'Jig', { ...setup, bpm: 100 }, id);
    if (b.status === 'full') throw new Error('unexpected');
    const c = savePreset(b.presets, ' reel ', { ...setup, bpm: 140 }, id);
    expect(c.status).toBe('updated');
    if (c.status === 'full') throw new Error('unexpected');
    expect(c.presets.map((p) => [p.name, p.bpm])).toEqual([
      ['Reel', 140],
      ['Jig', 100],
    ]);
    expect(c.presets[0]!.id).toBe(a.preset.id);
  });

  it('refuses a new preset beyond the limit but still updates existing ones', () => {
    let list: MetronomePreset[] = [];
    for (let i = 0; i < MAX_PRESETS; i++) {
      const r = savePreset(list, `Song ${i}`, setup, id);
      if (r.status === 'full') throw new Error('unexpected');
      list = r.presets;
    }
    expect(savePreset(list, 'One too many', setup, id).status).toBe('full');
    expect(savePreset(list, 'Song 3', { ...setup, bpm: 80 }, id).status).toBe('updated');
  });

  it('deletes by id and leaves the rest alone', () => {
    const list = ['a', 'b', 'c'].map((name, i) => ({ ...setup, id: `x${i}`, name }));
    expect(deletePreset(list, 'x1').map((p) => p.name)).toEqual(['a', 'c']);
    expect(deletePreset(list, 'nope')).toEqual(list);
  });

  it('compares setups and describes them in one line', () => {
    expect(sameSetup(setup, copySetup(setup))).toBe(true);
    expect(sameSetup(setup, { ...setup, mutedBeats: [1] })).toBe(false);
    expect(describePreset(setup)).toBe('126 BPM · 4/4 · 2 per beat · 2 muted · gap 3+1');
    expect(
      describePreset({ ...setup, subdivisions: 1, mutedBeats: [], gap: { ...setup.gap, enabled: false }, speed: { enabled: true, step: 5, bars: 4, target: 160 } }),
    ).toBe('126 BPM · 4/4 · +5 / 4 bars to 160');
  });

  it('makes distinct ids', () => {
    expect(newId()).not.toBe(newId());
  });
});

describe('presets in the settings store', () => {
  const preset: MetronomePreset = { ...setup, id: 'p1', name: 'Reel' };
  const merged = (presets: unknown) => mergeWithDefaults({ metronome: { presets } }, DEFAULT_SETTINGS).metronome.presets;

  it('keeps valid presets', () => {
    expect(merged([preset])).toEqual([preset]);
  });

  it('drops the list if any entry is malformed or duplicated', () => {
    const bad: unknown[] = [
      [{ ...preset, name: '' }],
      [{ ...preset, name: 'x'.repeat(MAX_PRESET_NAME + 1) }],
      [{ ...preset, bpm: 5 }],
      [{ ...preset, beatsPerBar: 0 }],
      [{ ...preset, mutedBeats: [1, 1] }],
      [{ ...preset, gap: { enabled: true, play: 0, mute: 1 } }],
      [{ ...preset, speed: undefined }],
      [{ ...preset, id: 3 }],
      [preset, { ...preset, name: 'Other' }], // same id twice
      [preset, 'nope'],
      'nope',
      Array.from({ length: MAX_PRESETS + 1 }, (_, i) => ({ ...preset, id: `p${i}` })),
    ];
    for (const b of bad) expect(merged(b)).toEqual([]);
  });

  it('saves, recalls from storage and deletes', () => {
    const storage = new Map<string, string>();
    const backing = {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => void storage.set(k, v),
      removeItem: (k: string) => void storage.delete(k),
    };
    const store = createSettingsStore(backing);
    const r = savePreset(store.get('metronome.presets'), 'Reel', setup, id);
    if (r.status === 'full') throw new Error('unexpected');
    store.set('metronome.presets', r.presets);
    expect(createSettingsStore(backing).get('metronome.presets')).toEqual(r.presets); // persisted
    store.set('metronome.presets', deletePreset(store.get('metronome.presets'), r.preset.id));
    expect(createSettingsStore(backing).get('metronome.presets')).toEqual([]);
    store.set('metronome.presets', [{ ...preset, bpm: 9999 }]); // invalid write is ignored
    expect(store.get('metronome.presets')).toEqual([]);
  });
});
