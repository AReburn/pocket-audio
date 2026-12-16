import { describe, expect, it } from 'vitest';
import { effectiveSubdivisions, groupsFor, groupStarts, isEighthMeter, isGroupStart } from '../../src/tabs/Metronome/grouping';

describe('beat grouping (#67)', () => {
  it('counts 6/8 as 3+3 and 7/8 as 2+2+3', () => {
    expect(groupsFor(6)).toEqual([3, 3]);
    expect(groupsFor(7)).toEqual([2, 2, 3]);
    expect(groupStarts(6)).toEqual([0, 3]);
    expect(groupStarts(7)).toEqual([0, 2, 4]);
  });

  it('leaves 2/4 to 5/4 as one group, so nothing extra is accented', () => {
    for (const n of [2, 3, 4, 5]) {
      expect(groupsFor(n)).toEqual([n]);
      expect(groupStarts(n)).toEqual([0]);
      for (let i = 0; i < n; i++) expect(isGroupStart(i, n)).toBe(false);
    }
  });

  it('groups always add up to the bar', () => {
    for (let n = 1; n <= 8; n++) expect(groupsFor(n).reduce((a, b) => a + b, 0)).toBe(n);
  });

  it('marks secondary accents only on group starts after the first beat', () => {
    expect([0, 1, 2, 3, 4, 5].map((i) => isGroupStart(i, 6))).toEqual([false, false, false, true, false, false]);
    expect([0, 1, 2, 3, 4, 5, 6].map((i) => isGroupStart(i, 7))).toEqual([false, false, true, false, true, false, false]);
  });

  it('plays no subdivisions in /8 meters but keeps the saved choice elsewhere', () => {
    expect(isEighthMeter(6)).toBe(true);
    expect(isEighthMeter(7)).toBe(true);
    expect(isEighthMeter(4)).toBe(false);
    expect(effectiveSubdivisions(3, 6)).toBe(1);
    expect(effectiveSubdivisions(4, 7)).toBe(1);
    expect(effectiveSubdivisions(3, 4)).toBe(3);
  });
});
