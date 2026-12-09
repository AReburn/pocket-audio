import { describe, expect, it, vi } from 'vitest';
import { createAudioLifecycle, type AudioContextLike } from '../../src/audio/lifecycle';

class FakeContext extends EventTarget implements AudioContextLike {
  state = 'suspended';
  /** When false, resume() rejects like iOS without a gesture. */
  allowResume = true;
  resumeCalls = 0;
  async resume(): Promise<void> {
    this.resumeCalls++;
    if (!this.allowResume) throw new DOMException('needs gesture', 'NotAllowedError');
    this.setState('running');
  }
  setState(s: string): void {
    if (this.state === s) return;
    this.state = s;
    this.dispatchEvent(new Event('statechange'));
  }
}

class FakeDocument extends EventTarget {
  visibilityState = 'visible';
  setVisible(v: boolean): void {
    this.visibilityState = v ? 'visible' : 'hidden';
    this.dispatchEvent(new Event('visibilitychange'));
  }
}

class FakeSession extends EventTarget {
  type = 'auto';
  state = 'inactive';
  setState(s: string): void {
    this.state = s;
    this.dispatchEvent(new Event('statechange'));
  }
}

function setup() {
  const contexts: FakeContext[] = [];
  const win = new EventTarget();
  const doc = new FakeDocument();
  const audioSession = new FakeSession();
  const mediaDevices = new EventTarget();
  const prime = vi.fn();
  const lc = createAudioLifecycle({
    createContext: () => {
      const c = new FakeContext();
      contexts.push(c);
      return c;
    },
    window: win,
    document: doc,
    audioSession,
    mediaDevices,
    prime,
  });
  lc.install();
  const tap = () => win.dispatchEvent(new Event('pointerdown'));
  const flush = () => new Promise((r) => setTimeout(r, 0));
  return { lc, contexts, win, doc, audioSession, mediaDevices, prime, tap, flush };
}

describe('audio lifecycle', () => {
  it('is idle and creates nothing until used', () => {
    const { lc, contexts } = setup();
    expect(lc.state.value).toBe('idle');
    expect(contexts).toHaveLength(0);
  });

  it('creates one shared context with the playback audio session', () => {
    const { lc, contexts, audioSession } = setup();
    expect(lc.context()).toBe(lc.context());
    expect(contexts).toHaveLength(1);
    expect(audioSession.type).toBe('playback');
    expect(lc.state.value).toBe('suspended');
  });

  it('unlocks on the first gesture and primes output once', async () => {
    const { lc, contexts, prime, tap, flush } = setup();
    tap();
    await flush();
    expect(contexts).toHaveLength(1);
    expect(lc.state.value).toBe('running');
    tap();
    await lc.resume();
    expect(prime).toHaveBeenCalledTimes(1);
  });

  it('does not resume on its own before the user asked for audio', async () => {
    const { lc, doc, flush } = setup();
    const c = lc.context() as FakeContext;
    doc.setVisible(false);
    doc.setVisible(true);
    await flush();
    expect(c.resumeCalls).toBe(0);
    expect(lc.state.value).toBe('suspended');
  });

  it('resumes after an interruption ends', async () => {
    const { lc, flush } = setup();
    const c = (await lc.resume()) as FakeContext;
    c.allowResume = false;
    c.setState('interrupted');
    await flush();
    expect(lc.state.value).toBe('interrupted');
    expect(c.resumeCalls).toBe(2); // tried immediately, refused

    c.allowResume = true;
    c.setState('suspended'); // iOS moves to suspended when the call ends
    await flush();
    expect(lc.state.value).toBe('running');
  });

  it('resumes when the page becomes visible again, not while hidden', async () => {
    const { lc, doc, flush } = setup();
    const c = (await lc.resume()) as FakeContext;
    doc.setVisible(false);
    c.setState('suspended'); // iOS suspends in the background
    await flush();
    expect(lc.state.value).toBe('suspended');
    const callsWhileHidden = c.resumeCalls;

    doc.setVisible(true);
    await flush();
    expect(c.resumeCalls).toBe(callsWhileHidden + 1);
    expect(lc.state.value).toBe('running');
  });

  it('retries on the next tap when resuming needs a gesture', async () => {
    const { lc, tap, flush } = setup();
    const c = (await lc.resume()) as FakeContext;
    c.allowResume = false;
    c.setState('suspended');
    await flush();
    expect(lc.state.value).toBe('suspended');

    c.allowResume = true;
    tap();
    await flush();
    expect(lc.state.value).toBe('running');
  });

  it('reports an audio session interruption even while the context claims to run (#34)', async () => {
    const { lc, audioSession, flush } = setup();
    await lc.resume();
    audioSession.setState('active');
    expect(lc.state.value).toBe('running');

    audioSession.setState('interrupted'); // a call or Siri on iOS
    await flush();
    expect(lc.state.value).toBe('interrupted');

    audioSession.setState('active');
    await flush();
    expect(lc.state.value).toBe('running');
  });

  it('re-checks and resumes on an audio route change (#34)', async () => {
    const { lc, mediaDevices, flush } = setup();
    const c = (await lc.resume()) as FakeContext;
    // Unplugging headphones can leave the context suspended without a statechange we act on.
    c.state = 'suspended';
    const calls = c.resumeCalls;
    mediaDevices.dispatchEvent(new Event('devicechange'));
    await flush();
    expect(c.resumeCalls).toBe(calls + 1);
    expect(lc.state.value).toBe('running');
  });

  it('recreates a closed context', async () => {
    const { lc, contexts } = setup();
    const first = (await lc.resume()) as FakeContext;
    first.setState('closed');
    expect(lc.state.value).toBe('closed');
    expect(lc.context()).not.toBe(first);
    expect(contexts).toHaveLength(2);
  });

  it('remembers the requested audio session type', () => {
    const { lc, audioSession } = setup();
    lc.setSessionType('play-and-record');
    lc.context();
    expect(audioSession.type).toBe('play-and-record');
    lc.setSessionType('playback');
    expect(audioSession.type).toBe('playback');
  });

  it('works without an audio session, window or document', async () => {
    const lc = createAudioLifecycle({ createContext: () => new FakeContext() });
    lc.install();
    lc.setSessionType('playback');
    await lc.resume();
    expect(lc.state.value).toBe('running');
  });
});
