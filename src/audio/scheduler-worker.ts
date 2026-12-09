/**
 * Coarse timer for the metronome scheduler (#10), run as a dedicated Worker so
 * main-thread work and background throttling don't starve it. It only posts
 * an empty message every `intervalMs`; all timing comes from the AudioContext
 * clock on the main thread (see `scheduler.ts`).
 *
 * Protocol: post `{ intervalMs }` to (re)start, `null` to pause.
 */
let timer: ReturnType<typeof setInterval> | undefined;

onmessage = (e: MessageEvent<{ intervalMs: number } | null>) => {
  clearInterval(timer);
  timer = e.data ? setInterval(() => postMessage(null), e.data.intervalMs) : undefined;
};
