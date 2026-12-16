import { describe, expect, it } from 'vitest';
import { LABEL_INSET, layoutFreqLabels, plotArea } from '../../src/tabs/Analyzer/spectrumView';

// Roughly the 11 px UI font: 6 px per character.
const measure = (t: string) => t.length * 6;

describe('spectrum frequency labels', () => {
  for (const width of [320, 358, 700]) {
    it(`stay inside the plot, off its borders, and apart at ${width} px wide`, () => {
      const p = plotArea(width, 200);
      const labels = layoutFreqLabels(measure, p);
      const boxes = labels.map((l) => [l.x, l.x + measure(l.text)] as const).sort((a, b) => a[0] - b[0]);
      expect(boxes[0]![0]).toBeGreaterThanOrEqual(p.left + LABEL_INSET);
      expect(boxes.at(-1)![1]).toBeLessThanOrEqual(p.left + p.width - LABEL_INSET);
      for (let i = 1; i < boxes.length; i++) expect(boxes[i]![0]).toBeGreaterThan(boxes[i - 1]![1]);
    });
  }

  it('keeps the major labels and right-aligns 20k inside the plot', () => {
    const p = plotArea(358, 200);
    const labels = layoutFreqLabels(measure, p);
    expect(labels.filter((l) => l.major).map((l) => l.text)).toEqual(['100', '1k', '10k']);
    const last = labels.find((l) => l.text === '20k')!;
    expect(last.x + measure('20k')).toBe(p.left + p.width - LABEL_INSET);
  });
});
