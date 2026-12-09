/**
 * Audio interruptions and route changes (#34): calls, Siri, Control Center,
 * screen lock, other apps taking the audio session, headphones plugged in or
 * out. The rule is that no tab shows "Playing" or "Listening" while audio is
 * actually stopped.
 *
 * What the app can observe
 * - `audioState` (`src/audio/context.ts`): the shared AudioContext leaves
 *   `'running'` (`'suspended'`/`'interrupted'`), or `navigator.audioSession`
 *   reports `'interrupted'`. The lifecycle resumes it by itself where the
 *   browser allows, otherwise `<AudioPrompt />` asks for a tap.
 * - The mic track (`useMic`): `mute`/`unmute` while the system borrows the
 *   mic, `ended` when it is gone for good (another app took it, the device
 *   was unplugged, permission revoked). `devicechange` re-checks the track,
 *   in case an event was missed.
 *
 * Decisions, per tab
 * - Metronome and Tone (they make sound): **stop** as soon as audio is
 *   interrupted, and show why (`useStopOnInterruption`). Restarting is one tap
 *   on Start/Play. They never restart by themselves: a click or tone coming
 *   back out of the speaker after a call or Siri is unwelcome, and iOS often
 *   needs a fresh tap anyway, so an automatic restart would be unreliable.
 * - Tuner and Analyzer (silent; they only listen): **pause and carry on by
 *   themselves**. While audio is interrupted or the mic is muted they show
 *   "Paused" instead of a frozen reading; when audio and the mic come back
 *   they continue without a tap (nothing audible can surprise anyone). If the
 *   context needs a tap, `<AudioPrompt />` offers it. If the mic track
 *   **ends**, they drop to stopped with a notice and Start/Try again reopens it.
 * - Route changes need no action from tabs: output follows the new route and
 *   the lifecycle re-checks and resumes the context on `devicechange`.
 *
 * The logic is plain functions over the state, unit tested with fakes; the
 * hooks only wire them to signals and effects.
 */
import { useEffect, useRef, useState } from 'preact/hooks';
import { audioState } from './context';
import type { AudioState } from './lifecycle';
import type { MicStatus } from './mic';

/**
 * Calls `onInterrupt` once, the first time `state` goes from `'running'` to
 * anything else. States before the first `'running'` (still starting up)
 * don't count. Feed it every state change.
 */
export function createInterruptionWatch(onInterrupt: () => void): (state: AudioState) => void {
  let wasRunning = false;
  let fired = false;
  return (state) => {
    if (state === 'running') wasRunning = true;
    else if (wasRunning && !fired) {
      fired = true;
      onInterrupt();
    }
  };
}

/**
 * For tabs that make sound: calls `stop()` when audio is interrupted while
 * `playing`. Returns true from then until the next start, so the tab can say
 * why it stopped (`<InterruptionNotice />`).
 */
export function useStopOnInterruption(playing: boolean, stop: () => void): boolean {
  const [interrupted, setInterrupted] = useState(false);
  const latest = useRef(stop);
  latest.current = stop;
  useEffect(() => {
    if (!playing) return;
    setInterrupted(false);
    const watch = createInterruptionWatch(() => {
      setInterrupted(true);
      latest.current();
    });
    return audioState.subscribe(watch);
  }, [playing]);
  return interrupted;
}

// ---------------------------------------------------------------------------
// Mic tracks

export type TrackStatus = 'live' | 'muted' | 'ended';

/** The parts of a `MediaStreamTrack` used here. */
export interface TrackLike extends EventTarget {
  readonly readyState: string;
  readonly muted: boolean;
}

/** `'ended'` if any track ended, else `'muted'` if any is muted, else `'live'`. */
export function trackStatus(tracks: readonly TrackLike[]): TrackStatus {
  if (tracks.some((t) => t.readyState === 'ended')) return 'ended';
  return tracks.some((t) => t.muted) ? 'muted' : 'live';
}

/**
 * Report the tracks' status whenever it changes: on `mute`, `unmute` and
 * `ended`, and on `devicechange` from `devices` (a route change may end or
 * mute a track without an event reaching us). Returns an unsubscribe function.
 */
export function watchTracks(
  tracks: readonly TrackLike[],
  devices: EventTarget | undefined,
  onChange: (status: TrackStatus) => void,
): () => void {
  let last = trackStatus(tracks);
  const check = () => {
    const next = trackStatus(tracks);
    if (next === last) return;
    last = next;
    onChange(next);
  };
  const events = ['mute', 'unmute', 'ended'] as const;
  for (const t of tracks) for (const e of events) t.addEventListener(e, check);
  devices?.addEventListener('devicechange', check);
  return () => {
    for (const t of tracks) for (const e of events) t.removeEventListener(e, check);
    devices?.removeEventListener('devicechange', check);
  };
}

// ---------------------------------------------------------------------------
// Listening tabs

/**
 * What a listening tab (Tuner, Analyzer) should show:
 * `'off'` (stopped, or the mic failed or ended: show Start), `'starting'`,
 * `'live'`, or `'paused'` (audio interrupted or mic muted by the system; it
 * carries on by itself).
 */
export type ListenStatus = 'off' | 'starting' | 'live' | 'paused';

export function listenStatus(
  listening: boolean,
  mic: { status: MicStatus; muted: boolean },
  audio: AudioState,
): ListenStatus {
  if (!listening || mic.status === 'error') return 'off';
  if (mic.status !== 'open') return 'starting';
  return mic.muted || audio !== 'running' ? 'paused' : 'live';
}

/** Why a listening tab is `'paused'`, for `<StatusNote />`. */
export function pausedMessage(micMuted: boolean): string {
  return micMuted
    ? 'Paused: the system is using the microphone. It continues by itself.'
    : 'Paused while audio is interrupted. It continues by itself.';
}
