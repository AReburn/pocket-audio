/**
 * AudioContext lifecycle logic (#4), separated from browser globals so it can
 * be unit tested with fakes. `context.ts` wires it to the real window.
 *
 * Rules:
 * - The context is created lazily and recreated if it was ever closed.
 * - The first `resume()` (normally from a tap) "unlocks" output: on iOS the
 *   resume and a silent buffer must start inside a user gesture.
 * - Once the user has started audio, the context is resumed whenever it drops
 *   to `suspended`/`interrupted` while the page is visible, when the page
 *   becomes visible again, on `pageshow`/`focus`, and on any later tap or key
 *   (iOS sometimes requires a fresh gesture after an interruption).
 * - Interruptions and route changes (#34): `state` is `'interrupted'` while
 *   `navigator.audioSession.state` says so, even if the context still claims
 *   to be running (iOS during a call or Siri). The session's `statechange`
 *   and `mediaDevices` `devicechange` (headphones plugged or unplugged)
 *   re-read the state and try to resume, like a context `statechange`.
 *   What each tab does while audio is interrupted is decided in
 *   `src/audio/interruptions.ts`.
 */
import { signal, type ReadonlySignal } from '@preact/signals';

/** `'idle'` means no AudioContext exists yet; the rest mirror `AudioContext.state`. */
export type AudioState = 'idle' | 'suspended' | 'running' | 'interrupted' | 'closed';

/** The parts of an AudioContext the lifecycle needs. */
export interface AudioContextLike extends EventTarget {
  readonly state: string;
  resume(): Promise<void>;
}

export interface AudioLifecycleEnv<C extends AudioContextLike> {
  createContext(): C;
  /** Receives `pointerdown`, `keydown`, `touchend`, `pageshow` and `focus`. */
  window?: EventTarget;
  /** Receives `visibilitychange`; `visibilityState` is read on each event. */
  document?: EventTarget & { readonly visibilityState: string };
  /** `navigator.audioSession` where supported. `state` and `statechange` are used when present. */
  audioSession?: { type: string; readonly state?: string } & Partial<Pick<EventTarget, 'addEventListener'>>;
  /** `navigator.mediaDevices`: receives `devicechange` (audio route changes). */
  mediaDevices?: EventTarget;
  /** Called synchronously inside the first unlocking gesture (e.g. play a silent buffer). */
  prime?(ctx: C): void;
}

export interface AudioLifecycle<C extends AudioContextLike> {
  readonly state: ReadonlySignal<AudioState>;
  /** The shared context, created on first call. Does not start it. */
  context(): C;
  /** Start or resume output. Call from a user gesture (tap/click/key handler). */
  resume(): Promise<C>;
  /** Add the window/document listeners. Idempotent. */
  install(): void;
  /** Set `navigator.audioSession.type` if supported (default `'playback'`; the mic switches to `'play-and-record'`). */
  setSessionType(type: AudioSessionType): void;
}

const GESTURES = ['pointerdown', 'keydown', 'touchend'] as const;

function toState(s: string, session?: string): AudioState {
  if (s === 'running' && session === 'interrupted') return 'interrupted';
  return s === 'running' || s === 'suspended' || s === 'interrupted' || s === 'closed' ? s : 'suspended';
}

export function createAudioLifecycle<C extends AudioContextLike>(env: AudioLifecycleEnv<C>): AudioLifecycle<C> {
  const state = signal<AudioState>('idle');
  let ctx: C | null = null;
  let primed = false;
  /** True once the user has asked for audio; until then we never resume on our own. */
  let wanted = false;
  let installed = false;
  let sessionType: AudioSessionType = 'playback';

  const visible = () => !env.document || env.document.visibilityState === 'visible';
  const sync = () => {
    if (ctx) state.value = toState(ctx.state, env.audioSession?.state);
  };

  const onStateChange = () => {
    sync();
    if (wanted && visible() && (state.value === 'suspended' || state.value === 'interrupted')) autoResume();
  };

  function context(): C {
    if (!ctx || ctx.state === 'closed') {
      ctx?.removeEventListener('statechange', onStateChange);
      applySessionType();
      ctx = env.createContext();
      primed = false;
      ctx.addEventListener('statechange', onStateChange);
      sync();
    }
    return ctx;
  }

  async function resume(): Promise<C> {
    wanted = true;
    const c = context();
    if (!primed) {
      primed = true;
      try {
        env.prime?.(c);
      } catch {
        // Priming is best effort.
      }
    }
    // Called synchronously (before any await) so it still counts as inside the gesture.
    if (c.state !== 'running') await c.resume();
    sync();
    return c;
  }

  function autoResume(): void {
    if (!wanted || !visible() || state.value === 'running') return;
    resume().catch(() => {
      // Needs a gesture or the interruption is ongoing; the next tap or statechange retries.
    });
  }

  function setSessionType(type: AudioSessionType): void {
    sessionType = type;
    applySessionType();
  }

  function applySessionType(): void {
    const session = env.audioSession;
    if (session && session.type !== sessionType) {
      try {
        session.type = sessionType;
      } catch {
        // Older WebKit may reject some types; keep the default.
      }
    }
  }

  function install(): void {
    if (installed) return;
    installed = true;
    const onGesture = () => {
      // First tap anywhere unlocks audio; later taps recover from interruptions.
      if (!wanted || state.value !== 'running') resume().catch(() => {});
    };
    for (const type of GESTURES) env.window?.addEventListener(type, onGesture, { capture: true, passive: true });
    env.window?.addEventListener('pageshow', autoResume);
    env.window?.addEventListener('focus', autoResume);
    env.document?.addEventListener('visibilitychange', autoResume);
    // Interruptions the context itself may not report, and audio route changes.
    env.audioSession?.addEventListener?.('statechange', onStateChange);
    env.mediaDevices?.addEventListener('devicechange', onStateChange);
  }

  return { state, context, resume, install, setSessionType };
}
