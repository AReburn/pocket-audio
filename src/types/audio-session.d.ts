/**
 * Audio Session API (W3C draft, Safari / iOS 17+). Not in TypeScript's DOM lib yet.
 * https://w3c.github.io/audio-session/
 */
type AudioSessionType = 'auto' | 'playback' | 'transient' | 'transient-solo' | 'ambient' | 'play-and-record';
type AudioSessionState = 'inactive' | 'active' | 'interrupted';

interface AudioSession extends EventTarget {
  /** Category of audio this page plays. `'playback'` keeps playing with the ringer switch off. */
  type: AudioSessionType;
  readonly state: AudioSessionState;
  onstatechange: ((this: AudioSession, ev: Event) => unknown) | null;
}

interface Navigator {
  /** Present on Safari 17+ only; feature-detect before use. */
  readonly audioSession?: AudioSession;
}
