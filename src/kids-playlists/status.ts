/** What the settings panel shows about the last refresh and the last Home rewrite. */
export type Status = {
  lastError?: string;
  revoked?: boolean;
  homeProblem?: string;
};
/** A patch; an undefined value clears that field. */
export type StatusPatch = { [K in keyof Status]?: Status[K] | undefined };

export interface StatusStore {
  get(): Status;
  set(patch: StatusPatch): void;
  onChange(cb: (s: Status) => void): () => void;
}

export function createStatus(): StatusStore {
  let current: Status = {};
  const listeners = new Set<(s: Status) => void>();
  return {
    get: () => current,
    set(patch) {
      const next: Record<string, unknown> = { ...current };
      for (const [k, v] of Object.entries(patch)) {
        if (v === undefined) delete next[k];
        else next[k] = v;
      }
      const changed = (
        Object.keys({ ...current, ...next }) as (keyof Status)[]
      ).some((k) => current[k] !== (next as Status)[k]);
      if (!changed) return;
      current = next as Status;
      listeners.forEach((cb) => cb(current));
    },
    onChange(cb) {
      listeners.add(cb);
      return () => void listeners.delete(cb);
    }
  };
}
