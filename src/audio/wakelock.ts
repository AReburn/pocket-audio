/**
 * Screen Wake Lock (#33): keeps the screen on while a tab is running, so the
 * phone doesn't dim and lock mid-practice (which would also stop audio).
 *
 * - Reference counted: every `hold()` adds a holder and returns its release
 *   function. The lock is requested while there is at least one holder and
 *   the page is visible, and released when the last holder lets go.
 * - The browser drops the lock by itself when the page is hidden (screen
 *   locked, app switched). It is requested again on `visibilitychange` back to
 *   visible if anyone still holds it.
 * - Never throws: where the API is missing or the request is refused (low
 *   power mode, policy, page not visible), the app simply runs without it.
 *
 * Tabs don't call this directly: use `useWakeLock(on)` or `scope.keepAwake()`
 * from `src/tabs/lifecycle.tsx`, which also release it when the tab is left.
 * The logic takes its globals as arguments so it can be unit tested with fakes.
 */
import { signal, type ReadonlySignal } from '@preact/signals';

/** The parts of a `WakeLockSentinel` used here. */
export interface WakeLockSentinelLike extends EventTarget {
  release(): Promise<void>;
}

export interface WakeLockEnv {
  /** `navigator.wakeLock`, read on each request; undefined where unsupported. */
  wakeLock(): { request(type: 'screen'): Promise<WakeLockSentinelLike> } | undefined;
  /** Receives `visibilitychange`; `visibilityState` is read on each request. */
  document?: EventTarget & { readonly visibilityState: string };
}

export interface WakeLockManager {
  /** Keep the screen awake until the returned function is called (idempotent). */
  hold(): () => void;
  /** Number of current holders. */
  readonly holders: ReadonlySignal<number>;
  /** True while the browser has actually granted the lock. */
  readonly active: ReadonlySignal<boolean>;
}

export function createWakeLock(env: WakeLockEnv): WakeLockManager {
  const holders = signal(0);
  const active = signal(false);
  let sentinel: WakeLockSentinelLike | null = null;
  let pending = false;
  let installed = false;

  const visible = () => !env.document || env.document.visibilityState === 'visible';

  /** The browser released it (page hidden), or we did. */
  const onRelease = () => {
    sentinel?.removeEventListener('release', onRelease);
    sentinel = null;
    active.value = false;
  };

  async function acquire(): Promise<void> {
    const api = env.wakeLock();
    if (!api || sentinel || pending || holders.peek() === 0 || !visible()) return;
    pending = true;
    try {
      const s = await api.request('screen');
      if (holders.peek() === 0) {
        // Everyone let go while the request was pending.
        void s.release().catch(() => {});
        return;
      }
      sentinel = s;
      s.addEventListener('release', onRelease);
      active.value = true;
    } catch {
      // Refused (hidden, power saving, policy) or unsupported: run without it.
      // The next hold() or return to the foreground tries again.
    } finally {
      pending = false;
    }
  }

  function drop(): void {
    const s = sentinel;
    if (!s) return;
    onRelease();
    void s.release().catch(() => {});
  }

  function install(): void {
    if (installed) return;
    installed = true;
    env.document?.addEventListener('visibilitychange', () => {
      if (visible()) void acquire();
    });
  }

  function hold(): () => void {
    install();
    holders.value++;
    void acquire();
    let released = false;
    return () => {
      if (released) return;
      released = true;
      holders.value--;
      if (holders.peek() === 0) drop();
    };
  }

  return { hold, holders, active };
}

const manager = createWakeLock({
  wakeLock: () => (typeof navigator === 'undefined' ? undefined : navigator.wakeLock),
  document: typeof document === 'undefined' ? undefined : document,
});

/** Keep the screen awake until the returned function is called. Prefer `useWakeLock()` in tabs. */
export const holdWakeLock: () => () => void = manager.hold;

/** True while the screen wake lock is granted (for tests and diagnostics). */
export const wakeLockActive: ReadonlySignal<boolean> = manager.active;

/** Number of holders that want the screen kept awake. */
export const wakeLockHolders: ReadonlySignal<number> = manager.holders;
