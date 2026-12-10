// @vitest-environment happy-dom
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { useState } from 'preact/hooks';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createInterruptionWatch,
  listenStatus,
  trackStatus,
  useStopOnInterruption,
  watchTracks,
  type TrackStatus,
} from '../../src/audio/interruptions';
import { audioState } from '../../src/audio/context';
import type { AudioState } from '../../src/audio/lifecycle';

class FakeTrack extends EventTarget {
  readyState = 'live';
  muted = false;
  mute(on: boolean): void {
    this.muted = on;
    this.dispatchEvent(new Event(on ? 'mute' : 'unmute'));
  }
  end(): void {
    this.readyState = 'ended';
    this.dispatchEvent(new Event('ended'));
  }
}

describe('createInterruptionWatch', () => {
  it('fires once when audio stops running', () => {
    const onInterrupt = vi.fn();
    const watch = createInterruptionWatch(onInterrupt);
    const states: AudioState[] = ['running', 'running', 'interrupted', 'running', 'suspended'];
    states.forEach(watch);
    expect(onInterrupt).toHaveBeenCalledTimes(1);
  });

  it('ignores the states before audio first runs (still starting up)', () => {
    const onInterrupt = vi.fn();
    const watch = createInterruptionWatch(onInterrupt);
    (['idle', 'suspended', 'running'] as const).forEach(watch);
    expect(onInterrupt).not.toHaveBeenCalled();
    watch('suspended');
    expect(onInterrupt).toHaveBeenCalledTimes(1);
  });

  it('treats a closed context as an interruption', () => {
    const onInterrupt = vi.fn();
    const watch = createInterruptionWatch(onInterrupt);
    watch('running');
    watch('closed');
    expect(onInterrupt).toHaveBeenCalledTimes(1);
  });
});

describe('mic tracks', () => {
  it('summarises the status: ended beats muted beats live', () => {
    const [a, b] = [new FakeTrack(), new FakeTrack()];
    expect(trackStatus([a, b])).toBe('live');
    b.muted = true;
    expect(trackStatus([a, b])).toBe('muted');
    a.readyState = 'ended';
    expect(trackStatus([a, b])).toBe('ended');
  });

  it('reports mute, unmute and ended, once per change', () => {
    const track = new FakeTrack();
    const seen: TrackStatus[] = [];
    const stop = watchTracks([track], undefined, (s) => seen.push(s));
    track.mute(true);
    track.mute(true);
    track.mute(false);
    track.end();
    expect(seen).toEqual(['muted', 'live', 'ended']);
    stop();
  });

  it('re-checks on devicechange, for changes that came without an event', () => {
    const track = new FakeTrack();
    const devices = new EventTarget();
    const seen: TrackStatus[] = [];
    const stop = watchTracks([track], devices, (s) => seen.push(s));
    track.readyState = 'ended'; // e.g. headset unplugged; no 'ended' reached us
    devices.dispatchEvent(new Event('devicechange'));
    expect(seen).toEqual(['ended']);

    stop();
    track.readyState = 'live';
    devices.dispatchEvent(new Event('devicechange'));
    track.mute(true);
    expect(seen).toEqual(['ended']);
  });
});

describe('listenStatus', () => {
  const open = { status: 'open' as const, muted: false };
  it('maps listening, mic and audio state to what the tab shows', () => {
    expect(listenStatus(false, open, 'running')).toBe('off');
    expect(listenStatus(true, { status: 'off', muted: false }, 'running')).toBe('starting');
    expect(listenStatus(true, { status: 'requesting', muted: false }, 'running')).toBe('starting');
    expect(listenStatus(true, open, 'running')).toBe('live');
    expect(listenStatus(true, open, 'interrupted')).toBe('paused');
    expect(listenStatus(true, open, 'suspended')).toBe('paused');
    expect(listenStatus(true, { status: 'open', muted: true }, 'running')).toBe('paused');
    // The mic ended or failed: stopped, so the tab offers Start again.
    expect(listenStatus(true, { status: 'error', muted: false }, 'running')).toBe('off');
  });
});

describe('useStopOnInterruption', () => {
  const root = document.createElement('div');
  afterEach(() => render(null, root));

  it('stops a playing tab when audio is interrupted and reports it until the next start', async () => {
    // The hook reads the app's shared audioState signal; drive it directly.
    const state = audioState as unknown as { value: AudioState };
    let api: { play(): void } = { play() {} };
    function Player() {
      const [playing, setPlaying] = useState(false);
      const interrupted = useStopOnInterruption(playing, () => setPlaying(false));
      api = { play: () => setPlaying(true) };
      return <p>{`${playing ? 'playing' : 'stopped'}${interrupted ? ' (interrupted)' : ''}`}</p>;
    }
    await act(() => render(<Player />, root));
    await act(() => void (state.value = 'running'));
    await act(() => api.play());
    expect(root.textContent).toBe('playing');

    await act(() => void (state.value = 'interrupted'));
    expect(root.textContent).toBe('stopped (interrupted)');

    await act(() => void (state.value = 'running'));
    expect(root.textContent).toBe('stopped (interrupted)'); // never restarts by itself
    await act(() => api.play());
    expect(root.textContent).toBe('playing');
  });
});
