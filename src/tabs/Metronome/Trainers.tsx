/**
 * Practice trainers (#15), shown in the Metronome's "More" section.
 *
 * - Gap trainer: play N bars, then mute M bars, repeating.
 * - Speed trainer: add X BPM every N bars, up to a target tempo.
 *
 * Only settings live here; the scheduler applies them (`scheduler-practice.ts`).
 */
import { useSetting } from '../../state/settings';
import { MAX_BPM, MIN_BPM } from '../../dsp/tempo';
import { Stepper } from '../../ui';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function Trainers() {
  const [bpm] = useSetting('metronome.bpm');
  const [gap, setGap] = useSetting('metronome.gap');
  const [speed, setSpeed] = useSetting('metronome.speed');

  return (
    <div class="trainers">
      <section class="trainer" aria-labelledby="gap-trainer-label">
        <div class="inline-field">
          <span class="control-label" id="gap-trainer-label">
            Gap trainer
          </span>
          <button
            type="button"
            role="switch"
            class="switch"
            aria-checked={gap.enabled}
            aria-labelledby="gap-trainer-label"
            onClick={() => setGap((g) => ({ ...g, enabled: !g.enabled }))}
          />
        </div>
        {gap.enabled && (
          <>
            <div class="trainer-steppers">
              <Stepper
                class="compact"
                label="Play bars"
                value={gap.play}
                min={1}
                max={16}
                onChange={(play) => setGap((g) => ({ ...g, play }))}
              />
              <Stepper
                class="compact"
                label="Mute bars"
                value={gap.mute}
                min={1}
                max={16}
                onChange={(mute) => setGap((g) => ({ ...g, mute }))}
              />
            </div>
            <p class="trainer-hint">
              Plays {plural(gap.play, 'bar')}, then {plural(gap.mute, 'bar')} of silence. Keep counting through the gap.
            </p>
          </>
        )}
      </section>

      <section class="trainer" aria-labelledby="speed-trainer-label">
        <div class="inline-field">
          <span class="control-label" id="speed-trainer-label">
            Speed trainer
          </span>
          <button
            type="button"
            role="switch"
            class="switch"
            aria-checked={speed.enabled}
            aria-labelledby="speed-trainer-label"
            onClick={() => setSpeed((s) => ({ ...s, enabled: !s.enabled }))}
          />
        </div>
        {speed.enabled && (
          <>
            <div class="trainer-steppers">
              <Stepper
                class="compact"
                label="Add BPM"
                value={speed.step}
                min={1}
                max={50}
                onChange={(step) => setSpeed((s) => ({ ...s, step }))}
              />
              <Stepper
                class="compact"
                label="Every bars"
                value={speed.bars}
                min={1}
                max={64}
                onChange={(bars) => setSpeed((s) => ({ ...s, bars }))}
              />
              <Stepper
                class="compact"
                label="Up to BPM"
                value={speed.target}
                min={MIN_BPM}
                max={MAX_BPM}
                largeStep={10}
                onChange={(target) => setSpeed((s) => ({ ...s, target }))}
              />
            </div>
            <p class="trainer-hint">
              {speed.target > bpm
                ? `Starts at ${bpm} BPM, adds ${speed.step} every ${plural(speed.bars, 'bar')}, stops at ${speed.target}.`
                : `Set “Up to BPM” above the starting tempo (${bpm}) to speed up.`}
            </p>
          </>
        )}
      </section>
    </div>
  );
}
