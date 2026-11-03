import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthRevokedError } from './auth';
import {
  createCatalogService,
  fetchCatalog,
  homeRows,
  kidsPlaylists
} from './catalog';
import type { Catalog, Schema, Store } from './types';
import type { YouTubeApi } from './youtube-api';

function memStore(initial: Partial<Schema> = {}): Store {
  const m: Partial<Schema> = { ...initial };
  return {
    get: (k) => m[k] as never,
    set: (k, val) => void (m[k] = val as never),
    remove: (k) => void delete m[k]
  };
}
// src/ is type-checked without Node types.
type Listener = (reason: unknown) => void;
const proc = (
  globalThis as unknown as {
    process: {
      on(event: string, cb: Listener): void;
      off(event: string, cb: Listener): void;
    };
  }
).process;
const v = (id: string) => ({ id, title: id, thumbnailUrl: `t-${id}` });
function fakeApi(
  lists: { id: string; title: string }[],
  videos: Record<string, ReturnType<typeof v>[]>
): YouTubeApi {
  return {
    myPlaylists: async () => lists,
    playlistVideos: async (id) => videos[id] ?? [],
    accountName: async () => 'acct'
  };
}

describe('kidsPlaylists', () => {
  it('keeps Kids: playlists and strips the prefix', () => {
    const all = [
      { id: '1', title: 'Kids: Bluey' },
      { id: '2', title: 'kids:Science' },
      { id: '3', title: 'KIDS:  Songs' },
      { id: '4', title: 'My Kids stuff' },
      { id: '5', title: 'Kidsville' }
    ];
    expect(kidsPlaylists(all)).toEqual([
      { id: '1', title: 'Bluey' },
      { id: '2', title: 'Science' },
      { id: '3', title: 'Songs' }
    ]);
  });
  it('falls back to "Kids" for an empty remainder', () => {
    expect(kidsPlaylists([{ id: '1', title: 'Kids:' }])).toEqual([
      { id: '1', title: 'Kids' }
    ]);
  });
});

describe('fetchCatalog', () => {
  it('preserves order and drops empty playlists', async () => {
    const api = fakeApi(
      [
        { id: 'b', title: 'Kids: B' },
        { id: 'x', title: 'Kids: Empty' },
        { id: 'a', title: 'Kids: A' },
        { id: 'o', title: 'Other' }
      ],
      { a: [v('a1')], b: [v('b1'), v('b2')], o: [v('o1')] }
    );
    expect(await fetchCatalog(api, 123)).toEqual({
      syncedAt: 123,
      playlists: [
        { id: 'b', title: 'B', videos: [v('b1'), v('b2')] },
        { id: 'a', title: 'A', videos: [v('a1')] }
      ]
    });
  });
});

describe('homeRows', () => {
  it('ignores carried-over shelf rows', () => {
    const catalog: Catalog = {
      syncedAt: 1,
      playlists: [
        { id: 'a', title: 'A', source: 'playlist', videos: [v('a1')] },
        { id: 's', title: 'S', source: 'shelf', videos: [v('s1')] },
        { id: 'b', title: 'B', videos: [v('b1')] }
      ]
    };
    expect(homeRows(catalog).map((p) => p.id)).toEqual(['a', 'b']);
  });

  it('drops empty rows and handles no catalog', () => {
    expect(homeRows(undefined)).toEqual([]);
    expect(
      homeRows({
        syncedAt: 1,
        playlists: [
          { id: 'e', title: 'E', videos: [] },
          { id: 'a', title: 'A', videos: [v('a1')] }
        ]
      }).map((p) => p.id)
    ).toEqual(['a']);
  });
});

