import { AuthRevokedError } from './auth';
import { homeRows, type CatalogService } from './catalog';
import { rewriteKidsHome } from './home-rows';
import type { StatusStore } from './status';
import type { Store } from './types';

export interface KidsDeps {
  store: Store;
  catalog: CatalogService;
  status: StatusStore;
  enabled: () => boolean;
  isChild: () => boolean | undefined;
  /** Whose `parse` gets wrapped; the global JSON unless a test passes a stub. */
  target?: { parse: typeof JSON.parse };
}

/**
 * Wraps the current JSON.parse (keeping upstream's wrappers in the chain) so the kids Home is
 * rewritten from the cached catalog, read synchronously; then refreshes the catalog in the
 * background. Our part of the hook never throws.
 */
export function startKidsPlaylists(deps: KidsDeps): void {
  const { catalog, status } = deps;
  const target = deps.target ?? JSON;
  const original = target.parse;
  // Reading the catalog or the identity parses JSON too; those parses skip the rewrite.
  let busy = false;

  target.parse = function (this: unknown, text: string, reviver?: any) {
    const parsed: unknown = original.call(this, text, reviver);
    if (busy) return parsed;
    busy = true;
    try {
      if (deps.enabled()) {
        const r = rewriteKidsHome(
          parsed,
          () => homeRows(catalog.current()),
          deps.isChild
        );
        if (r.kind === 'unchanged') status.set({ homeProblem: r.reason });
        else if (r.kind === 'rewritten') status.set({ homeProblem: undefined });
      }
    } catch (e) {
      console.warn('[kids-playlists] JSON.parse hook failed:', e);
    } finally {
      busy = false;
    }
    return parsed;
  } as typeof JSON.parse;

  const failed = (e: unknown) =>
    status.set({
      lastError: e instanceof Error ? e.message : String(e),
      revoked: e instanceof AuthRevokedError
    });
  catalog.onChange(() => status.set({ lastError: undefined, revoked: false }));
  catalog.refresh().catch(failed);
  catalog.startAutoRefresh(failed);
}
