import { beforeEach, describe, expect, it } from 'vitest';
import { createStore } from './storage';
import type { Schema } from './types';

const samples: Schema = {
  tokens: { accessToken: 'a', refreshToken: 'r', expiresAt: 123 },
  catalog: {
    playlists: [
      {
        id: 'p1',
        title: 'Kids: Cartoons',
        videos: [{ id: 'v1', title: 'T', thumbnailUrl: 'u' }]
      }
    ],
    syncedAt: 456
  },
  accountName: 'Mom'
};

describe('createStore', () => {
  beforeEach(() => localStorage.clear());

  it.each(Object.keys(samples) as (keyof Schema)[])(
    'round-trips %s and stores under pk:%s',
    (key) => {
      const store = createStore();
      store.set(key, samples[key] as never);
      expect(store.get(key)).toEqual(samples[key]);
      expect(JSON.parse(localStorage.getItem(`pk:${key}`)!)).toEqual(
        samples[key]
      );
    }
  );

  it('returns undefined for missing keys', () => {
    expect(createStore().get('tokens')).toBeUndefined();
  });

  it('returns undefined for corrupt JSON instead of throwing', () => {
    localStorage.setItem('pk:tokens', '{not json');
    expect(createStore().get('tokens')).toBeUndefined();
  });

  it('remove deletes only the pk: key', () => {
    localStorage.setItem('other', 'keep');
    const store = createStore();
    store.set('accountName', 'x');
    store.remove('accountName');
    expect(localStorage.getItem('pk:accountName')).toBeNull();
    expect(store.get('accountName')).toBeUndefined();
    expect(localStorage.getItem('other')).toBe('keep');
  });

  it('accepts a custom backend', () => {
    const backend = new Map<string, string>();
    const fake = {
      getItem: (k: string) => backend.get(k) ?? null,
      setItem: (k: string, v: string) => void backend.set(k, v),
      removeItem: (k: string) => void backend.delete(k)
    } as unknown as Storage;
    createStore(fake).set('accountName', 'K');
    expect(backend.get('pk:accountName')).toBe('"K"');
  });
});