describe('CatalogService', () => {
  afterEach(() => vi.useRealTimers());
  const api = () => fakeApi([{ id: 'a', title: 'Kids: A' }], { a: [v('a1')] });

  it('refresh stores the catalog with syncedAt and notifies', async () => {
    const store = memStore();
    const svc = createCatalogService(api(), store, () => 777);
    const cb = vi.fn();
    svc.onChange(cb);
    const c = await svc.refresh();
    expect(c.syncedAt).toBe(777);
    expect(store.get('catalog')).toEqual(c);
    expect(cb).toHaveBeenCalledWith(c);
  });

  it('unsubscribe stops notifications', async () => {
    const svc = createCatalogService(api(), memStore(), () => 1);
    const cb = vi.fn();
    svc.onChange(cb)();
    await svc.refresh();
    expect(cb).not.toHaveBeenCalled();
  });

  it('current() survives re-creation from the store', async () => {
    const store = memStore();
    await createCatalogService(api(), store, () => 5).refresh();
    expect(
      createCatalogService(api(), store, () => 9).current()?.syncedAt
    ).toBe(5);
  });

  it('failed refresh keeps the cached catalog and does not notify', async () => {
    const cached: Catalog = {
      playlists: [{ id: 'z', title: 'Z', videos: [v('z1')] }],
      syncedAt: 1
    };
    const store = memStore({ catalog: cached });
    const bad: YouTubeApi = {
      ...api(),
      myPlaylists: async () => {
        throw new Error('offline');
      }
    };
    const svc = createCatalogService(bad, store, () => 2);
    const cb = vi.fn();
    svc.onChange(cb);
    await expect(svc.refresh()).rejects.toThrow('offline');
    expect(store.get('catalog')).toEqual(cached);
    expect(homeRows(svc.current()).map((p) => p.id)).toEqual(['z']);
    expect(cb).not.toHaveBeenCalled();
  });

  it('startAutoRefresh refreshes every 6 h until stopped', async () => {
    vi.useFakeTimers();
    const a = api();
    const spy = vi.spyOn(a, 'myPlaylists');
    const svc = createCatalogService(a, memStore(), () => 1);
    const stop = svc.startAutoRefresh();
    await vi.advanceTimersByTimeAsync(21_600_000 - 1);
    expect(spy).toHaveBeenCalledTimes(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(spy).toHaveBeenCalledTimes(1);
    stop();
    await vi.advanceTimersByTimeAsync(21_600_000 * 2);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('startAutoRefresh passes scheduled failures to onError', async () => {
    vi.useFakeTimers();
    const err = new AuthRevokedError('revoked');
    const bad: YouTubeApi = {
      ...api(),
      myPlaylists: async () => {
        throw err;
      }
    };
    const onError = vi.fn();
    const stop = createCatalogService(
      bad,
      memStore(),
      () => 1
    ).startAutoRefresh(onError);
    await vi.advanceTimersByTimeAsync(21_600_000);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls[0]![0]).toBe(err);
    await vi.advanceTimersByTimeAsync(21_600_000);
    expect(onError).toHaveBeenCalledTimes(2);
    stop();
  });

  it('startAutoRefresh without onError swallows failures and keeps ticking', async () => {
    vi.useFakeTimers();
    const unhandled = vi.fn();
    proc.on('unhandledRejection', unhandled);
    const bad = api();
    const spy = vi
      .spyOn(bad, 'myPlaylists')
      .mockRejectedValue(new AuthRevokedError('x'));
    const stop = createCatalogService(
      bad,
      memStore(),
      () => 1
    ).startAutoRefresh();
    await vi.advanceTimersByTimeAsync(21_600_000 * 2);
    stop();
    vi.useRealTimers();
    await new Promise((r) => setTimeout(r, 0));
    proc.off('unhandledRejection', unhandled);
    expect(spy).toHaveBeenCalledTimes(2);
    expect(unhandled).not.toHaveBeenCalled();
  });

  it('coalesces overlapping refreshes into one in-flight run plus one follow-up', async () => {
    const a = api();
    const spy = vi.spyOn(a, 'myPlaylists');
    const svc = createCatalogService(a, memStore(), () => 1);
    const results = await Promise.all([
      svc.refresh(),
      svc.refresh(),
      svc.refresh()
    ]);
    await new Promise((r) => setTimeout(r, 0));
    expect(results).toHaveLength(3);
    expect(spy).toHaveBeenCalledTimes(2);
  });
});
