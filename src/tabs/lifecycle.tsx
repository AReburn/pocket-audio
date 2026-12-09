/**
 * Tab lifecycle (#9): only the visible tab makes sound or uses the mic.
 *
 * How it works
 * - The app shell renders only the selected tab. Switching tabs **unmounts**
 *   the old tab, so every `useEffect` cleanup in it runs, and `useMic()`
 *   releases the mic. Local component state is discarded; anything that
 *   should survive a switch belongs in the settings store.
 * - Each mounted tab gets a `TabScope` (via `useTabScope()`). When the tab is
 *   left, the scope runs its `onLeave` callbacks, releases mics opened through
 *   `scope.openMic()`, and fades out and disconnects `scope.output()`, so even
 *   a forgotten oscillator goes silent.
 *
 * Decision: nothing keeps running across tabs, the metronome included. A
 * metronome that keeps clicking while you tune would fight the tuner's mic,
 * and iOS PWAs can't run audio in the background anyway. Revisit in M7 if
 * there is demand; it would be an explicit opt-in, not a default.
 *
 * Decision (#34): after an interruption (call, Siri, Control Center, screen
 * lock, another app) tabs that make sound, the Metronome and Tone, stop and
 * say why; they never restart by themselves. Tabs that only listen, the
 * Tuner and Analyzer, show "Paused" and carry on by themselves once audio and
 * the mic are back, and drop to stopped if the mic track ends. The reasoning
 * and the helpers are in `src/audio/interruptions.ts`.
 *
 * Rules for tab authors
 * 1. Connect sound to `scope.output()`, not `ctx.destination`.
 * 2. Start/stop audio in `useEffect` and stop it in the cleanup.
 * 3. Use `useMic(enabled)` in components, or `scope.openMic()` imperatively.
 * 4. For anything else started outside an effect (timers, workers, module
 *    singletons such as the metronome scheduler), register `scope.onLeave(stop)`.
 * 5. After an `await`, check `scope.active` before starting anything.
 * 6. Keep the screen awake while running with `useWakeLock(running)` (#33).
 *    It is released when `running` turns false and always when the tab is left.
 * 7. Never show "playing"/"listening" while audio is interrupted: sound tabs
 *    use `useStopOnInterruption(playing, stop)`, listening tabs
 *    `listenStatus(listening, mic, useAudioState())` (#34).
 */
import { createContext, type ComponentChildren } from 'preact';
import { useContext, useEffect, useState } from 'preact/hooks';
import { getAudioContext } from '../audio/context';
import { openMic, type MicHandle } from '../audio/mic';
import { holdWakeLock } from '../audio/wakelock';
import type { TabId } from './index';

export interface TabScope {
  readonly id: TabId;
  /** True while the tab is shown; false forever once it has been left. */
  readonly active: boolean;
  /**
   * Run `fn` when the tab is left (callbacks run newest first). Runs `fn`
   * immediately if the tab was already left. Returns an unregister function.
   */
  onLeave(fn: () => void): () => void;
  /**
   * This tab's output bus: a GainNode connected to the speakers. Connect your
   * graph here; it is faded out and disconnected when the tab is left.
   * Created on first call (which also creates the AudioContext).
   */
  output(): GainNode;
  /** `openMic()` whose handle is stopped automatically when the tab is left. Rejects with an AbortError if the tab was left meanwhile. */
  openMic(): Promise<MicHandle>;
  /**
   * Keep the screen awake (#33) until the returned function is called or the
   * tab is left, whichever comes first. A no-op once the tab has been left.
   */
  keepAwake(): () => void;
}

/** How long the output bus takes to fade to silence on leave, in seconds. */
const FADE_SEC = 0.02;

let current: (TabScope & { leave(): void }) | null = null;

/** Create a scope; `leave()` ends it. Exposed for the shell and tests. */
export function createTabScope(id: TabId): TabScope & { leave(): void } {
  let active = true;
  const callbacks = new Set<() => void>();
  let bus: GainNode | null = null;

  const run = (fn: () => void) => {
    try {
      fn();
    } catch (e) {
      console.error(`[${id}] onLeave callback failed`, e);
    }
  };

  const scope: TabScope & { leave(): void } = {
    id,
    get active() {
      return active;
    },
    onLeave(fn) {
      if (!active) {
        run(fn);
        return () => {};
      }
      // Wrap so the same function can be registered twice and unregistered once.
      const entry = () => fn();
      callbacks.add(entry);
      return () => void callbacks.delete(entry);
    },
    output() {
      if (bus) return bus;
      const ctx = getAudioContext();
      bus = ctx.createGain();
      // After leave, hand out a muted, unconnected bus so late callers stay silent.
      if (active) bus.connect(ctx.destination);
      else bus.gain.value = 0;
      return bus;
    },
    async openMic() {
      const handle = await openMic();
      if (!active) {
        handle.stop();
        throw new DOMException(`Tab "${id}" was left before the mic opened`, 'AbortError');
      }
      scope.onLeave(handle.stop);
      return handle;
    },
    keepAwake() {
      if (!active) return () => {};
      const release = holdWakeLock();
      const unregister = scope.onLeave(release);
      return () => {
        unregister();
        release();
      };
    },
    leave() {
      if (!active) return;
      active = false;
      [...callbacks].reverse().forEach(run);
      callbacks.clear();
      if (bus) {
        const b = bus;
        const t = b.context.currentTime;
        b.gain.cancelScheduledValues(t);
        b.gain.setValueAtTime(b.gain.value, t);
        b.gain.linearRampToValueAtTime(0, t + FADE_SEC);
        setTimeout(() => b.disconnect(), FADE_SEC * 1000 + 50);
      }
      if (current === scope) current = null;
    },
  };
  return scope;
}

const TabScopeContext = createContext<TabScope | null>(null);

/**
 * Provides a fresh `TabScope` to one mounted tab and ends it on unmount.
 * The shell renders it with `key={id}` so each visit gets a new scope.
 */
export function TabScopeProvider({ id, children }: { id: TabId; children: ComponentChildren }) {
  const [scope] = useState(() => {
    current?.leave();
    current = createTabScope(id);
    return current;
  });
  useEffect(() => () => scope.leave(), [scope]);
  return <TabScopeContext.Provider value={scope}>{children}</TabScopeContext.Provider>;
}

/** The scope of the tab this component is rendered in. Throws outside a tab. */
export function useTabScope(): TabScope {
  const scope = useContext(TabScopeContext);
  if (!scope) throw new Error('useTabScope() must be used inside a tab');
  return scope;
}

/**
 * Keep the screen awake while `on` is true (#33): one line per tab, e.g.
 * `useWakeLock(playing)`. Released when `on` turns false, on unmount and when
 * the tab is left; re-acquired after the app returns to the foreground.
 * Does nothing where the Screen Wake Lock API is unsupported.
 */
export function useWakeLock(on: boolean): void {
  const scope = useTabScope();
  useEffect(() => (on ? scope.keepAwake() : undefined), [on, scope]);
}

/** The scope of the tab currently shown, for code outside components (e.g. a module-level scheduler). */
export function getActiveTabScope(): TabScope | null {
  return current;
}
