/** YouTube's record of the identity it last used on this TV (shared with the YouTube apps). */
export const IDENTITY_KEY = 'yt.leanback.default::last-identity-used';
const CHILD = 'PERSONA_CHILD';

/**
 * Captured at load, before our own JSON.parse hook is installed, so reading the identity from
 * inside that hook cannot re-enter it.
 */
const parse = JSON.parse;

/**
 * Whether YouTube's active identity is a child persona, read-only. undefined when the record is
 * absent or unreadable: callers fail open only for missing data.
 */
export function activeIdentityIsChild(
  storage: Storage = localStorage
): boolean | undefined {
  try {
    const raw = storage.getItem(IDENTITY_KEY);
    if (raw === null) return undefined;
    let data = (parse(raw) as { data?: unknown } | null)?.data;
    if (typeof data === 'string') data = parse(data);
    const type = (data as { identityType?: unknown } | null | undefined)
      ?.identityType;
    return typeof type === 'string' ? type === CHILD : undefined;
  } catch {
    return undefined;
  }
}
