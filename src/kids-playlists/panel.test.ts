import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./auth', async (orig) => {
  const actual = await orig<typeof import('./auth')>();
  return { ...actual, requestDeviceCode: vi.fn(), pollForTokens: vi.fn() };
});

import {
  AuthRevokedError,
  pollForTokens,
  requestDeviceCode,
  type AuthDeps,
  type DeviceCode
} from './auth';
import type { CatalogService } from './catalog';
import { createKidsPanelSection, type PanelDeps } from './panel';
import { createStatus } from './status';
import { createStore } from './storage';
import type { Catalog, Tokens } from './types';
import type { YouTubeApi } from './youtube-api';

const tokens: Tokens = { accessToken: 'a', refreshToken: 'r', expiresAt: 9 };
const catalog1: Catalog = { playlists: [], syncedAt: Date.UTC(2026, 10, 3) };
const dc: DeviceCode = {
  deviceCode: 'D',
  userCode: 'ABC-DEF',
  verificationUrl: 'https://www.google.com/device',
  intervalSec: 5,
  expiresAt: 1
};
const flush = () => new Promise((r) => setTimeout(r, 0));

function setup(
  opts: { signedIn?: boolean; refresh?: () => Promise<Catalog> } = {}
) {
  const store = createStore();
  if (opts.signedIn) {
    store.set('tokens', tokens);
    store.set('accountName', 'Mom');
    store.set('catalog', catalog1);
  }
  const listeners = new Set<(c: Catalog) => void>();
  const refresh =
    opts.refresh ??
    (async () => {
      store.set('catalog', catalog1);
      listeners.forEach((cb) => cb(catalog1));
      return catalog1;
    });
  const catalog: CatalogService = {
    current: () => store.get('catalog'),
    refresh: vi.fn(refresh),
    onChange: (cb) => {
      listeners.add(cb);
      return () => void listeners.delete(cb);
    },
    startAutoRefresh: () => () => {}
  };
  const api: YouTubeApi = {
    myPlaylists: async () => [],
    playlistVideos: async () => [],
    accountName: vi.fn(async () => 'Mom')
  };
  const deps: PanelDeps = {
    store,
    auth: { store } as AuthDeps,
    api,
    catalog,
    status: createStatus()
  };
  const el = createKidsPanelSection(deps);
  document.body.innerHTML = '';
  document.body.appendChild(el);
  return { el, deps, store, catalog, api };
}

const text = (el: HTMLElement) => el.textContent ?? '';
const button = (el: HTMLElement, label: string) =>
  [...el.querySelectorAll('button')].find((b) => b.textContent === label);

beforeEach(() => {
  localStorage.clear();
  vi.mocked(requestDeviceCode).mockReset();
  vi.mocked(pollForTokens).mockReset();
});

/** Removes DOM/abort APIs newer than webOS 22's Chrome 87 for the duration of fn. */
async function withoutModernApis(fn: () => Promise<void>) {
  const saved = {
    replaceChildren: Element.prototype.replaceChildren,
    append: Element.prototype.append,
    AbortController: globalThis.AbortController
  };
  const g = globalThis as Record<string, unknown>;
  const fail = () => {
    throw new TypeError('not supported');
  };
  Element.prototype.replaceChildren = fail;
  Element.prototype.append = fail;
  delete g.AbortController;
  try {
    await fn();
  } finally {
    Element.prototype.replaceChildren = saved.replaceChildren;
    Element.prototype.append = saved.append;
    g.AbortController = saved.AbortController;
  }
}

