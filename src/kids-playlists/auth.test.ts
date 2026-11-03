import { describe, expect, it, vi } from 'vitest';
import {
  AuthRevokedError,
  getAccessToken,
  needsRefresh,
  pollForTokens,
  requestDeviceCode,
  signOut,
  type AuthDeps,
  type DeviceCode
} from './auth';
import type { Schema, Store } from './types';

function memStore(init: Partial<Schema> = {}): Store {
  const data: Record<string, unknown> = { ...init };
  return {
    get: (k) => data[k] as never,
    set: (k, v) => void (data[k] = v),
    remove: (k) => void delete data[k]
  };
}

type Reply = { status?: number; body: unknown };
function setup(replies: Reply[], store: Store = memStore(), nowMs = 1_000_000) {
  const calls: { url: string; init: RequestInit }[] = [];
  const queue = [...replies];
  const fetchFn = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(url), init: init! });
    const r = queue.shift();
    if (!r) throw new Error('no more replies');
    const status = r.status ?? 200;
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => r.body
    } as Response;
  });
  const sleeps: number[] = [];
  let now = nowMs;
  const deps: AuthDeps = {
    fetch: fetchFn as unknown as typeof fetch,
    now: () => now,
    sleep: async (ms) => {
      sleeps.push(ms);
      now += ms;
    },
    store,
    config: { clientId: 'cid', clientSecret: 'csecret' }
  };
  return { deps, calls, sleeps, store };
}
const form = (c: { init: RequestInit } | undefined) =>
  Object.fromEntries(new URLSearchParams(c!.init.body as string));

const dc: DeviceCode = {
  deviceCode: 'DC',
  userCode: 'UC',
  verificationUrl: 'u',
  intervalSec: 5,
  expiresAt: 1_000_000 + 600_000
};
const tokenOk = { access_token: 'AT', refresh_token: 'RT', expires_in: 3600 };

describe('requestDeviceCode', () => {
  it('POSTs form-encoded client_id and scope and maps the response', async () => {
    const { deps, calls } = setup([
      {
        body: {
          device_code: 'D',
          user_code: 'U',
          verification_url: 'https://google.com/device',
          expires_in: 1800,
          interval: 5
        }
      }
    ]);
    const r = await requestDeviceCode(deps);
    expect(calls[0]!.url).toBe('https://oauth2.googleapis.com/device/code');
    expect(calls[0]!.init.method).toBe('POST');
    expect(
      (calls[0]!.init.headers as Record<string, string>)['Content-Type']
    ).toBe('application/x-www-form-urlencoded');
    expect(form(calls[0])).toEqual({
      client_id: 'cid',
      scope: 'https://www.googleapis.com/auth/youtube.readonly'
    });
    expect(r).toEqual({
      deviceCode: 'D',
      userCode: 'U',
      verificationUrl: 'https://google.com/device',
      intervalSec: 5,
      expiresAt: 1_000_000 + 1_800_000
    });
  });

  it('defaults interval to 5 s and expires_in to 1800 s when missing', async () => {
    const { deps } = setup([
      {
        body: {
          device_code: 'D',
          user_code: 'U',
          verification_url: 'https://google.com/device'
        }
      }
    ]);
    const r = await requestDeviceCode(deps);
    expect(r.intervalSec).toBe(5);
    expect(r.expiresAt).toBe(1_000_000 + 1_800_000);
  });
});

describe('pollForTokens', () => {
  it('sleeps the interval on authorization_pending and retries, then stores tokens', async () => {
    const { deps, calls, sleeps, store } = setup([
      { status: 428, body: { error: 'authorization_pending' } },
      { body: tokenOk }
    ]);
    const t = await pollForTokens(dc, deps);
    expect(sleeps).toEqual([5000, 5000]);
    expect(calls).toHaveLength(2);
    expect(calls[0]!.url).toBe('https://oauth2.googleapis.com/token');
    expect(form(calls[0])).toEqual({
      client_id: 'cid',
      client_secret: 'csecret',
      device_code: 'DC',
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code'
    });
    expect(t).toEqual({
      accessToken: 'AT',
      refreshToken: 'RT',
      expiresAt: 1_000_000 + 10_000 + 3_600_000
    });
    expect(store.get('tokens')).toEqual(t);
  });

  it('adds 5 s to the interval on slow_down', async () => {
    const { deps, sleeps } = setup([
      { status: 400, body: { error: 'slow_down' } },
      { status: 400, body: { error: 'authorization_pending' } },
      { body: tokenOk }
    ]);
    await pollForTokens(dc, deps);
    expect(sleeps).toEqual([5000, 10_000, 10_000]);
  });

  it('rejects on access_denied and stores nothing', async () => {
    const { deps, store } = setup([
      { status: 403, body: { error: 'access_denied' } }
    ]);
    await expect(pollForTokens(dc, deps)).rejects.toThrow('access_denied');
    expect(store.get('tokens')).toBeUndefined();
  });

  it('rejects on expired_token', async () => {
    const { deps } = setup([{ status: 400, body: { error: 'expired_token' } }]);
    await expect(pollForTokens(dc, deps)).rejects.toThrow('expired_token');
  });

  it('rejects once expiresAt has passed without polling', async () => {
    const { deps, calls } = setup([]);
    await expect(
      pollForTokens({ ...dc, expiresAt: 1_000_000 }, deps)
    ).rejects.toThrow(/expired/i);
    expect(calls).toHaveLength(0);
  });

  it('rejects when expiresAt passes while waiting', async () => {
    const { deps } = setup(
      Array.from({ length: 5 }, () => ({
        status: 428,
        body: { error: 'authorization_pending' }
      }))
    );
    await expect(
      pollForTokens({ ...dc, expiresAt: 1_000_000 + 12_000 }, deps)
    ).rejects.toThrow(/expired/i);
  });

  it('rejects when aborted', async () => {
    const { deps, calls } = setup([{ body: tokenOk }]);
    const ac = new AbortController();
    ac.abort();
    await expect(pollForTokens(dc, deps, ac.signal)).rejects.toThrow(/abort/i);
    expect(calls).toHaveLength(0);
  });

  it('accepts a plain { aborted } flag (no AbortSignal.throwIfAborted on webOS 22)', async () => {
    const { deps, calls } = setup([{ body: tokenOk }]);
    await expect(pollForTokens(dc, deps, { aborted: true })).rejects.toThrow(
      /^aborted$/
    );
    expect(calls).toHaveLength(0);
  });

  it('rejects when aborted during the sleep', async () => {
    const { deps, calls } = setup([{ body: tokenOk }]);
    const ac = new AbortController();
    const origSleep = deps.sleep;
    deps.sleep = async (ms) => {
      await origSleep(ms);
      ac.abort();
    };
    await expect(pollForTokens(dc, deps, ac.signal)).rejects.toThrow(/abort/i);
    expect(calls).toHaveLength(0);
  });
});

