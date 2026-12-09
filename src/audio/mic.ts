/**
 * Shared microphone input (#5).
 *
 * - One reference-counted MediaStream for the whole app: the Tuner and
 *   Analyzer can both hold the mic without a second permission prompt or a
 *   second capture. Tracks stop when the last handle is stopped.
 * - Each `openMic()` caller gets its own `MediaStreamAudioSourceNode` on the
 *   shared AudioContext, so disconnecting one consumer never affects another.
 * - Processing is turned off: iOS auto-gain and noise suppression distort
 *   pitch detection and level readings.
 * - While the mic is open the iOS audio session is `'play-and-record'`, and
 *   back to `'playback'` when it closes.
 * - Failures are `MicError`s with a user-facing message and fix-it help.
 *
 * In components prefer `useMic(enabled)`, which also releases the mic when the
 * tab is left (the tab unmounts).
 */
import { signal, type ReadonlySignal } from '@preact/signals';
import { useEffect, useState } from 'preact/hooks';
import { getAudioContext, resumeAudio, setAudioSessionType } from './context';

export const RAW_MIC_CONSTRAINTS: MediaStreamConstraints = {
  audio: {
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: false,
  },
  video: false,
};

// ---------------------------------------------------------------------------
// Errors

export type MicErrorReason = 'denied' | 'unavailable' | 'busy' | 'insecure' | 'unsupported' | 'unknown';

const MESSAGES: Record<MicErrorReason, { message: string; help: string }> = {
  denied: {
    message: 'Microphone access is turned off for Pocket Audio.',
    help:
      'On iPhone, open Settings → Apps → Safari → Microphone (iOS 17: Settings → Safari → Microphone) ' +
      'and choose Ask or Allow, then close and reopen Pocket Audio. ' +
      'In Safari you can also tap aA → Website Settings → Microphone.',
  },
  unavailable: {
    message: 'No microphone was found.',
    help: 'Check that a microphone is connected and not disabled, then try again.',
  },
  busy: {
    message: 'The microphone is being used by something else.',
    help: 'End any call or recording in another app, then try again.',
  },
  insecure: {
    message: 'The microphone only works over a secure connection.',
    help: 'Open Pocket Audio from its https:// address (or localhost during development).',
  },
  unsupported: {
    message: 'This browser can’t use the microphone.',
    help: 'Use an up-to-date Safari on iPhone, or a current desktop browser.',
  },
  unknown: {
    message: 'The microphone couldn’t be started.',
    help: 'Try again. If it keeps failing, close and reopen the app.',
  },
};

/** A microphone failure with a message and help text ready to show the user. */
export class MicError extends Error {
  override readonly name = 'MicError';
  readonly reason: MicErrorReason;
  /** How the user can fix it (e.g. where to re-enable access in iOS Settings). */
  readonly help: string;

  constructor(reason: MicErrorReason, options?: { cause?: unknown }) {
    super(MESSAGES[reason].message, options);
    this.reason = reason;
    this.help = MESSAGES[reason].help;
  }
}

/** Map anything `getUserMedia` throws to a `MicError`. Pure; `secure` = `isSecureContext`. */
export function toMicError(error: unknown, secure = true): MicError {
  if (error instanceof MicError) return error;
  const name = typeof error === 'object' && error !== null && 'name' in error ? String(error.name) : '';
  let reason: MicErrorReason;
  switch (name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
    case 'SecurityError':
      reason = secure ? 'denied' : 'insecure';
      break;
    case 'NotFoundError':
    case 'DevicesNotFoundError':
    case 'OverconstrainedError':
    case 'ConstraintNotSatisfiedError':
      reason = 'unavailable';
      break;
    case 'NotReadableError':
    case 'TrackStartError':
    case 'AbortError':
      reason = 'busy';
      break;
    default:
      reason = 'unknown';
  }
  return new MicError(reason, { cause: error });
}

// ---------------------------------------------------------------------------
// Reference-counted pool (environment injected so it can be unit tested)

export interface MicHandle {
  /** This caller's own source node on the shared AudioContext. Connect it to an AnalyserNode/worklet. */
  readonly source: MediaStreamAudioSourceNode;
  /** The shared stream. Don't stop its tracks yourself; call `stop()`. */
  readonly stream: MediaStream;
  /** Release this handle: disconnects `source`; the last one stops all tracks. Idempotent. */
  stop(): void;
}

export interface MicEnv {
  getUserMedia?: (constraints: MediaStreamConstraints) => Promise<MediaStream>;
  createSource(stream: MediaStream): MediaStreamAudioSourceNode;
  secure: boolean;
  /** Called before requesting the mic (inside the gesture) to start audio output. */
  resume?(): void;
  setSessionType?(type: AudioSessionType): void;
}