describe('createKidsPanelSection', () => {
  it('renders and signs in without replaceChildren, append or AbortController', async () => {
    await withoutModernApis(async () => {
      vi.mocked(requestDeviceCode).mockResolvedValue(dc);
      vi.mocked(pollForTokens).mockImplementation(async (_dc, deps) => {
        deps.store.set('tokens', tokens);
        return tokens;
      });
      const { el } = setup();
      expect(text(el)).toContain('Not signed in');
      button(el, 'Sign in')!.click();
      await flush();
      expect(text(el)).toContain('Signed in as Mom');
    });
  });

  it('never throws: a broken dependency gives a placeholder section', () => {
    const { deps: good } = setup();
    const deps: PanelDeps = {
      ...good,
      store: {
        ...good.store,
        get: () => {
          throw new Error('storage gone');
        }
      }
    };
    let el: HTMLElement | undefined;
    expect(() => (el = createKidsPanelSection(deps))).not.toThrow();
    expect(el!.textContent).toContain(
      'Kids playlists unavailable: storage gone'
    );
  });

  it('not signed in shows Not signed in and a Sign in button', () => {
    const { el } = setup();
    expect(el.querySelector('h2')?.textContent).toBe('Kids playlists');
    expect(text(el)).toContain('Not signed in');
    expect(text(el)).toContain('Last synced: never');
    expect(button(el, 'Sign in')).toBeDefined();
    expect(button(el, 'Sign out')).toBeUndefined();
  });

  it('signs in: shows the code, stores tokens and account, refreshes, re-renders', async () => {
    let approve!: () => void;
    vi.mocked(requestDeviceCode).mockResolvedValue(dc);
    vi.mocked(pollForTokens).mockImplementation(
      (_dc, deps) =>
        new Promise((resolve) => {
          approve = () => {
            deps.store.set('tokens', tokens);
            resolve(tokens);
          };
        })
    );
    const { el, store, catalog } = setup();
    button(el, 'Sign in')!.click();
    await flush();
    expect(text(el)).toContain('Scan with your phone to sign in');
    expect(el.querySelector('.ytaf-kids-playlists-qr svg path')).not.toBeNull();
    expect(text(el)).toContain(
      'or open https://www.google.com/device and enter ABC-DEF'
    );
    approve();
    await flush();
    expect(store.get('tokens')).toEqual(tokens);
    expect(store.get('accountName')).toBe('Mom');
    expect(catalog.refresh).toHaveBeenCalledTimes(1);
    expect(text(el)).toContain('Signed in as Mom');
    expect(text(el)).toContain(
      `Last synced: ${new Date(catalog1.syncedAt).toLocaleString()}`
    );
    expect(button(el, 'Sign out')).toBeDefined();
    expect(button(el, 'Sign in')).toBeUndefined();
  });

  it('a failed sign-in says why', async () => {
    vi.mocked(requestDeviceCode).mockResolvedValue(dc);
    vi.mocked(pollForTokens).mockRejectedValue(new Error('access_denied'));
    const { el, store } = setup();
    button(el, 'Sign in')!.click();
    await flush();
    expect(text(el)).toContain('Sign-in failed: access_denied');
    expect(store.get('tokens')).toBeUndefined();
    expect(button(el, 'Sign in')).toBeDefined();
  });

  it('Refresh now failure shows Last error and keeps Last synced', async () => {
    const { el } = setup({
      signedIn: true,
      refresh: async () => {
        throw new Error('offline');
      }
    });
    button(el, 'Refresh now')!.click();
    await flush();
    expect(text(el)).toContain('Last error: offline');
    expect(text(el)).toContain(
      `Last synced: ${new Date(catalog1.syncedAt).toLocaleString()}`
    );
  });

  it('revoked shows Sign in again and offers Sign in', async () => {
    const { el } = setup({
      signedIn: true,
      refresh: async () => {
        throw new AuthRevokedError('refresh token revoked');
      }
    });
    button(el, 'Refresh now')!.click();
    await flush();
    expect(text(el)).toContain('Sign in again');
    expect(text(el)).not.toContain('Last error');
    expect(button(el, 'Sign in')).toBeDefined();
  });

  it('status.homeProblem renders as Home: …', () => {
    const { el, deps } = setup({ signedIn: true });
    deps.status.set({ homeProblem: 'no template tile' });
    expect(text(el)).toContain('Home: no template tile');
  });

  it('Sign out clears pk:tokens', () => {
    const { el } = setup({ signedIn: true });
    expect(text(el)).toContain('Signed in as Mom');
    button(el, 'Sign out')!.click();
    expect(localStorage.getItem('pk:tokens')).toBeNull();
    expect(text(el)).toContain('Not signed in');
  });

  it('shows a given control (the on/off checkbox) under the heading across re-renders', () => {
    const { deps } = setup({ signedIn: true });
    const toggle = document.createElement('label');
    toggle.textContent = 'toggle';
    const el = createKidsPanelSection(deps, toggle);
    deps.status.set({ lastError: 'offline' });
    expect(el.children[0]!.textContent).toBe('Kids playlists');
    expect(el.children[1]).toBe(toggle);
    expect(text(el)).toContain('Last error: offline');
  });

  it('keeps focus on the same button across a re-render', () => {
    const { el, deps } = setup({ signedIn: true });
    button(el, 'Refresh now')!.focus();
    deps.status.set({ lastError: 'offline' });
    expect(document.activeElement).toBe(button(el, 'Refresh now'));
  });
});
