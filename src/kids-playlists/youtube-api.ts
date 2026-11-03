import { getAccessToken, type AuthDeps } from './auth';
import type { Video } from './types';

export interface YouTubeApi {
  myPlaylists(): Promise<{ id: string; title: string }[]>;
  playlistVideos(playlistId: string): Promise<Video[]>;
  accountName(): Promise<string>;
}

const BASE = 'https://www.googleapis.com/youtube/v3/';
const UNAVAILABLE_PRIVACY = new Set(['private', 'privacyStatusUnspecified']);

const DURATION_BATCH = 50;
const ISO_DURATION = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/;

type Thumb = { url: string };

/** Seconds in an ISO 8601 duration such as PT5M3S; undefined for zero or unparseable. */
export function parseDuration(iso: unknown): number | undefined {
  const m = typeof iso === 'string' ? ISO_DURATION.exec(iso) : null;
  if (!m) return undefined;
  const [d, h, min, sec] = m.slice(1).map((x) => Number(x ?? 0)) as number[];
  const total = d! * 86400 + h! * 3600 + min! * 60 + sec!;
  return total > 0 ? total : undefined;
}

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

  async function listVideos(playlistId: string): Promise<Video[]> {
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
  }

  async function addDurations(videos: Video[]): Promise<void> {
    const byId = new Map(videos.map((v) => [v.id, v]));
    const ids = [...byId.keys()];
    for (let i = 0; i < ids.length; i += DURATION_BATCH) {
      const batch = ids.slice(i, i + DURATION_BATCH).join(',');
      const page = await get(
        `videos?part=contentDetails&maxResults=${DURATION_BATCH}&id=${batch}`
      );
      for (const item of page.items ?? []) {
        const sec = parseDuration(item?.contentDetails?.duration);
        const video = byId.get(item?.id);
        if (video && sec !== undefined) video.durationSec = sec;
      }
    }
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
      const videos = await listVideos(playlistId);
      try {
        await addDurations(videos);
      } catch {
        // durations are cosmetic; tiles without one show no time
      }
      return videos;
    },
    async accountName() {
      const page = await get('channels?part=snippet&mine=true');
      return page.items?.[0]?.snippet?.title ?? '';
    }
  };
}
