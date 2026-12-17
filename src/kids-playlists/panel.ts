/* "Kids playlists" section of upstream's settings panel (green button): sign-in and status.
 * Upstream's panel turns OK into .click() on the focused element and moves focus with the arrows,
 * so plain buttons need no key handling. */
import {
  AuthRevokedError,
  pollForTokens,
  requestDeviceCode,
  signOut,
  type AuthDeps
} from './auth';
import type { CatalogService } from './catalog';
import { qrSvg, signInLink } from './qr';
import type { StatusStore } from './status';
import type { Store } from './types';
import type { YouTubeApi } from './youtube-api';
import './panel.css';

export interface PanelDeps {
  store: Store;
  auth: AuthDeps;
  api: YouTubeApi;
  catalog: CatalogService;
  status: StatusStore;
}

type SignIn =
  | { phase: 'idle' }
  | { phase: 'code'; verificationUrl: string; userCode: string }
  | { phase: 'done' }
  | { phase: 'failed'; message: string };

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Never throws: a failure here must not take down upstream's panel (it is built at ui.js load).
 * `control` (upstream's on/off checkbox) sits under the heading.
 */
export function createKidsPanelSection(
  deps: PanelDeps,
  control?: HTMLElement
): HTMLElement {
  const section = document.createElement('div');
  section.className = 'ytaf-kids-playlists';
  const heading = document.createElement('h2');
  heading.textContent = 'Kids playlists';
  section.appendChild(heading);
  if (control) section.appendChild(control);
  const body = document.createElement('div');
  section.appendChild(body);
  try {
    buildSection(body, deps);
  } catch (e) {
    console.warn('[kids-playlists] panel failed:', e);
    clear(body);
    body.appendChild(
      document.createTextNode(`Kids playlists unavailable: ${messageOf(e)}`)
    );
  }
  return section;
}

// Plain DOM only: replaceChildren/append need Chrome 86/54; old webOS TVs run older builds.
function clear(el: HTMLElement) {
  while (el.firstChild) el.removeChild(el.firstChild);
}

function buildSection(section: HTMLElement, deps: PanelDeps): void {
  const { store, catalog, status } = deps;
  let signIn: SignIn = { phase: 'idle' };
  // A plain flag: no AbortController before Chrome 66.
  let abort: { aborted: boolean } | undefined;

  const line = (text: string) => {
    const p = document.createElement('div');
    p.textContent = text;
    return p;
  };
  const button = (label: string, onClick: () => void) => {
    const b = document.createElement('button');
    b.textContent = label;
    b.addEventListener('click', onClick);
    return b;
  };

  const refreshed = () => status.set({ lastError: undefined, revoked: false });
  const failed = (e: unknown) =>
    status.set({
      lastError: messageOf(e),
      revoked: e instanceof AuthRevokedError
    });

  async function startSignIn() {
    if (abort) abort.aborted = true;
    const ac = { aborted: false };
    abort = ac;
    try {
      const dc = await requestDeviceCode(deps.auth);
      signIn = {
        phase: 'code',
        verificationUrl: dc.verificationUrl,
        userCode: dc.userCode
      };
      render();
      await pollForTokens(dc, deps.auth, ac);
      signIn = { phase: 'done' };
      refreshed();
      render();
      try {
        store.set('accountName', await deps.api.accountName());
      } catch {
        // the name is cosmetic; the catalog refresh below reports real failures
      }
      render();
      await catalog.refresh().then(refreshed, failed);
    } catch (e) {
      if (ac.aborted) return;
      signIn = { phase: 'failed', message: messageOf(e) };
      render();
    }
  }

  function render() {
    try {
      renderNow();
    } catch (e) {
      console.warn('[kids-playlists] panel render failed:', e);
    }
  }

  function renderNow() {
    const focused = section.contains(document.activeElement)
      ? document.activeElement?.textContent
      : undefined;

    const tokens = store.get('tokens');
    const s = status.get();
    const synced = catalog.current()?.syncedAt;
    const name = store.get('accountName');

    const children: HTMLElement[] = [];
    if (tokens)
      children.push(line(name ? `Signed in as ${name}` : 'Signed in'));
    else children.push(line('Not signed in'));
    children.push(
      line(
        synced === undefined
          ? 'Last synced: never'
          : `Last synced: ${new Date(synced).toLocaleString()}`
      )
    );
    if (tokens && s.revoked) children.push(line('Sign in again'));
    else if (tokens && s.lastError)
      children.push(line(`Last error: ${s.lastError}`));
    if (s.homeProblem) children.push(line(`Home: ${s.homeProblem}`));
    if (signIn.phase === 'code') {
      children.push(line('Scan with your phone to sign in'));
      try {
        const qr = document.createElement('div');
        qr.className = 'ytaf-kids-playlists-qr';
        qr.appendChild(
          qrSvg(signInLink(signIn.verificationUrl, signIn.userCode))
        );
        children.push(qr);
      } catch (e) {
        console.warn('[kids-playlists] QR code failed:', e);
      }
      children.push(
        line(`or open ${signIn.verificationUrl} and enter ${signIn.userCode}`)
      );
    } else if (signIn.phase === 'done') children.push(line('Signed in'));
    else if (signIn.phase === 'failed')
      children.push(line(`Sign-in failed: ${signIn.message}`));

    const buttons: HTMLButtonElement[] = [];
    if (!tokens || s.revoked)
      buttons.push(button('Sign in', () => void startSignIn()));
    buttons.push(
      button('Refresh now', () => {
        catalog.refresh().then(refreshed, failed);
      })
    );
    if (tokens)
      buttons.push(
        button('Sign out', () => {
          if (abort) abort.aborted = true;
          signOut(store);
          signIn = { phase: 'idle' };
          status.set({ lastError: undefined, revoked: undefined });
          render();
        })
      );
    const row = document.createElement('div');
    for (const b of buttons) row.appendChild(b);
    children.push(row);

    clear(section);
    for (const c of children) section.appendChild(c);

    // Re-rendering removed the focused button; keep focus in the panel or its keys stop working.
    if (focused !== undefined) {
      const same = buttons.find((b) => b.textContent === focused);
      (same ?? buttons[0])?.focus();
    }
  }

  status.onChange(render);
  catalog.onChange(render);
  renderNow();
}
