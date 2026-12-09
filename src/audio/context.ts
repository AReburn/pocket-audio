/**
 * Single shared AudioContext for the whole app.
 *
 * iOS only lets audio start inside a user gesture, so the context is created
 * (or resumed) on the first tap anywhere in the app.
 *
 * Full lifecycle handling (resume after interruptions, visibility changes,
 * suspended state UI) is tracked in #4.
 */
let ctx: AudioContext | null = null;

export function getAudioContext(): AudioContext {
  if (!ctx) ctx = new AudioContext({ latencyHint: 'interactive' });
  return ctx;
}

export async function resumeAudio(): Promise<AudioContext> {
  const c = getAudioContext();
  if (c.state !== 'running') await c.resume();
  return c;
}

let unlockInstalled = false;

export function unlockAudioOnFirstGesture(): void {
  if (unlockInstalled) return;
  unlockInstalled = true;
  const unlock = () => {
    void resumeAudio().then((c) => {
      // Play one silent sample: required on older iOS to fully unlock output.
      const buf = c.createBuffer(1, 1, c.sampleRate);
      const src = c.createBufferSource();
      src.buffer = buf;
      src.connect(c.destination);
      src.start();
    });
    removeEventListener('pointerdown', unlock, true);
    removeEventListener('keydown', unlock, true);
  };
  addEventListener('pointerdown', unlock, true);
  addEventListener('keydown', unlock, true);
}
