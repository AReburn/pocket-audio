/**
 * Metronome presets (#16): pure helpers for saving, recalling and deleting
 * named setups. The list itself lives in the settings store
 * (`metronome.presets`); the UI is `Presets.tsx`.
 *
 * - Saving under an existing name (ignoring case and spaces at the ends)
 *   replaces that preset in place, so a song's setup can be updated.
 * - A name is optional: an empty one becomes e.g. "120 BPM 4/4".
 * - At most `MAX_PRESETS` are kept; saving a new one beyond that is refused.
 */
import { MAX_PRESET_NAME, MAX_PRESETS, type MetronomePreset } from '../../state/settings';

/** Everything a preset stores besides its id and name. */
export type Setup = Omit<MetronomePreset, 'id' | 'name'>;

/** Time signature label for a beats-per-bar count, as in the picker (2/4 … 5/4, 6/8, 7/8). */
export function signatureLabel(beatsPerBar: number): string {
  return `${beatsPerBar}/${beatsPerBar === 6 || beatsPerBar === 7 ? 8 : 4}`;
}

/** The setup part of the Metronome settings or of a preset, copied so later edits can't change a saved preset. */
export function copySetup(m: Setup): Setup {
  return {
    bpm: m.bpm,
    beatsPerBar: m.beatsPerBar,
    subdivisions: m.subdivisions,
    mutedBeats: [...m.mutedBeats],
    gap: { ...m.gap },
    speed: { ...m.speed },
  };
}

/** Name used when none is typed. */
export function defaultName(setup: Setup): string {
  return `${setup.bpm} BPM ${signatureLabel(setup.beatsPerBar)}`;
}

/** Trim, collapse inner spaces and cut to the longest allowed name. */
export function cleanName(name: string): string {
  return name.replace(/\s+/g, ' ').trim().slice(0, MAX_PRESET_NAME).trim();
}

const sameName = (a: string, b: string) => a.toLocaleLowerCase() === b.toLocaleLowerCase();

export type SaveResult =
  | { status: 'saved' | 'updated'; presets: MetronomePreset[]; preset: MetronomePreset }
  | { status: 'full'; presets: MetronomePreset[] };

/** Save `setup` under `name` (see the rules above). `makeId` must return an id not used by `presets`. */
export function savePreset(
  presets: readonly MetronomePreset[],
  name: string,
  setup: Setup,
  makeId: () => string,
): SaveResult {
  const clean = cleanName(name) || defaultName(setup);
  const at = presets.findIndex((p) => sameName(p.name, clean));
  if (at >= 0) {
    const preset: MetronomePreset = { ...copySetup(setup), id: presets[at]!.id, name: presets[at]!.name };
    return { status: 'updated', preset, presets: presets.map((p, i) => (i === at ? preset : p)) };
  }
  if (presets.length >= MAX_PRESETS) return { status: 'full', presets: [...presets] };
  const preset: MetronomePreset = { ...copySetup(setup), id: makeId(), name: clean };
  return { status: 'saved', preset, presets: [...presets, preset] };
}

/** The list without preset `id`. */
export function deletePreset(presets: readonly MetronomePreset[], id: string): MetronomePreset[] {
  return presets.filter((p) => p.id !== id);
}

/** True if two setups are the same. */
export function sameSetup(a: Setup, b: Setup): boolean {
  return JSON.stringify(copySetup(a)) === JSON.stringify(copySetup(b));
}

/** One line for the list: "120 BPM · 4/4 · 2 per beat · 1 muted · gap · speed". */
export function describePreset(p: Setup): string {
  const parts = [`${p.bpm} BPM`, signatureLabel(p.beatsPerBar)];
  if (p.subdivisions > 1) parts.push(`${p.subdivisions} per beat`);
  const muted = p.mutedBeats.filter((i) => i < p.beatsPerBar).length;
  if (muted > 0) parts.push(`${muted} muted`);
  if (p.gap.enabled) parts.push(`gap ${p.gap.play}+${p.gap.mute}`);
  if (p.speed.enabled) parts.push(`+${p.speed.step} / ${p.speed.bars} bars to ${p.speed.target}`);
  return parts.join(' · ');
}

/** A reasonably unique id. */
export function newId(): string {
  const c = globalThis.crypto as Crypto | undefined;
  return c?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