describe('needsRefresh', () => {
  const t = (expiresAt: number) => ({
    accessToken: 'a',
    refreshToken: 'r',
    expiresAt
  });
  it('is true when less than 60 s remain', () => {
    expect(needsRefresh(t(1_059_999), 1_000_000)).toBe(true);
  });
  it('is false at exactly 60 s remaining', () => {
    expect(needsRefresh(t(1_060_000), 1_000_000)).toBe(false);
  });
  it('is true when already expired', () => {
    expect(needsRefresh(t(900_000), 1_000_000)).toBe(true);
  });
});

describe('getAccessToken', () => {
  const fresh = {
    accessToken: 'OLD',
    refreshToken: 'RT0',
    expiresAt: 1_000_000 + 3_600_000
  };
  const stale = {
    accessToken: 'OLD',
    refreshToken: 'RT0',
    expiresAt: 1_000_000 + 30_000
  };

  it('returns the cached token when fresh without fetching', async () => {
    const { deps, calls } = setup([], memStore({ tokens: fresh }));
    expect(await getAccessToken(deps)).toBe('OLD');
    expect(calls).toHaveLength(0);
  });

  it('refreshes when stale and keeps the old refresh token when omitted', async () => {
    const { deps, calls, store } = setup(
      [{ body: { access_token: 'NEW', expires_in: 3600 } }],
      memStore({ tokens: stale })
    );
    expect(await getAccessToken(deps)).toBe('NEW');
    expect(calls[0]!.url).toBe('https://oauth2.googleapis.com/token');
    expect(form(calls[0])).toEqual({
      client_id: 'cid',
      client_secret: 'csecret',
      refresh_token: 'RT0',
      grant_type: 'refresh_token'
    });
    expect(store.get('tokens')).toEqual({
      accessToken: 'NEW',
      refreshToken: 'RT0',
      expiresAt: 1_000_000 + 3_600_000
    });
  });

  it('uses a new refresh token when the response includes one', async () => {
    const { deps, store } = setup(
      [{ body: { access_token: 'NEW', refresh_token: 'RT1', expires_in: 10 } }],
      memStore({ tokens: stale })
    );
    await getAccessToken(deps);
    expect(store.get('tokens')?.refreshToken).toBe('RT1');
  });

  it('refreshes a fresh token when force is set', async () => {
    const { deps, calls } = setup(
      [{ body: { access_token: 'FORCED', expires_in: 3600 } }],
      memStore({ tokens: fresh })
    );
    expect(await getAccessToken(deps, { force: true })).toBe('FORCED');
    expect(calls).toHaveLength(1);
  });

  it('throws AuthRevokedError on invalid_grant', async () => {
    const { deps } = setup(
      [{ status: 400, body: { error: 'invalid_grant' } }],
      memStore({ tokens: stale })
    );
    await expect(getAccessToken(deps)).rejects.toBeInstanceOf(AuthRevokedError);
  });

  it('throws AuthRevokedError when there are no stored tokens', async () => {
    const { deps, calls } = setup([]);
    await expect(getAccessToken(deps)).rejects.toBeInstanceOf(AuthRevokedError);
    expect(calls).toHaveLength(0);
  });

  it('throws a non-revoked error on other failures', async () => {
    const { deps } = setup(
      [{ status: 500, body: { error: 'backend_error' } }],
      memStore({ tokens: stale })
    );
    const err: unknown = await getAccessToken(deps).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(AuthRevokedError);
  });
});

describe('signOut', () => {
  it('clears tokens, catalog and account name', () => {
    const store = memStore({
      tokens: { accessToken: 'a', refreshToken: 'r', expiresAt: 1 },
      catalog: { playlists: [], syncedAt: 1 },
      accountName: 'Mom'
    });
    signOut(store);
    for (const k of ['tokens', 'catalog', 'accountName'] as const)
      expect(store.get(k)).toBeUndefined();
  });
});
