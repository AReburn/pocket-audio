import { describe, expect, it, vi } from 'vitest';
import { createTabScope } from '../../src/tabs/lifecycle';

describe('TabScope', () => {
  it('runs leave callbacks once, newest first, and isolates failures', () => {
    const scope = createTabScope('tuner');
    const order: string[] = [];
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    scope.onLeave(() => order.push('first'));
    scope.onLeave(() => {
      throw new Error('boom');
    });
    scope.onLeave(() => order.push('last'));
    expect(scope.active).toBe(true);

    scope.leave();
    scope.leave();
    expect(scope.active).toBe(false);
    expect(order).toEqual(['last', 'first']);
    expect(error).toHaveBeenCalledTimes(1);
    error.mockRestore();
  });

  it('can unregister, including the same function registered twice', () => {
    const scope = createTabScope('tone');
    const fn = vi.fn();
    const off = scope.onLeave(fn);
    scope.onLeave(fn);
    off();
    scope.leave();
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('runs callbacks registered after leave immediately', () => {
    const scope = createTabScope('metronome');
    scope.leave();
    const fn = vi.fn();
    scope.onLeave(fn);
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
