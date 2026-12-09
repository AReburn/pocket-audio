/**
 * The single shared AudioContext for the whole app (#4).
 *
 * - Created lazily; `navigator.audioSession.type = 'playback'` is set first
 *   (iOS 17+) so output ignores the ringer/silent switch.
 * - iOS only starts audio inside a user gesture: the first tap or key press
 *   anywhere resumes the context and plays a silent buffer to unlock output.
 * - Resumes automatically after interruptions (calls, Siri, Control Center),
 *   on return from the background, and on the next tap if iOS insists on one.
 *
 * Tabs should never call `ctx.suspend()` or `ctx.close()`: stop your own nodes
 * instead (see `src/tabs/lifecycle.tsx`). Use `useAudioState()` to show a
 * "Tap to enable audio" prompt (or `<AudioPrompt />`) while it isn't running.
 */
import type { ReadonlySignal } from '@preact/signals';
import { createAudioLifecycle, type AudioLifecycle, type AudioState } from './lifecycle';

export type { AudioState } from './lifecycle';

// Safe to construct at import time (also in Node tests): globals are only touched on first use.
const lifecycle: AudioLifecycle<AudioContext> = createAudioLifecycle<AudioContext>({
  createContext: () => new AudioContext({ latencyHint: 'interactive' }),
  window: typeof window === 'undefined' ? undefined : window,
  document: typeof document === 'undefined' ? undefined : document,
  audioSession: typeof navigator === 'undefined' ? undefined : navigator.audioSession,
  mediaDevices: typeof navigator === 'undefined' ? undefined : navigator.mediaDevices,
  prime(c) {
    // One silent sample, started inside the gesture: required on older iOS to fully unlock output.
    const src = c.createBufferSource();
    src.buffer = c.createBuffer(1, 1, c.sampleRate);
    src.connect(c.destination);
    src.start();
  },
});

/** The shared AudioContext (created on first call, possibly still suspended). */
export function getAudioContext(): AudioContext {
  return lifecycle.context();
}

/**
 * Start or resume audio output. Call it from a tap/click/key handler before
 * starting sound; resolves with the running context. Rejects if the browser
 * refuses (e.g. no user gesture on iOS).
 */
export function resumeAudio(): Promise<AudioContext> {
  return lifecycle.resume();
}

/**
 * Install the app-wide listeners: first gesture unlocks audio; visibility,
 * focus and later gestures resume it after interruptions. Called once by the app shell.
 */
export function unlockAudioOnFirstGesture(): void {
  lifecycle.install();
}

/** Current audio state as a signal (`'idle'` until a context exists). */
export const audioState: ReadonlySignal<AudioState> = lifecycle.state;

/**
 * Current audio state; re-renders the component when it changes.
 * Show a "Tap to enable audio" prompt when it is `'suspended'` or `'interrupted'`.
 */
export function useAudioState(): AudioState {
  return audioState.value;
}

/** Set `navigator.audioSession.type` where supported. Used by the mic; tabs rarely need it. */
export function setAudioSessionType(type: AudioSessionType): void {
  lifecycle.setSessionType(type);
}
