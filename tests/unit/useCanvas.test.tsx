// @vitest-environment happy-dom
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useCanvas, type CanvasFrame } from '../../src/ui/useCanvas';

let root: HTMLElement;
let frames: FrameRequestCallback[];
let visibility: DocumentVisibilityState;
const setTransform = vi.fn();

beforeEach(() => {
  root = document.createElement('div');
  document.body.append(root);
  frames = [];
  visibility = 'visible';
  let id = 0;
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => (frames.push(cb), ++id));
  vi.stubGlobal('cancelAnimationFrame', () => void (frames = []));
  vi.stubGlobal('devicePixelRatio', 2);
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ setTransform } as never);
  vi.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockReturnValue({ width: 150, height: 50 } as DOMRect);
});

afterEach(() => {
  render(null, root);
  root.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function runFrame(time: number) {
  const pending = frames;
  frames = [];
  pending.forEach((cb) => cb(time));
}

function Canvas({ draw, animate }: { draw: (f: CanvasFrame) => void; animate?: boolean }) {
  return <canvas ref={useCanvas(draw, { animate })} />;
}

describe('useCanvas', () => {
  it('sizes the backing store for the device pixel ratio and draws in CSS pixels', async () => {
    const draw = vi.fn();
    await act(() => render(<Canvas draw={draw} />, root));
    const canvas = root.querySelector('canvas')!;
    expect([canvas.width, canvas.height]).toEqual([300, 100]);
    runFrame(16);
    expect(draw).toHaveBeenLastCalledWith(expect.objectContaining({ width: 150, height: 50, dpr: 2, time: 16, dt: 0 }));
    expect(setTransform).toHaveBeenLastCalledWith(2, 0, 0, 2, 0, 0);
    runFrame(32);
    expect(draw).toHaveBeenLastCalledWith(expect.objectContaining({ time: 32, dt: 16 }));
  });

  it('pauses the loop while the page is hidden and resumes when visible', async () => {
    const draw = vi.fn();
    await act(() => render(<Canvas draw={draw} />, root));
    runFrame(16);
    visibility = 'hidden';
    document.dispatchEvent(new Event('visibilitychange'));
    expect(frames).toHaveLength(0);
    visibility = 'visible';
    document.dispatchEvent(new Event('visibilitychange'));
    expect(frames).toHaveLength(1);
    runFrame(5000);
    expect(draw).toHaveBeenLastCalledWith(expect.objectContaining({ dt: 0 })); // no jump after a pause
  });

  it('stops on unmount', async () => {
    await act(() => render(<Canvas draw={() => {}} />, root));
    await act(() => render(null, root));
    expect(frames).toHaveLength(0);
  });

  it('static canvases draw once per render without a loop', async () => {
    const draw = vi.fn();
    await act(() => render(<Canvas draw={draw} animate={false} />, root));
    expect(frames).toHaveLength(0);
    const calls = draw.mock.calls.length;
    expect(calls).toBeGreaterThan(0);
    await act(() => render(<Canvas draw={draw} animate={false} />, root));
    expect(draw.mock.calls.length).toBe(calls + 1);
  });
});
