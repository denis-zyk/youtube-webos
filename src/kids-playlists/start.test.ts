import { describe, expect, it, vi } from 'vitest';
import { AuthRevokedError } from './auth';
import type { CatalogService } from './catalog';
import fixture from './fixtures/shelf-home';
import { startKidsPlaylists } from './start';
import { createStatus } from './status';
import { createStore } from './storage';
import type { Catalog } from './types';

type Obj = Record<string, any>;

const catalogA: Catalog = {
  syncedAt: 1,
  playlists: [
    {
      id: 'PL-A',
      title: 'A',
      videos: [{ id: 'aaaaaaaaaaa', title: 'Video a', thumbnailUrl: '' }]
    }
  ]
};
const homeText = JSON.stringify(fixture);
const titles = (o: Obj): string[] =>
  o.contents.tvBrowseRenderer.content.tvSurfaceContentRenderer.content.sectionListRenderer.contents.map(
    (s: Obj) =>
      s.shelfRenderer.headerRenderer.shelfHeaderRenderer.title.simpleText
  );

function setup(
  opts: {
    enabled?: boolean;
    current?: () => Catalog | undefined;
    refresh?: () => Promise<Catalog>;
  } = {}
) {
  localStorage.clear();
  const store = createStore();
  store.set('catalog', catalogA);
  const listeners: ((c: Catalog) => void)[] = [];
  const catalog: CatalogService = {
    current: opts.current ?? (() => store.get('catalog')),
    refresh: vi.fn(opts.refresh ?? (async () => catalogA)),
    onChange: (cb) => {
      listeners.push(cb);
      return () => {};
    },
    startAutoRefresh: vi.fn(() => () => {})
  };
  const status = createStatus();
  const target = { parse: JSON.parse };
  let enabled = opts.enabled ?? true;
  startKidsPlaylists({
    store,
    catalog,
    status,
    enabled: () => enabled,
    isChild: () => true,
    target
  });
  return {
    store,
    catalog,
    status,
    target,
    listeners,
    setEnabled: (v: boolean) => (enabled = v)
  };
}

describe('startKidsPlaylists', () => {
  it('rewrites the kids home from the cached catalog synchronously', () => {
    const { target } = setup();
    const parsed = target.parse(homeText) as Obj;
    expect(titles(parsed)).toEqual(['A', 'Shared', 'Approved for you']);
  });

  it('leaves the global JSON.parse alone', () => {
    const before = JSON.parse;
    setup();
    expect(JSON.parse).toBe(before);
  });

  it('passes the reviver and other responses through', () => {
    const { target } = setup();
    expect(target.parse('{"a":1}', (k, v) => (k === 'a' ? 2 : v))).toEqual({
      a: 2
    });
    expect(() => target.parse('{nope')).toThrow(SyntaxError);
  });

  it('disabled: parse result untouched', () => {
    const { target } = setup({ enabled: false });
    expect(target.parse(homeText)).toEqual(fixture);
  });

  it('records an unchanged reason in status.homeProblem; a later rewrite clears it', () => {
    const { target, status } = setup();
    const empty = structuredClone(fixture) as Obj;
    for (const s of empty.contents.tvBrowseRenderer.content
      .tvSurfaceContentRenderer.content.sectionListRenderer.contents)
      s.shelfRenderer.content.horizontalListRenderer.items = [];
    target.parse(JSON.stringify(empty));
    expect(status.get().homeProblem).toBe('no template tile');
    target.parse(homeText);
    expect(status.get().homeProblem).toBeUndefined();
  });

  it('a throwing rewrite still returns the parsed value', () => {
    const { target } = setup({
      current: () => {
        throw new Error('storage gone');
      }
    });
    expect(target.parse(homeText)).toEqual(fixture);
  });

  it('a parse made from inside the hook does not re-enter it', () => {
    let target: { parse: typeof JSON.parse } | undefined;
    let calls = 0;
    const ctx = setup({
      current: () => {
        calls++;
        return target!.parse(JSON.stringify(catalogA)) as Catalog;
      }
    });
    target = ctx.target;
    expect(titles(ctx.target.parse(homeText) as Obj)[0]).toBe('A');
    expect(calls).toBe(1);
  });

  it('refreshes once at start and records a refresh failure in status.lastError; cached rows still used', async () => {
    const { catalog, status, target } = setup({
      refresh: async () => {
        throw new AuthRevokedError('refresh token revoked');
      }
    });
    expect(catalog.refresh).toHaveBeenCalledTimes(1);
    expect(catalog.startAutoRefresh).toHaveBeenCalledTimes(1);
    await vi.waitFor(() =>
      expect(status.get()).toMatchObject({
        lastError: 'refresh token revoked',
        revoked: true
      })
    );
    expect(titles(target.parse(homeText) as Obj)[0]).toBe('A');
  });

  it('a later successful refresh clears the error', async () => {
    const { status, listeners } = setup({
      refresh: async () => {
        throw new Error('offline');
      }
    });
    await vi.waitFor(() => expect(status.get().lastError).toBe('offline'));
    for (const cb of listeners) cb(catalogA);
    expect(status.get()).toEqual({ revoked: false });
  });

  it('auto-refresh failures reach the status', () => {
    const { catalog, status } = setup();
    const onError = vi.mocked(catalog.startAutoRefresh).mock.calls[0]![0]!;
    onError(new Error('quota'));
    expect(status.get()).toMatchObject({ lastError: 'quota', revoked: false });
  });
});
