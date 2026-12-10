import { describe, expect, it } from 'vitest';
import { createWakeLock, wakeLockHolders, type WakeLockSentinelLike } from '../../src/audio/wakelock';
import { createTabScope } from '../../src/tabs/lifecycle';

class FakeSentinel extends EventTarget implements WakeLockSentinelLike {
  released = false;
  async release(): Promise<void> {
    if (this.released) return;
    this.released = true;
    this.dispatchEvent(new Event('release'));
  }
  /** The browser drops the lock, e.g. because the page was hidden. */
  systemRelease(): void {
    void this.release();
  }
}

class FakeDocument extends EventTarget {
  visibilityState = 'visible';
  setVisible(v: boolean): void {
    this.visibilityState = v ? 'visible' : 'hidden';
    this.dispatchEvent(new Event('visibilitychange'));
  }
}

function setup({ supported = true, refuse = false } = {}) {
  const sentinels: FakeSentinel[] = [];
  const doc = new FakeDocument();
  let requests = 0;
  const api = {
    async request(type: 'screen') {
      expect(type).toBe('screen');
      requests++;
      if (refuse) throw new DOMException('refused', 'NotAllowedError');
      const s = new FakeSentinel();
      sentinels.push(s);
      return s;
    },
  };
  const wl = createWakeLock({ wakeLock: () => (supported ? api : undefined), document: doc });
  const flush = () => new Promise((r) => setTimeout(r, 0));
  return { wl, doc, sentinels, flush, requests: () => requests };
}

describe('screen wake lock', () => {
  it('requests the lock on the first hold and releases it with the last', async () => {
    const { wl, sentinels, flush, requests } = setup();
    const a = wl.hold();
    const b = wl.hold();
    await flush();
    expect(requests()).toBe(1);
    expect(wl.active.value).toBe(true);
    expect(wl.holders.value).toBe(2);

    a();
    a(); // idempotent
    expect(wl.holders.value).toBe(1);
    expect(sentinels[0]!.released).toBe(false);
    b();
    expect(wl.holders.value).toBe(0);
    expect(sentinels[0]!.released).toBe(true);
    expect(wl.active.value).toBe(false);
  });

  it('re-acquires when the page becomes visible again, only while held', async () => {
    const { wl, doc, sentinels, flush, requests } = setup();
    const release = wl.hold();
    await flush();

    // Screen locked: the browser drops the lock and the page is hidden.
    doc.setVisible(false);
    sentinels[0]!.systemRelease();
    await flush();
    expect(wl.active.value).toBe(false);
    expect(requests()).toBe(1);

    doc.setVisible(true);
    await flush();
    expect(requests()).toBe(2);
    expect(wl.active.value).toBe(true);

    release();
    doc.setVisible(false);
    doc.setVisible(true);
    await flush();
    expect(requests()).toBe(2);
  });

  it('waits for the page to be visible before requesting', async () => {
    const { wl, doc, flush, requests } = setup();
    doc.visibilityState = 'hidden';
    wl.hold();
    await flush();
    expect(requests()).toBe(0);
    doc.setVisible(true);
    await flush();
    expect(requests()).toBe(1);
  });

  it('releases a lock that is granted after everyone let go', async () => {
    const { wl, sentinels, flush } = setup();
    const release = wl.hold();
    release(); // before the request resolves
    await flush();
    expect(sentinels[0]!.released).toBe(true);
    expect(wl.active.value).toBe(false);
  });

  it('does nothing and throws nothing where unsupported or refused', async () => {
    for (const opts of [{ supported: false }, { refuse: true }]) {
      const { wl, doc, flush } = setup(opts);
      const release = wl.hold();
      await flush();
      expect(wl.active.value).toBe(false);
      doc.setVisible(false);
      doc.setVisible(true);
      await flush();
      expect(() => release()).not.toThrow();
    }
  });
});

describe('TabScope.keepAwake', () => {
  it('holds until released, and always releases when the tab is left', () => {
    const scope = createTabScope('metronome');
    const before = wakeLockHolders.value;
    const release = scope.keepAwake();
    expect(wakeLockHolders.value).toBe(before + 1);
    release();
    expect(wakeLockHolders.value).toBe(before);

    scope.keepAwake();
    scope.keepAwake();
    expect(wakeLockHolders.value).toBe(before + 2);
    scope.leave();
    expect(wakeLockHolders.value).toBe(before);

    // A left tab can't take it again.
    scope.keepAwake();
    expect(wakeLockHolders.value).toBe(before);
  });
});
