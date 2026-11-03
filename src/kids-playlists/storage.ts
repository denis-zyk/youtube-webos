import type { Schema, Store } from './types';

export type * from './types';

/** Same prefix as Popcorn Kids, so its sign-in and catalog carry over. */
const PREFIX = 'pk:';

export function createStore(backend: Storage = window.localStorage): Store {
  return {
    get<K extends keyof Schema>(key: K): Schema[K] | undefined {
      try {
        const raw = backend.getItem(PREFIX + key);
        return raw === null ? undefined : (JSON.parse(raw) as Schema[K]);
      } catch {
        return undefined;
      }
    },
    set(key, value) {
      backend.setItem(PREFIX + key, JSON.stringify(value));
    },
    remove(key) {
      backend.removeItem(PREFIX + key);
    }
  };
}
