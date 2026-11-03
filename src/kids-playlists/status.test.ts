import { describe, expect, it, vi } from 'vitest';
import { createStatus } from './status';

describe('createStatus', () => {
  it('starts empty and merges patches', () => {
    const s = createStatus();
    expect(s.get()).toEqual({});
    s.set({ lastError: 'offline', revoked: false });
    s.set({ homeProblem: 'no template tile' });
    expect(s.get()).toEqual({
      lastError: 'offline',
      revoked: false,
      homeProblem: 'no template tile'
    });
  });

  it('an undefined value clears the field', () => {
    const s = createStatus();
    s.set({ lastError: 'offline', homeProblem: 'x' });
    s.set({ lastError: undefined });
    expect(s.get()).toEqual({ homeProblem: 'x' });
  });

  it('notifies on change until unsubscribed, and not when nothing changed', () => {
    const s = createStatus();
    const cb = vi.fn();
    const off = s.onChange(cb);
    s.set({ lastError: 'a' });
    s.set({ lastError: 'a' });
    expect(cb).toHaveBeenCalledTimes(1);
    expect(cb).toHaveBeenCalledWith({ lastError: 'a' });
    off();
    s.set({ lastError: 'b' });
    expect(cb).toHaveBeenCalledTimes(1);
  });
});
