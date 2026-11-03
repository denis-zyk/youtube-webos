export type Tokens = {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
};
export type Video = {
  id: string;
  title: string;
  thumbnailUrl: string;
  /** Absent when unknown (live streams, catalogs cached before durations were fetched). */
  durationSec?: number;
};
/** `source: 'shelf'` rows come from a carried-over Popcorn Kids catalog and are ignored. */
export type Playlist = {
  id: string;
  title: string;
  videos: Video[];
  source?: 'playlist' | 'shelf';
};
export type Catalog = { playlists: Playlist[]; syncedAt: number };
export type Schema = {
  tokens: Tokens;
  catalog: Catalog;
  accountName: string;
};
export interface Store {
  get<K extends keyof Schema>(key: K): Schema[K] | undefined;
  set<K extends keyof Schema>(key: K, value: Schema[K]): void;
  remove(key: keyof Schema): void;
}
