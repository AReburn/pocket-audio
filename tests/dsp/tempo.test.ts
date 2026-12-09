import { describe, expect, it } from 'vitest';
import { bpmToInterval } from '../../src/dsp/tempo';

describe('tempo', () => {
  it('converts BPM to seconds per beat', () => {
    expect(bpmToInterval(60)).toBe(1);
    expect(bpmToInterval(120)).toBe(0.5);
  });

  it.todo('tapTempo averages recent taps and ignores stale ones (#13)');
});
