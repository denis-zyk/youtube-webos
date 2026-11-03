import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./auth', async (orig) => {
  const actual = await orig<typeof import('./auth')>();
  return { ...actual, getAccessToken: vi.fn() };
});

import { getAccessToken, AuthRevokedError, type AuthDeps } from './auth';
import { createYouTubeApi } from './youtube-api';

const BASE = 'https://www.googleapis.com/youtube/v3/';
const mockToken = vi.mocked(getAccessToken);

type Call = { url: string; headers: Record<string, string> };
function setup(responses: { status?: number; body?: unknown }[]) {
  const calls: Call[] = [];
  let i = 0;
  const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({
      url: String(url),
      headers: (init?.headers ?? {}) as Record<string, string>
    });
    const r = responses[i++]!;
    const status = r.status ?? 200;
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => r.body ?? {}
    } as Response;
  });
  const deps = { fetch: fetchFn as unknown as typeof fetch } as AuthDeps;
  return { api: createYouTubeApi(deps), calls };
}

beforeEach(() => {
  mockToken.mockReset();
  mockToken.mockResolvedValue('tok');
});

describe('myPlaylists', () => {
  it('follows nextPageToken across pages with bearer auth', async () => {
    const { api, calls } = setup([
      {
        body: {
          items: [{ id: 'a', snippet: { title: 'Kids: A' } }],
          nextPageToken: 'P2'
        }
      },
      { body: { items: [{ id: 'b', snippet: { title: 'B' } }] } }
    ]);
    expect(await api.myPlaylists()).toEqual([
      { id: 'a', title: 'Kids: A' },
      { id: 'b', title: 'B' }
    ]);
    expect(calls[0]!.url).toBe(
      BASE + 'playlists?part=snippet&mine=true&maxResults=50'
    );
    expect(calls[1]!.url).toBe(
      BASE + 'playlists?part=snippet&mine=true&maxResults=50&pageToken=P2'
    );
    expect(calls[0]!.headers.Authorization).toBe('Bearer tok');
  });
});

describe('playlistVideos', () => {
  const item = (
    id: string,
    title: string,
    privacy = 'public',
    thumbs: unknown = { default: { url: 'd' } }
  ) => ({
    snippet: { title, resourceId: { videoId: id }, thumbnails: thumbs },
    status: { privacyStatus: privacy }
  });

  it('follows pages, filters unavailable items, picks best thumbnail', async () => {
    const { api, calls } = setup([
      {
        body: {
          items: [
            item('v1', 'One', 'public', {
              default: { url: 'd1' },
              medium: { url: 'm1' },
              high: { url: 'h1' }
            }),
            item('v2', 'Two', 'unlisted', {
              default: { url: 'd2' },
              medium: { url: 'm2' }
            }),
            item('v3', 'Hidden', 'private'),
            item('v4', 'Unspec', 'privacyStatusUnspecified'),
            item('v5', 'Deleted video', 'public')
          ],
          nextPageToken: 'N2'
        }
      },
      { body: { items: [item('v6', 'Six')] } }
    ]);
    expect(await api.playlistVideos('PL1')).toEqual([
      { id: 'v1', title: 'One', thumbnailUrl: 'h1' },
      { id: 'v2', title: 'Two', thumbnailUrl: 'm2' },
      { id: 'v6', title: 'Six', thumbnailUrl: 'd' }
    ]);
    expect(calls[0]!.url).toBe(
      BASE + 'playlistItems?part=snippet,status&maxResults=50&playlistId=PL1'
    );
    expect(calls[1]!.url).toBe(
      BASE +
        'playlistItems?part=snippet,status&maxResults=50&playlistId=PL1&pageToken=N2'
    );
  });
});

describe('playlistVideos durations', () => {
  const item = (id: string) => ({
    snippet: {
      title: id,
      resourceId: { videoId: id },
      thumbnails: { default: { url: 'd' } }
    },
    status: { privacyStatus: 'public' }
  });
  const details = (id: string, duration: string) => ({
    id,
    contentDetails: { duration }
  });

  it('adds durations from videos.list, 50 ids per call', async () => {
    const ids = Array.from({ length: 51 }, (_, i) => `v${i}`);
    const { api, calls } = setup([
      { body: { items: ids.slice(0, 50).map(item), nextPageToken: 'N2' } },
      { body: { items: ids.slice(50).map(item) } },
      {
        body: {
          items: [
            details('v0', 'PT5M3S'),
            details('v1', 'PT1H2M'),
            details('v2', 'P0D')
          ]
        }
      },
      { body: { items: [details('v50', 'PT45S')] } }
    ]);
    const videos = await api.playlistVideos('PL1');
    expect(calls[2]!.url).toBe(
      BASE +
        'videos?part=contentDetails&maxResults=50&id=' +
        ids.slice(0, 50).join(',')
    );
    expect(calls[3]!.url).toBe(
      BASE + 'videos?part=contentDetails&maxResults=50&id=v50'
    );
    expect(videos[0]!.durationSec).toBe(303);
    expect(videos[1]!.durationSec).toBe(3720);
    expect('durationSec' in videos[2]!).toBe(false);
    expect('durationSec' in videos[3]!).toBe(false);
    expect(videos[50]!.durationSec).toBe(45);
  });

  it('a failed durations call keeps the videos without durations', async () => {
    const { api } = setup([{ body: { items: [item('v1')] } }, { status: 500 }]);
    expect(await api.playlistVideos('PL1')).toEqual([
      { id: 'v1', title: 'v1', thumbnailUrl: 'd' }
    ]);
  });
});

describe('401 handling', () => {
  it('forces a token refresh once and retries', async () => {
    mockToken.mockResolvedValueOnce('old').mockResolvedValueOnce('new');
    const { api, calls } = setup([
      { status: 401 },
      { body: { items: [{ snippet: { title: 'Me' } }] } }
    ]);
    expect(await api.accountName()).toBe('Me');
    expect(mockToken).toHaveBeenCalledTimes(2);
    expect(mockToken.mock.calls[1]![1]).toEqual({ force: true });
    expect(calls[0]!.headers.Authorization).toBe('Bearer old');
    expect(calls[1]!.headers.Authorization).toBe('Bearer new');
  });

  it('throws on a second 401', async () => {
    const { api, calls } = setup([{ status: 401 }, { status: 401 }]);
    await expect(api.accountName()).rejects.toThrow(/401/);
    expect(calls).toHaveLength(2);
  });

  it('throws with status on other errors without retrying', async () => {
    const { api, calls } = setup([{ status: 500 }]);
    await expect(api.myPlaylists()).rejects.toThrow(/500/);
    expect(calls).toHaveLength(1);
  });
});

describe('auth revocation', () => {
  it('propagates AuthRevokedError from getAccessToken without fetching', async () => {
    mockToken.mockRejectedValue(new AuthRevokedError('revoked'));
    const { api, calls } = setup([]);
    await expect(api.myPlaylists()).rejects.toBeInstanceOf(AuthRevokedError);
    expect(calls).toHaveLength(0);
  });
});

describe('accountName', () => {
  it('reads the first channel title', async () => {
    const { api, calls } = setup([
      { body: { items: [{ snippet: { title: 'Family' } }] } }
    ]);
    expect(await api.accountName()).toBe('Family');
    expect(calls[0]!.url).toBe(BASE + 'channels?part=snippet&mine=true');
  });
});
