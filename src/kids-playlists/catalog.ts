import type { Catalog, Playlist, Store } from './types';
import type { YouTubeApi } from './youtube-api';

const KIDS_PREFIX = /^kids:\s*/i;
const REFRESH_MS = 21_600_000;

export function kidsPlaylists(
  all: { id: string; title: string }[]
): { id: string; title: string }[] {
  return all
    .filter((p) => KIDS_PREFIX.test(p.title))
    .map((p) => ({
      id: p.id,
      title: p.title.replace(KIDS_PREFIX, '').trim() || 'Kids'
    }));
}

/** The grown-up's Kids: playlists with their videos, in API order; empty ones dropped. */
export async function fetchCatalog(
  api: YouTubeApi,
  now: number
): Promise<Catalog> {
  const lists = kidsPlaylists(await api.myPlaylists());
  const filled = await Promise.all(
    lists.map(
      async (p): Promise<Playlist> => ({
        ...p,
        videos: await api.playlistVideos(p.id)
      })
    )
  );
  return {
    playlists: filled.filter((p) => p.videos.length > 0),
    syncedAt: now
  };
}

/** Rows for the kids Home: ignores Popcorn Kids' carried-over shelf rows and empty rows. */
export function homeRows(catalog: Catalog | undefined): Playlist[] {
  return (catalog?.playlists ?? []).filter(
    (p) => p.source !== 'shelf' && p.videos.length > 0
  );
}

export interface CatalogService {
  current(): Catalog | undefined;
  refresh(): Promise<Catalog>;
  onChange(cb: (c: Catalog) => void): () => void;
  startAutoRefresh(onError?: (e: unknown) => void): () => void;
}

export function createCatalogService(
  api: YouTubeApi,
  store: Store,
  now: () => number
): CatalogService {
  const listeners = new Set<(c: Catalog) => void>();
  const run = async (): Promise<Catalog> => {
    const catalog = await fetchCatalog(api, now());
    store.set('catalog', catalog);
    listeners.forEach((cb) => cb(catalog));
    return catalog;
  };
  // Overlapping refreshes share the run in flight; any that arrived meanwhile trigger one follow-up run.
  let inflight: Promise<Catalog> | undefined;
  let again = false;
  const service: CatalogService = {
    current: () => store.get('catalog'),
    refresh() {
      if (inflight) {
        again = true;
        return inflight;
      }
      const p = run().finally(() => {
        inflight = undefined;
        if (again) {
          again = false;
          void service.refresh().catch(() => {});
        }
      });
      inflight = p;
      return p;
    },
    onChange(cb) {
      listeners.add(cb);
      return () => void listeners.delete(cb);
    },
    startAutoRefresh(onError) {
      const id = setInterval(
        () => void service.refresh().catch((e: unknown) => onError?.(e)),
        REFRESH_MS
      );
      return () => clearInterval(id);
    }
  };
  return service;
}
