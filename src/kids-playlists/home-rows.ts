/* Rewrites the kids profile's Home response so YouTube's own UI renders our playlist rows first,
 * then its "Shared" and "Approved for you" shelves. Our shelves and tiles are cloned from the first
 * real ones, so whatever fields YouTube needs come along; only ids, titles and thumbnails change.
 * Proven on the TV by the native-shelves spike (Popcorn Kids, 2026-11-03). */
import type { Playlist, Video } from './types';

type Obj = Record<string, any>;

export type RewriteResult =
  | { kind: 'not-kids-home' }
  | { kind: 'rewritten'; ours: number; kept: number }
  | { kind: 'unchanged'; reason: string };

const KIDS_HOME_TITLE = /^(for you|shared|approved for you|watch it again)$/i;
const KEPT_TITLE = /^(shared|approved for you)$/i;
const MAX_DEPTH = 20;

/** Captured at load, before our JSON.parse hook is installed, so cloning cannot re-enter it. */
const parse = JSON.parse;
const stringify = JSON.stringify;

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null;

function textOf(node: unknown, depth = 0): string | undefined {
  if (!isObj(node) || depth > 5) return undefined;
  if (typeof node.simpleText === 'string') return node.simpleText;
  if (Array.isArray(node.runs))
    return node.runs.map((r: Obj) => r?.text ?? '').join('');
  for (const k of [
    'title',
    'header',
    'headerRenderer',
    'shelfHeaderRenderer',
    'text'
  ]) {
    const t = textOf(node[k], depth + 1);
    if (t) return t;
  }
  return undefined;
}

const shelfTitle = (shelf: Obj): string | undefined =>
  textOf(shelf.headerRenderer ?? shelf.header ?? shelf)?.trim();

/** True when the response carries at least one of the four known kids Home shelves. */
function hasKidsShelf(node: unknown, depth: number): boolean {
  if (!isObj(node) || depth > MAX_DEPTH) return false;
  if (Array.isArray(node)) return node.some((n) => hasKidsShelf(n, depth + 1));
  for (const [k, v] of Object.entries(node)) {
    if (k === 'shelfRenderer' && isObj(v)) {
      const title = shelfTitle(v);
      if (title && KIDS_HOME_TITLE.test(title)) return true;
    } else if (hasKidsShelf(v, depth + 1)) return true;
  }
  return false;
}

/** The section list holding the Home shelves: the first one found with a shelf in it. */
function findSectionList(node: unknown, depth = 0): Obj | undefined {
  if (!isObj(node) || depth > MAX_DEPTH) return undefined;
  const sl = node.sectionListRenderer;
  if (
    isObj(sl) &&
    Array.isArray(sl.contents) &&
    sl.contents.some((c: unknown) => isObj(c) && isObj(c.shelfRenderer))
  )
    return sl;
  for (const v of Object.values(node)) {
    const found = findSectionList(v, depth + 1);
    if (found) return found;
  }
  return undefined;
}

function setText(node: Obj, text: string): void {
  delete node.runs;
  node.simpleText = text;
}

function setShelfTitle(shelf: Obj, title: string): void {
  const header =
    shelf.headerRenderer?.shelfHeaderRenderer ??
    shelf.header?.shelfHeaderRenderer;
  if (isObj(header?.title)) setText(header.title, title);
  else if (isObj(header)) header.title = { simpleText: title };
}

