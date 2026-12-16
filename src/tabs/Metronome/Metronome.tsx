/**
 * Metronome tab (#12): BPM, start/stop, time signature, accent and a
 * beat indicator that lights when each click is heard.
 *
 * Audio: `createScheduler` hands out ticks ~100 ms ahead on the AudioContext
 * clock; each one is synthesized by `createClickPlayer` into `scope.output()`.
 * Visuals: every scheduled tick goes into a queue, and a rAF loop pops the
 * ones whose time has reached the speakers (`audibleTime`), so the pulse
 * follows the audio clock rather than a timer. Everything stops in the effect
 * cleanup, which runs on Stop and when the tab is left.
 *
 * Practice (#15): tapping a beat dot mutes it; the gap and speed trainers (in
 * the collapsible "More" section) are applied by the scheduler, which flags
 * silent ticks `muted`. Muted ticks are not played but still light the
 * indicator, so you can keep counting. While the speed trainer ramps, the
 * label under the tempo shows the tempo currently playing.
 *
 * Presets (#16): named setups saved in the settings store and recalled from
 * the "More" section (`Presets.tsx`).
 *
 * Tap tempo (#13): taps are timestamped on pointerdown (keyboard: click) and
 * averaged by `tapTempo`; the result is rounded to a whole BPM.
 */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { getAudioContext, resumeAudio } from '../../audio/context';
import { useStopOnInterruption } from '../../audio/interruptions';
import { audibleTime, createScheduler, popDue, type Beat, type Scheduler } from '../../audio/scheduler';
import { isBarMuted } from '../../audio/scheduler-practice';
import { currentTaps, MAX_BPM, MIN_BPM, tapTempo } from '../../dsp/tempo';
import { DEFAULT_SETTINGS, getSetting, useSetting } from '../../state/settings';
import { AudioPrompt, Disclosure, Segmented, Slider, StatusNote, Stepper } from '../../ui';
import { useTabScope, useWakeLock } from '../lifecycle';
import { Presets } from './Presets';
import { Trainers } from './Trainers';
import { effectiveSubdivisions, groupStarts, isEighthMeter, isGroupStart } from './grouping';
import { createClickPlayer, voiceFor, type ClickPlayer } from './sounds';
import './metronome.css';

/** Fixed click level: the phone's volume buttons set the loudness (the old volume slider was removed). */
const CLICK_VOLUME = DEFAULT_SETTINGS.metronome.volume;

/** Time signatures offered; each maps to a distinct beats-per-bar count. */
export const TIME_SIGNATURES = [
  { value: 2, label: '2/4' },
  { value: 3, label: '3/4' },
  { value: 4, label: '4/4' },
  { value: 5, label: '5/4' },
  { value: 6, label: '6/8' },
  { value: 7, label: '7/8' },
] as const;

/** Subdivisions per beat (#14): the visible label is the count, the spoken one says what it plays. */
export const SUBDIVISIONS = [
  { value: 1, label: '1', ariaLabel: '1 per beat' },
  { value: 2, label: '2', ariaLabel: '2 per beat, eighths' },
  { value: 3, label: '3', ariaLabel: '3 per beat, triplets' },
  { value: 4, label: '4', ariaLabel: '4 per beat, sixteenths' },
] as const;

/** Most scheduled-but-not-yet-shown ticks kept (e.g. while rAF is paused in the background). */
const MAX_QUEUE = 256;

interface Pulse {
  index: number;
  /** Bar number since Start (0-based). */
  bar: number;
  /** Silent beat or silent bar: lit as an outline, no click. */
  muted: boolean;
  /** Tempo of the beat just heard (differs from the set tempo while the speed trainer ramps). */
  bpm: number;
  /** Increments every beat, so the indicator re-triggers even with one beat per bar. */
  seq: number;
}

