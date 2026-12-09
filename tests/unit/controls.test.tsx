// @vitest-environment happy-dom
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { useState } from 'preact/hooks';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Segmented, Slider, Stepper } from '../../src/ui';

let root: HTMLElement;

beforeEach(() => {
  root = document.createElement('div');
  document.body.append(root);
});

afterEach(() => {
  render(null, root);
  root.remove();
  vi.useRealTimers();
});

const mount = (vnode: preact.ComponentChild) => act(() => render(vnode, root));
const key = (el: Element, k: string, shiftKey = false) =>
  act(() => void el.dispatchEvent(new KeyboardEvent('keydown', { key: k, shiftKey, bubbles: true })));
const pointer = (el: Element, type: string, init: PointerEventInit = {}) =>
  act(() => void el.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, pointerId: 1, ...init })));
const q = <T extends Element = HTMLElement>(sel: string) => root.querySelector<T>(sel as never)! as T;

function StepperHarness(props: { initial?: number; onValue?: (v: number) => void }) {
  const [v, setV] = useState(props.initial ?? 100);
  return (
    <Stepper
      label="Tempo"
      value={v}
      min={20}
      max={300}
      format={(x) => `${x} BPM`}
      onChange={(x) => {
        setV(x);
        props.onValue?.(x);
      }}
    />
  );
}

describe('Stepper', () => {
  it('exposes an accessible spinbutton and labelled buttons', async () => {
    await mount(<StepperHarness />);
    const spin = q('[role="spinbutton"]');
    expect(spin.getAttribute('aria-label')).toBe('Tempo');
    expect(spin.getAttribute('aria-valuenow')).toBe('100');
    expect(spin.getAttribute('aria-valuemin')).toBe('20');
    expect(spin.getAttribute('aria-valuemax')).toBe('300');
    expect(spin.getAttribute('aria-valuetext')).toBe('100 BPM');
    expect(spin.tabIndex).toBe(0);
    expect(q('[aria-label="Increase Tempo"]')).toBeTruthy();
    expect(q('[aria-label="Decrease Tempo"]')).toBeTruthy();
  });

  it('can announce more than it shows (ariaValueText)', async () => {
    await mount(
      <Stepper label="Tempo" value={100} min={20} max={300} format={String} ariaValueText={(v) => `${v} BPM`} onChange={() => {}} />,
    );
    const spin = q('[role="spinbutton"]');
    expect(spin.textContent).toBe('100');
    expect(spin.getAttribute('aria-valuetext')).toBe('100 BPM');
  });

  it('responds to keyboard', async () => {
    await mount(<StepperHarness />);
    const spin = q('[role="spinbutton"]');
    await key(spin, 'ArrowUp');
    expect(spin.getAttribute('aria-valuenow')).toBe('101');
    await key(spin, 'PageDown');
    expect(spin.getAttribute('aria-valuenow')).toBe('91');
    await key(spin, 'End');
    expect(spin.getAttribute('aria-valuenow')).toBe('300');
    expect(q<HTMLButtonElement>('[aria-label="Increase Tempo"]').disabled).toBe(true);
    await key(spin, 'Home');
    expect(spin.getAttribute('aria-valuenow')).toBe('20');
  });

  it('steps once per tap and repeats while held', async () => {
    vi.useFakeTimers();
    const seen: number[] = [];
    await mount(<StepperHarness onValue={(v) => seen.push(v)} />);
    const plus = q('[aria-label="Increase Tempo"]');

    await pointer(plus, 'pointerdown');
    await pointer(plus, 'pointerup');
    await act(() => void plus.click()); // the click after a tap must not step again
    expect(seen).toEqual([101]);

    await pointer(plus, 'pointerdown');
    await act(() => void vi.advanceTimersByTime(399));
    expect(seen).toEqual([101, 102]);
    await act(() => void vi.advanceTimersByTime(1000));
    const held = seen.length;
    expect(held).toBeGreaterThan(6);
    await pointer(plus, 'pointerup');
    await act(() => void vi.advanceTimersByTime(1000));
    expect(seen.length).toBe(held);
    expect(seen).toEqual(Array.from({ length: held }, (_, i) => 101 + i));
  });

  it('steps on clicks that come without a pointer press (keyboard, assistive tech)', async () => {
    const seen: number[] = [];
    await mount(<StepperHarness onValue={(v) => seen.push(v)} />);
    await act(() => void q('[aria-label="Decrease Tempo"]').click());
    expect(seen).toEqual([99]);
  });
});