const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`;

/** 303 → '5:03' and '5 minutes, 3 seconds', as YouTube writes them. */
function durationText(total: number): { short: string; label: string } {
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => (n < 10 ? `0${n}` : String(n));
  const short = h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
  const parts = [
    ...(h > 0 ? [plural(h, 'hour')] : []),
    ...(m > 0 ? [plural(m, 'minute')] : []),
    ...(s > 0 ? [plural(s, 'second')] : [])
  ];
  return { short, label: parts.join(', ') };
}

/** The template's duration belongs to another video: show ours, or none when unknown. */
function setDuration(tile: Obj, durationSec: number | undefined): void {
  const header = tile.header?.tileHeaderRenderer;
  if (!isObj(header) || !Array.isArray(header.thumbnailOverlays)) return;
  if (durationSec === undefined) {
    header.thumbnailOverlays = header.thumbnailOverlays.filter(
      (o: unknown) => !(isObj(o) && o.thumbnailOverlayTimeStatusRenderer)
    );
    return;
  }
  const { short, label } = durationText(durationSec);
  for (const o of header.thumbnailOverlays) {
    const status = isObj(o) ? o.thumbnailOverlayTimeStatusRenderer : undefined;
    if (!isObj(status)) continue;
    status.text = {
      accessibility: { accessibilityData: { label } },
      simpleText: short
    };
  }
}

/** Clone the template tile for another video: every occurrence of the template id (contentId,
 * watchEndpoint, thumbnail URLs, logging params) becomes the new id; title and duration are ours. */
function tileFor(template: Obj, templateId: string, v: Video): Obj {
  const tile = parse(stringify(template).split(templateId).join(v.id)) as Obj;
  const t = tile.tileRenderer;
  const title = t?.metadata?.tileMetadataRenderer?.title;
  if (isObj(title)) setText(title, v.title);
  const menuTitle = t?.onLongPressCommand?.showMenuCommand?.title;
  if (isObj(menuTitle)) setText(menuTitle, v.title);
  if (isObj(t)) setDuration(t, v.durationSec);
  return tile;
}

function listOf(section: Obj): Obj | undefined {
  const list = section.shelfRenderer?.content?.horizontalListRenderer;
  return isObj(list) ? list : undefined;
}

/** The first plain video tile: a playlist or channel tile would turn every clone into a copy of it. */
function findTemplate(shelves: Obj[]): { tile: Obj; id: string } | undefined {
  for (const s of shelves) {
    const items = listOf(s)?.items;
    if (!Array.isArray(items)) continue;
    for (const item of items) {
      const t = isObj(item) ? item.tileRenderer : undefined;
      if (!isObj(t)) continue;
      if (typeof t.contentType === 'string' && !/VIDEO/i.test(t.contentType))
        continue;
      const id = t.onSelectCommand?.watchEndpoint?.videoId;
      if (typeof id !== 'string' || !id) continue;
      if (t.contentId !== undefined && t.contentId !== id) continue;
      return { tile: item, id };
    }
  }
  return undefined;
}

/**
 * Rewrites `parsed` in place when it is the kids profile's Home. Never throws; an `unchanged`
 * result never leaves a half-edited object. `rows` and `isChild` may be getters, read only for a
 * kids Home candidate.
 */
export function rewriteKidsHome(
  parsed: unknown,
  rows: Playlist[] | (() => Playlist[]),
  isChild: boolean | undefined | (() => boolean | undefined)
): RewriteResult {
  try {
    if (!isObj(parsed) || Array.isArray(parsed) || !hasKidsShelf(parsed, 0))
      return { kind: 'not-kids-home' };
    const child = typeof isChild === 'function' ? isChild() : isChild;
    if (child === false) return { kind: 'not-kids-home' };
    // Without YouTube's identity record an adult Home with a matching title would be rewritten.
    if (child === undefined)
      return { kind: 'unchanged', reason: 'profile unknown' };

    const list = findSectionList(parsed);
    if (!list) return { kind: 'unchanged', reason: 'no section list' };
    const shelves = (list.contents as unknown[]).filter(
      (c): c is Obj => isObj(c) && isObj(c.shelfRenderer)
    );
    const kept = shelves.filter((s) =>
      KEPT_TITLE.test(shelfTitle(s.shelfRenderer) ?? '')
    );

    const filled = (typeof rows === 'function' ? rows() : rows).filter(
      (r) => r.videos.length > 0
    );
    let ours: Obj[] = [];
    if (filled.length > 0) {
      const template = findTemplate(shelves);
      const shelfTemplate = shelves.find((s) => listOf(s));
      if (!template || !shelfTemplate)
        return { kind: 'unchanged', reason: 'no template tile' };
      ours = filled.map((r) => {
        const shelf = parse(stringify(shelfTemplate)) as Obj;
        setShelfTitle(shelf.shelfRenderer, r.title);
        const l = listOf(shelf)!;
        l.items = r.videos.map((v) => tileFor(template.tile, template.id, v));
        delete l.continuations;
        return shelf;
      });
    }

    const contents = [...ours, ...kept];
    if (contents.length === 0)
      return { kind: 'unchanged', reason: 'nothing to show' };
    list.contents = contents;
    // More sections would bring back the shelves we dropped.
    delete list.continuations;
    return { kind: 'rewritten', ours: ours.length, kept: kept.length };
  } catch (e) {
    return { kind: 'unchanged', reason: String(e) };
  }
}
