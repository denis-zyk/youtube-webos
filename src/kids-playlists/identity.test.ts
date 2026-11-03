import { beforeEach, describe, expect, it } from 'vitest';
import { activeIdentityIsChild, IDENTITY_KEY } from './identity';

beforeEach(() => localStorage.clear());

describe('activeIdentityIsChild', () => {
  it('reads the key YouTube uses for the last identity', () => {
    expect(IDENTITY_KEY).toBe('yt.leanback.default::last-identity-used');
  });

  it('true for a child persona (as seen on the TV in the spike)', () => {
    localStorage.setItem(
      IDENTITY_KEY,
      JSON.stringify({ data: { identityType: 'PERSONA_CHILD' }, expiration: 1 })
    );
    expect(activeIdentityIsChild()).toBe(true);
  });

  it('false for any other identity type', () => {
    localStorage.setItem(
      IDENTITY_KEY,
      JSON.stringify({ data: { identityType: 'PERSONA_ADULT' } })
    );
    expect(activeIdentityIsChild()).toBe(false);
  });

  it('accepts data stored as a JSON string', () => {
    localStorage.setItem(
      IDENTITY_KEY,
      JSON.stringify({
        data: JSON.stringify({ identityType: 'PERSONA_CHILD' })
      })
    );
    expect(activeIdentityIsChild()).toBe(true);
  });

  it.each([
    ['absent', null],
    ['unparseable', '{nope'],
    ['no data', JSON.stringify({ expiration: 1 })],
    ['no identityType', JSON.stringify({ data: {} })],
    ['non-string identityType', JSON.stringify({ data: { identityType: 3 } })]
  ])('undefined when %s', (_, raw) => {
    if (raw !== null) localStorage.setItem(IDENTITY_KEY, raw);
    expect(activeIdentityIsChild()).toBeUndefined();
  });

  it('uses the given storage and never writes to it', () => {
    const writes: string[] = [];
    const storage = {
      getItem: (k: string) =>
        k === IDENTITY_KEY
          ? JSON.stringify({ data: { identityType: 'PERSONA_CHILD' } })
          : null,
      setItem: (k: string) => void writes.push(k),
      removeItem: (k: string) => void writes.push(k)
    } as unknown as Storage;
    expect(activeIdentityIsChild(storage)).toBe(true);
    expect(writes).toEqual([]);
  });

  it('undefined when storage throws', () => {
    const storage = {
      getItem: () => {
        throw new Error('denied');
      }
    } as unknown as Storage;
    expect(activeIdentityIsChild(storage)).toBeUndefined();
  });
});