export interface MicPool {
  open(): Promise<MicHandle>;
  /** Number of open handles. */
  readonly users: ReadonlySignal<number>;
}

const live = (s: MediaStream) => s.getAudioTracks().some((t) => t.readyState === 'live');

export function createMicPool(env: MicEnv): MicPool {
  const users = signal(0);
  let stream: MediaStream | null = null;
  let pending: Promise<MediaStream> | null = null;

  const release = () => {
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
    env.setSessionType?.('playback');
  };

  async function acquire(): Promise<MediaStream> {
    if (stream && live(stream)) return stream;
    if (pending) return pending;
    if (!env.getUserMedia) throw new MicError(env.secure ? 'unsupported' : 'insecure');
    env.setSessionType?.('play-and-record');
    pending = env.getUserMedia(RAW_MIC_CONSTRAINTS).then(
      (s) => {
        pending = null;
        stream = s;
        return s;
      },
      (e: unknown) => {
        pending = null;
        if (users.peek() === 0) env.setSessionType?.('playback');
        throw toMicError(e, env.secure);
      },
    );
    return pending;
  }

  async function open(): Promise<MicHandle> {
    try {
      env.resume?.();
    } catch {
      // Output can be resumed later via <AudioPrompt />.
    }
    const s = await acquire();
    let source: MediaStreamAudioSourceNode;
    try {
      source = env.createSource(s);
    } catch (e) {
      if (users.peek() === 0) release();
      throw toMicError(e, env.secure);
    }
    users.value++;
    let stopped = false;
    return {
      source,
      stream: s,
      stop() {
        if (stopped) return;
        stopped = true;
        source.disconnect();
        users.value--;
        if (users.peek() === 0) release();
      },
    };
  }

  return { open, users };
}

const pool = createMicPool({
  getUserMedia:
    typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia
      ? (c) => navigator.mediaDevices.getUserMedia(c)
      : undefined,
  createSource: (stream) => getAudioContext().createMediaStreamSource(stream),
  secure: typeof isSecureContext === 'undefined' ? true : isSecureContext,
  resume: () => void resumeAudio().catch(() => {}),
  setSessionType: setAudioSessionType,
});

/**
 * Open the shared microphone. Call from a user gesture when possible (it also
 * resumes audio output). Rejects with a `MicError`. Always `stop()` the handle.
 */
export function openMic(): Promise<MicHandle> {
  return pool.open();
}

/** Number of open mic handles; > 0 means the mic is capturing. */
export const micUsers: ReadonlySignal<number> = pool.users;

// ---------------------------------------------------------------------------
// Hook

export type MicStatus = 'off' | 'requesting' | 'open' | 'error';

export interface MicState {
  status: MicStatus;
  /** Your source node while `status === 'open'`, else null. */
  source: MediaStreamAudioSourceNode | null;
  /** Set when `status === 'error'`; render it with `<MicNotice />`. */
  error: MicError | null;
  /** Try opening again after an error. */
  retry(): void;
}

/**
 * Hold the mic while `enabled` is true. Releases it when `enabled` turns
 * false, on unmount (leaving the tab), or if the device disconnects (→ error).
 *
 *     const mic = useMic(listening);
 *     useEffect(() => { if (!mic.source) return; const a = ctx.createAnalyser(); mic.source.connect(a); ... }, [mic.source]);
 */
export function useMic(enabled: boolean): MicState {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<Omit<MicState, 'retry'>>({ status: 'off', source: null, error: null });

  useEffect(() => {
    if (!enabled) {
      setState((prev) => (prev.status === 'off' ? prev : { status: 'off', source: null, error: null }));
      return;
    }
    let handle: MicHandle | null = null;
    let cancelled = false;
    const onEnded = () => {
      handle?.stop();
      handle = null;
      if (!cancelled) setState({ status: 'error', source: null, error: new MicError('unavailable') });
    };
    setState({ status: 'requesting', source: null, error: null });
    openMic().then(
      (h) => {
        if (cancelled) return h.stop();
        handle = h;
        h.stream.getAudioTracks().forEach((t) => t.addEventListener('ended', onEnded));
        setState({ status: 'open', source: h.source, error: null });
      },
      (e: unknown) => {
        if (!cancelled) setState({ status: 'error', source: null, error: toMicError(e) });
      },
    );
    return () => {
      cancelled = true;
      handle?.stream.getAudioTracks().forEach((t) => t.removeEventListener('ended', onEnded));
      handle?.stop();
      handle = null;
    };
  }, [enabled, attempt]);

  return { ...state, retry: () => setAttempt((n) => n + 1) };
}
