import type { Store, Tokens } from './types';

export type DeviceCode = {
  deviceCode: string;
  userCode: string;
  verificationUrl: string;
  intervalSec: number;
  expiresAt: number;
};
export class AuthRevokedError extends Error {}
/** An AbortSignal or a plain flag: AbortSignal.throwIfAborted needs Chrome 100, AbortController 66. */
export type AbortFlag = { readonly aborted: boolean };
export interface AuthDeps {
  fetch: typeof fetch;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  store: Store;
  config: { clientId: string; clientSecret: string };
}

const DEVICE_CODE_URL = 'https://oauth2.googleapis.com/device/code';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SCOPE = 'https://www.googleapis.com/auth/youtube.readonly';
const DEVICE_GRANT = 'urn:ietf:params:oauth:grant-type:device_code';
const REFRESH_MARGIN_MS = 60_000;
const SLOW_DOWN_MS = 5_000;
const DEFAULT_INTERVAL_S = 5;
const DEFAULT_EXPIRES_S = 1800;

type Reply = { ok: boolean; status: number; json: Record<string, any> };

async function postForm(
  deps: AuthDeps,
  url: string,
  params: Record<string, string>
): Promise<Reply> {
  const res = await deps.fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params).toString()
  });
  let json: Record<string, any> = {};
  try {
    json = (await res.json()) ?? {};
  } catch {
    // non-JSON error body; fall through with empty object
  }
  return { ok: res.ok, status: res.status, json };
}

export async function requestDeviceCode(deps: AuthDeps): Promise<DeviceCode> {
  const r = await postForm(deps, DEVICE_CODE_URL, {
    client_id: deps.config.clientId,
    scope: SCOPE
  });
  if (!r.ok)
    throw new Error(`device code request failed: ${r.json.error ?? r.status}`);
  return {
    deviceCode: r.json.device_code,
    userCode: r.json.user_code,
    verificationUrl: r.json.verification_url,
    intervalSec: r.json.interval ?? DEFAULT_INTERVAL_S,
    expiresAt: deps.now() + (r.json.expires_in ?? DEFAULT_EXPIRES_S) * 1000
  };
}

function toTokens(
  json: Record<string, any>,
  fallbackRefresh: string | undefined,
  now: number
): Tokens {
  return {
    accessToken: json.access_token,
    refreshToken: json.refresh_token ?? fallbackRefresh,
    expiresAt: now + json.expires_in * 1000
  };
}

export async function pollForTokens(
  dc: DeviceCode,
  deps: AuthDeps,
  signal?: AbortFlag
): Promise<Tokens> {
  let intervalMs = dc.intervalSec * 1000;
  for (;;) {
    if (signal?.aborted) throw new Error('aborted');
    if (deps.now() >= dc.expiresAt) throw new Error('device code expired');
    await deps.sleep(intervalMs);
    if (signal?.aborted) throw new Error('aborted');
    const r = await postForm(deps, TOKEN_URL, {
      client_id: deps.config.clientId,
      client_secret: deps.config.clientSecret,
      device_code: dc.deviceCode,
      grant_type: DEVICE_GRANT
    });
    if (r.ok) {
      const tokens = toTokens(r.json, undefined, deps.now());
      deps.store.set('tokens', tokens);
      return tokens;
    }
    const error = r.json.error;
    if (error === 'authorization_pending') continue;
    if (error === 'slow_down') {
      intervalMs += SLOW_DOWN_MS;
      continue;
    }
    throw new Error(error ?? `token request failed: ${r.status}`);
  }
}

export function needsRefresh(t: Tokens, now: number): boolean {
  return t.expiresAt - now < REFRESH_MARGIN_MS;
}

export async function getAccessToken(
  deps: AuthDeps,
  opts: { force?: boolean } = {}
): Promise<string> {
  const tokens = deps.store.get('tokens');
  if (!tokens) throw new AuthRevokedError('not signed in');
  if (!opts.force && !needsRefresh(tokens, deps.now()))
    return tokens.accessToken;
  const r = await postForm(deps, TOKEN_URL, {
    client_id: deps.config.clientId,
    client_secret: deps.config.clientSecret,
    refresh_token: tokens.refreshToken,
    grant_type: 'refresh_token'
  });
  if (!r.ok) {
    if (r.json.error === 'invalid_grant')
      throw new AuthRevokedError('refresh token revoked');
    throw new Error(`token refresh failed: ${r.json.error ?? r.status}`);
  }
  const next = toTokens(r.json, tokens.refreshToken, deps.now());
  deps.store.set('tokens', next);
  return next.accessToken;
}

export function signOut(store: Store): void {
  for (const key of ['tokens', 'catalog', 'accountName'] as const)
    store.remove(key);
}
