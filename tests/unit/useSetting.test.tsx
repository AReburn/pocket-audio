// @vitest-environment happy-dom
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import { STORAGE_KEY, resetSettings, setSetting, useSetting } from '../../src/state/settings';

describe('useSetting', () => {
  const root = document.createElement('div');
  afterEach(() => {
    render(null, root);
    resetSettings();
  });

  it('re-renders subscribers and persists writes', async () => {
    let renders = 0;
    function Bpm() {
      renders++;
      const [bpm, setBpm] = useSetting('metronome.bpm');
      return <button onClick={() => setBpm((b) => b + 1)}>{bpm}</button>;
    }
    await act(() => render(<Bpm />, root));
    expect(root.textContent).toBe('100');

    await act(() => void root.querySelector('button')!.click());
    expect(root.textContent).toBe('101');
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY)!).settings.metronome.bpm).toBe(101);

    const before = renders;
    await act(() => setSetting('a4', 442)); // unrelated setting: no re-render
    expect(renders).toBe(before);

    await act(() => setSetting('metronome.bpm', 60));
    expect(root.textContent).toBe('60');
  });
});