export function Metronome() {
  const scope = useTabScope();
  const [bpm, setBpm] = useSetting('metronome.bpm');
  const [beatsPerBar, setBeatsPerBar] = useSetting('metronome.beatsPerBar');
  const [subdivisions, setSubdivisions] = useSetting('metronome.subdivisions');
  const [accent, setAccent] = useSetting('metronome.accent');
  const [mutedBeats, setMutedBeats] = useSetting('metronome.mutedBeats');
  const [gapSetting] = useSetting('metronome.gap');
  const [speedSetting] = useSetting('metronome.speed');
  const [moreOpen, setMoreOpen] = useState(false);
  const gap = useMemo(() => (gapSetting.enabled ? { play: gapSetting.play, mute: gapSetting.mute } : null), [gapSetting]);
  const speed = useMemo(
    () => (speedSetting.enabled ? { step: speedSetting.step, bars: speedSetting.bars, target: speedSetting.target } : null),
    [speedSetting],
  );
  const [playing, setPlaying] = useState(false);
  const [pulse, setPulse] = useState<Pulse | null>(null);
  useWakeLock(playing);
  // Interruptions (#34): stop, never restart by itself; see src/audio/interruptions.ts.
  const interrupted = useStopOnInterruption(playing, () => setPlaying(false));

  const engine = useRef<{ scheduler: Scheduler; player: ClickPlayer } | null>(null);
  // In /8 meters each beat is an eighth: the saved subdivisions stay stored but are not played (#67).
  const eighths = isEighthMeter(beatsPerBar);
  const playedSubdivisions = effectiveSubdivisions(subdivisions, beatsPerBar);
  const live = useRef({ accent, subdivisions: playedSubdivisions, beatsPerBar, gap, speed });
  live.current = { accent, subdivisions: playedSubdivisions, beatsPerBar, gap, speed };

  useEffect(() => {
    if (!playing) return;
    const ctx = getAudioContext();
    const player = createClickPlayer(ctx, scope.output(), CLICK_VOLUME);
    const queue: Beat[] = [];
    const scheduler = createScheduler(ctx, {
      bpm: getSetting('metronome.bpm'),
      beatsPerBar: getSetting('metronome.beatsPerBar'),
      subdivisions: effectiveSubdivisions(getSetting('metronome.subdivisions'), getSetting('metronome.beatsPerBar')),
      muted: getSetting('metronome.mutedBeats'),
      gap: live.current.gap,
      speed: live.current.speed,
      onBeat(beat) {
        const l = live.current;
        if (!beat.muted) player.play(voiceFor(beat, l.accent, l.beatsPerBar), beat.time, 60 / beat.bpm / l.subdivisions);
        queue.push(beat);
        if (queue.length > MAX_QUEUE) queue.splice(0, queue.length - MAX_QUEUE);
      },
    });

    let seq = 0;
    let raf = 0;
    const frame = () => {
      const heard = popDue(queue, audibleTime(ctx)).filter((b) => b.sub === 0);
      const last = heard[heard.length - 1];
      if (last) setPulse({ index: last.index, bar: last.bar, muted: last.muted, bpm: last.bpm, seq: (seq += heard.length) });
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);

    scheduler.start();
    engine.current = { scheduler, player };
    return () => {
      engine.current = null;
      scheduler.stop();
      player.stop();
      cancelAnimationFrame(raf);
      setPulse(null);
    };
  }, [playing]);

  // Separate effects: a new tempo restarts the speed trainer's count, the others must not.
  useEffect(() => {
    engine.current?.scheduler.update({ bpm });
  }, [bpm]);

  useEffect(() => {
    engine.current?.scheduler.update({ beatsPerBar, subdivisions: playedSubdivisions });
  }, [beatsPerBar, playedSubdivisions]);

  useEffect(() => {
    engine.current?.scheduler.update({ muted: mutedBeats, gap, speed });
  }, [mutedBeats, gap, speed]);

  const taps = useRef<number[]>([]);
  const tap = (timeMs: number) => {
    taps.current = currentTaps([...taps.current, timeMs]);
    const t = tapTempo(taps.current);
    if (t !== null) setBpm(Math.round(t));
  };

  const toggle = async () => {
    if (playing) {
      setPlaying(false);
      return;
    }
    try {
      await resumeAudio(); // inside the tap, as iOS requires
    } catch {
      return; // <AudioPrompt /> offers another try
    }
    if (scope.active) setPlaying(true);
  };

  // Under the tempo while playing: the ramping tempo and silent bars (#15).
  const practiceNote = [
    speed && pulse ? `now ${pulse.bpm}` : '',
    pulse && isBarMuted(pulse.bar, gap) ? 'silent bar' : '',
  ]
    .filter(Boolean)
    .join(' · ');

  const trainersOn = [gap && 'gap', speed && 'speed'].filter(Boolean).join(' + ');

  const signature = TIME_SIGNATURES.find((s) => s.value === beatsPerBar)?.label ?? `${beatsPerBar}/4`;

  return (
    <section class="screen metronome">
      <div class="screen-body">
        <AudioPrompt />
        <StatusNote message={interrupted ? 'Stopped because audio was interrupted. Tap Start to play again.' : null} />

        <div class="beats" role="group" aria-label={`Beats, ${signature}`} data-tick={pulse?.seq ?? 0}>
          {Array.from({ length: beatsPerBar }, (_, i) => {
            const on = pulse?.index === i;
            const muted = mutedBeats.includes(i);
            const mark = accent ? (i === 0 ? ' accent' : isGroupStart(i, beatsPerBar) ? ' group' : '') : '';
            const cls =
              `beat-dot${mark}${muted ? ' muted' : ''}` +
              `${on ? ` on${pulse!.muted ? ' silent' : ''}` : ''}`;
            return (
              <button
                key={i}
                type="button"
                class={`beat-hit${i > 0 && groupStarts(beatsPerBar).includes(i) ? ' group-start' : ''}`}
                aria-pressed={muted}
                aria-label={`Mute beat ${i + 1}`}
                onClick={() => setMutedBeats((m) => (m.includes(i) ? m.filter((x) => x !== i) : [...m, i].sort((a, b) => a - b)))}
              >
                {/* Re-keying the lit dot restarts its flash animation on every beat. */}
                <span key={on ? `on-${pulse!.seq}` : 'off'} class={cls} />
              </button>
            );
          })}
        </div>

        <div class="bpm">
          <Stepper
            class="bpm-stepper"
            label="Tempo"
            hideLabel
            value={bpm}
            min={MIN_BPM}
            max={MAX_BPM}
            format={(v) => String(Math.round(v))}
            ariaValueText={(v) => `${Math.round(v)} BPM`}
            onChange={setBpm}
          />
          <div class="bpm-unit" aria-hidden="true">
            BPM{playing && practiceNote ? ` · ${practiceNote}` : ''}
          </div>
          <Slider
            label="Tempo"
            hideLabel
            hideValue
            value={bpm}
            min={MIN_BPM}
            max={MAX_BPM}
            format={(v) => `${v} BPM`}
            onChange={setBpm}
          />
        </div>

        <Segmented label="Time signature" hideLabel options={TIME_SIGNATURES} value={beatsPerBar} onChange={setBeatsPerBar} />

        <div class="inline-field subdivisions">
          <span class="control-label" aria-hidden={!eighths}>
            {eighths ? 'Each dot is an eighth note' : 'Subdivisions'}
          </span>
          {!eighths && (
            <Segmented label="Subdivisions" hideLabel options={SUBDIVISIONS} value={subdivisions} onChange={setSubdivisions} />
          )}
        </div>

        <div class="inline-field option-row">
          <div class="accent-group">
            <span class="control-label" id="metronome-accent-label">
              Accent first beat
            </span>
            <button
              type="button"
              role="switch"
              class="switch"
              aria-checked={accent}
              aria-labelledby="metronome-accent-label"
              onClick={() => setAccent((a) => !a)}
            />
          </div>
          <Disclosure open={moreOpen} controls="metronome-more" onToggle={() => setMoreOpen((o) => !o)}>
            <span>More</span>
            {trainersOn && <span class="more-state">{trainersOn}</span>}
          </Disclosure>
        </div>

        {moreOpen && (
          <div id="metronome-more" class="more" role="region" aria-label="More: presets and trainers">
            <Presets />
            <Trainers />
          </div>
        )}
      </div>

      <div class="screen-action transport">
        <button
          type="button"
          class="tap-button"
          aria-label="Tap tempo"
          onPointerDown={(e) => e.button === 0 && tap(e.timeStamp)}
          onClick={(e) => e.detail === 0 && tap(e.timeStamp)} // keyboard and assistive tech
          onContextMenu={(e) => e.preventDefault()}
        >
          Tap
        </button>
        <button type="button" class={`primary-button${playing ? ' running' : ''}`} onClick={() => void toggle()}>
          {playing ? 'Stop' : 'Start'}
        </button>
      </div>
    </section>
  );
}
