import { getAccessToken, type AuthDeps } from './auth';
import type { Video } from './types';

export interface YouTubeApi {
  myPlaylists(): Promise<{ id: string; title: string }[]>;
  playlistVideos(playlistId: string): Promise<Video[]>;
  accountName(): Promise<string>;
}

const BASE = 'https://www.googleapis.com/youtube/v3/';
const UNAVAILABLE_PRIVACY = new Set(['private', 'privacyStatusUnspecified']);

type Thumb = { url: string };
type Page = { items?: any[]; nextPageToken?: string };

export function createYouTubeApi(deps: AuthDeps): YouTubeApi {
  async function get(path: string): Promise<Page> {
    const url = BASE + path;
    for (let attempt = 0; ; attempt++) {
      const token = await getAccessToken(
        deps,
        attempt > 0 ? { force: true } : undefined
      );
      const res = await deps.fetch(url, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.status === 401 && attempt === 0) continue;
      if (!res.ok) throw new Error(`YouTube API ${res.status}: ${path}`);
      return (await res.json()) as Page;
    }
  }

  async function getAll(path: string): Promise<any[]> {
    const items: any[] = [];
    let pageToken: string | undefined;
    do {
      const page = await get(
        pageToken ? `${path}&pageToken=${encodeURIComponent(pageToken)}` : path
      );
      items.push(...(page.items ?? []));
      pageToken = page.nextPageToken;
    } while (pageToken);
    return items;
  }

  return {
    async myPlaylists() {
      const items = await getAll(
        'playlists?part=snippet&mine=true&maxResults=50'
      );
      return items.map((i) => ({
        id: i.id as string,
        title: i.snippet.title as string
      }));
    },
    async playlistVideos(playlistId) {
      const items = await getAll(
        `playlistItems?part=snippet,status&maxResults=50&playlistId=${encodeURIComponent(playlistId)}`
      );
      return items
        .filter(
          (i) =>
            !UNAVAILABLE_PRIVACY.has(i.status?.privacyStatus) &&
            i.snippet?.title !== 'Deleted video'
        )
        .map((i): Video => {
          const t = i.snippet.thumbnails ?? {};
          const thumb: Thumb | undefined = t.high ?? t.medium ?? t.default;
          return {
            id: i.snippet.resourceId.videoId,
            title: i.snippet.title,
            thumbnailUrl: thumb?.url ?? ''
          };
        });
    },
    async accountName() {
      const page = await get('channels?part=snippet&mine=true');
      return page.items?.[0]?.snippet?.title ?? '';
    }
  };
}