describe('Slider', () => {
  function SliderHarness({ onEnd }: { onEnd?: (v: number) => void }) {
    const [v, setV] = useState(50);
    return <Slider label="Volume" value={v} min={0} max={100} format={(x) => `${x}%`} onChange={setV} onChangeEnd={onEnd} />;
  }

  it('exposes an accessible slider and handles keys', async () => {
    const onEnd = vi.fn();
    await mount(<SliderHarness onEnd={onEnd} />);
    const s = q('[role="slider"]');
    expect(s.getAttribute('aria-label')).toBe('Volume');
    expect(s.getAttribute('aria-valuetext')).toBe('50%');
    expect(s.tabIndex).toBe(0);
    await key(s, 'ArrowRight');
    expect(s.getAttribute('aria-valuenow')).toBe('51');
    await key(s, 'PageUp');
    expect(s.getAttribute('aria-valuenow')).toBe('61');
    await key(s, 'Home');
    expect(s.getAttribute('aria-valuenow')).toBe('0');
    await act(() => void s.dispatchEvent(new KeyboardEvent('keyup', { key: 'Home', bubbles: true })));
    expect(onEnd).toHaveBeenCalledWith(0);
  });

  it('jumps to the tapped position and follows a drag', async () => {
    const onEnd = vi.fn();
    await mount(<SliderHarness onEnd={onEnd} />);
    const s = q('[role="slider"]');
    const track = q('.slider-track');
    track.getBoundingClientRect = () => ({ left: 100, width: 200, top: 0, height: 6, right: 300, bottom: 6, x: 100, y: 0, toJSON() {} });
    await pointer(s, 'pointerdown', { clientX: 150 });
    expect(s.getAttribute('aria-valuenow')).toBe('25');
    await pointer(s, 'pointermove', { clientX: 290 });
    expect(s.getAttribute('aria-valuenow')).toBe('95');
    await pointer(s, 'pointermove', { clientX: 999 });
    expect(s.getAttribute('aria-valuenow')).toBe('100');
    await pointer(s, 'pointerup');
    expect(onEnd).toHaveBeenCalledWith(100);
    await pointer(s, 'pointermove', { clientX: 100 }); // not dragging any more
    expect(s.getAttribute('aria-valuenow')).toBe('100');
  });
});

describe('Segmented', () => {
  function SegHarness() {
    const [v, setV] = useState<'sine' | 'square' | 'triangle'>('sine');
    return (
      <Segmented
        label="Waveform"
        value={v}
        onChange={setV}
        options={[
          { value: 'sine', label: 'Sine' },
          { value: 'square', label: 'Square' },
          { value: 'triangle', label: '△', ariaLabel: 'Triangle' },
        ]}
      />
    );
  }

  const checked = () => q('[role="radio"][aria-checked="true"]').textContent;

  it('is a labelled radiogroup with a single tab stop', async () => {
    await mount(<SegHarness />);
    expect(q('[role="radiogroup"]').getAttribute('aria-label')).toBe('Waveform');
    const radios = [...root.querySelectorAll<HTMLElement>('[role="radio"]')];
    expect(radios.map((r) => r.tabIndex)).toEqual([0, -1, -1]);
    expect(radios[2]!.getAttribute('aria-label')).toBe('Triangle');
    expect(checked()).toBe('Sine');
  });

  it('selects by click and by arrow keys with wrapping', async () => {
    await mount(<SegHarness />);
    const group = q('[role="radiogroup"]');
    await act(() => void root.querySelectorAll<HTMLElement>('[role="radio"]')[1]!.click());
    expect(checked()).toBe('Square');
    await key(group, 'ArrowRight');
    expect(checked()).toBe('△');
    await key(group, 'ArrowRight');
    expect(checked()).toBe('Sine');
    await key(group, 'ArrowLeft');
    expect(checked()).toBe('△');
    await key(group, 'Home');
    expect(checked()).toBe('Sine');
    expect(document.activeElement?.textContent).toBe('Sine');
  });
});
