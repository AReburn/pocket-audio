/**
 * Presets (#16), shown in the Metronome's "More" section: save the current
 * setup under a name, recall it with a tap, delete it. The list is stored in
 * the settings store (`metronome.presets`), so it survives restarts. Recalling
 * while the metronome is playing takes effect live, like any other change.
 */
import { useState } from 'preact/hooks';
import { MAX_PRESET_NAME, MAX_PRESETS, getSetting, setSetting, useSetting, type MetronomePreset } from '../../state/settings';
import { copySetup, deletePreset, describePreset, newId, sameSetup, savePreset } from './presets';

/** Apply a preset's setup to the Metronome settings. */
export function recallPreset(p: MetronomePreset): void {
  setSetting('metronome.bpm', p.bpm);
  setSetting('metronome.beatsPerBar', p.beatsPerBar);
  setSetting('metronome.subdivisions', p.subdivisions);
  setSetting('metronome.mutedBeats', [...p.mutedBeats]);
  setSetting('metronome.gap', { ...p.gap });
  setSetting('metronome.speed', { ...p.speed });
}

export function Presets() {
  const [presets, setPresets] = useSetting('metronome.presets');
  // Subscribe to the setup so the preset that matches it is marked.
  const [bpm] = useSetting('metronome.bpm');
  const [beatsPerBar] = useSetting('metronome.beatsPerBar');
  const [subdivisions] = useSetting('metronome.subdivisions');
  const [mutedBeats] = useSetting('metronome.mutedBeats');
  const [gap] = useSetting('metronome.gap');
  const [speed] = useSetting('metronome.speed');
  const current = copySetup({ bpm, beatsPerBar, subdivisions, mutedBeats, gap, speed });

  const [name, setName] = useState('');
  const [message, setMessage] = useState('');

  const save = (e: Event) => {
    e.preventDefault();
    const result = savePreset(getSetting('metronome.presets'), name, current, newId);
    if (result.status === 'full') {
      setMessage(`You can keep up to ${MAX_PRESETS} presets. Delete one to save another.`);
      return;
    }
    setPresets(result.presets);
    setName('');
    setMessage(`${result.status === 'saved' ? 'Saved' : 'Updated'} “${result.preset.name}”.`);
  };

  const recall = (p: MetronomePreset) => {
    recallPreset(p);
    setMessage(`Recalled “${p.name}”.`);
  };

  const remove = (p: MetronomePreset) => {
    setPresets(deletePreset(getSetting('metronome.presets'), p.id));
    setMessage(`Deleted “${p.name}”.`);
  };

  return (
    <section class="presets" aria-labelledby="presets-title">
      <h2 class="more-heading" id="presets-title">
        Presets
      </h2>
      <form class="preset-save" onSubmit={save}>
        <input
          class="preset-name"
          type="text"
          aria-label="Preset name"
          placeholder="Name, e.g. Reel warm-up"
          maxLength={MAX_PRESET_NAME}
          autocomplete="off"
          enterkeyhint="done"
          value={name}
          onInput={(e) => setName(e.currentTarget.value)}
        />
        <button type="submit" class="button preset-save-button">
          Save
        </button>
      </form>
      <p class="trainer-hint preset-message" role="status">
        {message}
      </p>
      {presets.length === 0 ? (
        <p class="trainer-hint">No presets yet. Set the tempo, meter and trainers, then save the setup under a name.</p>
      ) : (
        <ul class="preset-list">
          {presets.map((p) => {
            const here = sameSetup(p, current);
            return (
              <li key={p.id} class={`preset${here ? ' current' : ''}`}>
                <button
                  type="button"
                  class="preset-recall"
                  aria-label={`Recall ${p.name}, ${describePreset(p)}`}
                  aria-current={here ? 'true' : undefined}
                  onClick={() => recall(p)}
                >
                  <span class="preset-title">{p.name}</span>
                  <span class="preset-meta">{describePreset(p)}</span>
                </button>
                <button type="button" class="button preset-delete" aria-label={`Delete ${p.name}`} onClick={() => remove(p)}>
                  ✕
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
