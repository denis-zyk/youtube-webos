import { configRead } from '../config';
import type { AuthDeps } from './auth';
import { createCatalogService } from './catalog';
import { createKidsPanelSection as createSection } from './panel';
import { config } from './config.local';
import { activeIdentityIsChild } from './identity';
import { startKidsPlaylists } from './start';
import { createStatus } from './status';
import { createStore } from './storage';
import { createYouTubeApi } from './youtube-api';

const store = createStore();
const auth: AuthDeps = {
  // Late-bound: upstream's fetch hooks may replace window.fetch.
  fetch: (input, init) => window.fetch(input, init),
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  store,
  config
};
const api = createYouTubeApi(auth);
const catalog = createCatalogService(api, store, () => Date.now());
const status = createStatus();

/** Shared with the settings panel section. */
export const kids = { store, auth, api, catalog, status };
export type Kids = typeof kids;

/** The "Kids playlists" section for upstream's settings panel. */
export const createKidsPanelSection = (control?: HTMLElement): HTMLElement =>
  createSection(kids, control);

startKidsPlaylists({
  store,
  catalog,
  status,
  enabled: () => configRead('enableKidsPlaylists') as boolean,
  isChild: () => activeIdentityIsChild()
});
