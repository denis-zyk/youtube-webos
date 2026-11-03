import { describe, expect, it } from 'vitest';
import fixture from './fixtures/shelf-home';
import { rewriteKidsHome } from './home-rows';
import type { Playlist, Video } from './types';

type Obj = Record<string, any>;

const TEMPLATE_ID = 'w0zzrLPkapQ';
const home = (): Obj => structuredClone(fixture) as Obj;
const sections = (o: Obj): Obj[] =>
  o.contents.tvBrowseRenderer.content.tvSurfaceContentRenderer.content
    .sectionListRenderer.contents;
const titleOf = (section: Obj): string =>
  section.shelfRenderer.headerRenderer.shelfHeaderRenderer.title.simpleText;
const titles = (o: Obj) => sections(o).map(titleOf);
const tiles = (section: Obj): Obj[] =>
  section.shelfRenderer.content.horizontalListRenderer.items;

const v = (id: string): Video => ({
  id,
  title: `Title ${id}`,
  thumbnailUrl: ''
});
const row = (title: string, ids: string[]): Playlist => ({
  id: `PL-${title}`,
  title,
  videos: ids.map(v)
});
const rowsAB = () => [
  row('A', ['aaaaaaaaaaa', 'bbbbbbbbbbb']),
  row('B', ['ccccccccccc'])
];

describe('rewriteKidsHome', () => {
  it('puts our rows first, then Shared and Approved for you', () => {
    const parsed = home();
    expect(rewriteKidsHome(parsed, rowsAB(), true)).toEqual({
      kind: 'rewritten',
      ours: 2,
      kept: 2
    });
    expect(titles(parsed)).toEqual(['A', 'B', 'Shared', 'Approved for you']);
  });

  it('our tiles are clones with id, watch endpoint, thumbnail and title swapped', () => {
    const parsed = home();
    rewriteKidsHome(parsed, rowsAB(), true);
    const ours = sections(parsed).slice(0, 2);
    const tile = tiles(ours[0]!)[1]!.tileRenderer;
    expect(tile.contentId).toBe('bbbbbbbbbbb');
    expect(tile.onSelectCommand.watchEndpoint.videoId).toBe('bbbbbbbbbbb');
    for (const t of tile.header.tileHeaderRenderer.thumbnail.thumbnails)
      expect(t.url).toContain('/vi/bbbbbbbbbbb/');
    expect(tile.metadata.tileMetadataRenderer.title.simpleText).toBe(
      'Title bbbbbbbbbbb'
    );
    expect(JSON.stringify(ours)).not.toContain(TEMPLATE_ID);
    for (const s of ours)
      expect(
        s.shelfRenderer.content.horizontalListRenderer.continuations
      ).toBeUndefined();
  });

  it('our tiles show their own duration, or none when unknown', () => {
    const parsed = home();
    const template = tiles(sections(parsed)[0]!)[0]!.tileRenderer;
    template.header.tileHeaderRenderer.thumbnailOverlays = [
      {
        thumbnailOverlayTimeStatusRenderer: {
          text: {
            accessibility: {
              accessibilityData: { label: '27 minutes, 29 seconds' }
            },
            simpleText: '27:29'
          },
          style: 'DEFAULT'
        }
      }
    ];
    template.onLongPressCommand = {
      showMenuCommand: {
        contentId: TEMPLATE_ID,
        title: { simpleText: 'Template title' }
      }
    };
    const rows = [
      {
        id: 'PL',
        title: 'A',
        videos: [
          { ...v('aaaaaaaaaaa'), durationSec: 303 },
          { ...v('bbbbbbbbbbb'), durationSec: 3723 },
          v('ccccccccccc')
        ]
      }
    ];
    rewriteKidsHome(parsed, rows, true);
    const ours = tiles(sections(parsed)[0]!).map((t) => t.tileRenderer);
    const time = (t: Obj) =>
      t.header.tileHeaderRenderer.thumbnailOverlays.map(
        (o: Obj) => o.thumbnailOverlayTimeStatusRenderer?.text
      );
    expect(time(ours[0]!)).toEqual([
      {
        accessibility: {
          accessibilityData: { label: '5 minutes, 3 seconds' }
        },
        simpleText: '5:03'
      }
    ]);
    expect(time(ours[1]!)[0].simpleText).toBe('1:02:03');
    expect(time(ours[1]!)[0].accessibility.accessibilityData.label).toBe(
      '1 hour, 2 minutes, 3 seconds'
    );
    expect(time(ours[2]!)).toEqual([]);
    expect(ours[0]!.onLongPressCommand.showMenuCommand.title.simpleText).toBe(
      'Title aaaaaaaaaaa'
    );
  });

  it('kept shelves are untouched', () => {
    const original = sections(home()).find((s) => titleOf(s) === 'Shared');
    const parsed = home();
    rewriteKidsHome(parsed, rowsAB(), true);
    const shared = sections(parsed).find((s) => titleOf(s) === 'Shared');
    expect(shared).toEqual(original);
    expect(
      shared!.shelfRenderer.content.horizontalListRenderer.continuations
    ).toBeDefined();
  });

  it('no rows: only drops For you and Watch it again', () => {
    const parsed = home();
    expect(rewriteKidsHome(parsed, [], true)).toEqual({
      kind: 'rewritten',
      ours: 0,
      kept: 2
    });
    expect(titles(parsed)).toEqual(['Shared', 'Approved for you']);
  });

  it('200-video playlist becomes one row of 200 tiles', () => {
    const ids = Array.from(
      { length: 200 },
      (_, i) => `vid${String(i).padStart(8, '0')}`
    );
    const parsed = home();
    rewriteKidsHome(parsed, [row('Long', ids)], true);
    const first = sections(parsed)[0]!;
    expect(titleOf(first)).toBe('Long');
    expect(tiles(first).map((t) => t.tileRenderer.contentId)).toEqual(ids);
    expect(
      first.shelfRenderer.content.horizontalListRenderer.continuations
    ).toBeUndefined();
  });

  it('adult identity: untouched', () => {
    const parsed = home();
    expect(rewriteKidsHome(parsed, rowsAB(), false)).toEqual({
      kind: 'not-kids-home'
    });
    expect(parsed).toEqual(home());
  });

  it('reads the identity only for a kids home candidate', () => {
    let reads = 0;
    const isChild = () => (reads++, false);
    rewriteKidsHome({ playabilityStatus: { status: 'OK' } }, rowsAB(), isChild);
    expect(reads).toBe(0);
    rewriteKidsHome(home(), rowsAB(), isChild);
    expect(reads).toBe(1);
  });

  it('reads the rows only for a kids home', () => {
    let reads = 0;
    const rows = () => (reads++, rowsAB());
    rewriteKidsHome({ playabilityStatus: { status: 'OK' } }, rows, true);
    expect(reads).toBe(0);
    const parsed = home();
    rewriteKidsHome(parsed, rows, true);
    expect(reads).toBe(1);
    expect(titles(parsed)[0]).toBe('A');
  });

  it('unknown identity: unchanged with reason', () => {
    const parsed = home();
    expect(rewriteKidsHome(parsed, rowsAB(), undefined)).toEqual({
      kind: 'unchanged',
      reason: 'profile unknown'
    });
    expect(parsed).toEqual(home());
  });

  it('the template is the first video tile, not a playlist or channel tile', () => {
    const parsed = home();
    const first = tiles(sections(parsed)[0]!);
    first.unshift(
      {
        tileRenderer: {
          contentId: 'PLshared123',
          contentType: 'TILE_CONTENT_TYPE_PLAYLIST',
          metadata: { tileMetadataRenderer: { title: { simpleText: 'P' } } },
          onSelectCommand: {
            watchEndpoint: { videoId: 'zzzzzzzzzzz', playlistId: 'PLshared123' }
          }
        }
      },
      {
        tileRenderer: {
          contentId: 'UCchannel',
          metadata: { tileMetadataRenderer: { title: { simpleText: 'C' } } },
          onSelectCommand: { browseEndpoint: { browseId: 'UCchannel' } }
        }
      }
    );
    rewriteKidsHome(parsed, rowsAB(), true);
    const tile = tiles(sections(parsed)[0]!)[0]!.tileRenderer;
    expect(tile.contentId).toBe('aaaaaaaaaaa');
    expect(tile.onSelectCommand.watchEndpoint).toEqual({
      videoId: 'aaaaaaaaaaa'
    });
  });

  it('no video tile at all: unchanged', () => {
    const parsed = home();
    for (const s of sections(parsed))
      for (const t of tiles(s))
        t.tileRenderer.contentType = 'TILE_CONTENT_TYPE_PLAYLIST';
    const before = structuredClone(parsed);
    expect(rewriteKidsHome(parsed, rowsAB(), true)).toEqual({
      kind: 'unchanged',
      reason: 'no template tile'
    });
    expect(parsed).toEqual(before);
  });

  it('continuation response passes through', () => {
    const tile = tiles(sections(home())[1]!)[0];
    const parsed = {
      continuationContents: { horizontalListContinuation: { items: [tile] } }
    };
    const before = structuredClone(parsed);
    expect(rewriteKidsHome(parsed, rowsAB(), true)).toEqual({
      kind: 'not-kids-home'
    });
    expect(parsed).toEqual(before);
  });

  it('non-object values pass through', () => {
    for (const value of [null, 3, 'x', [1, 2]])
      expect(rewriteKidsHome(value, rowsAB(), true)).toEqual({
        kind: 'not-kids-home'
      });
  });

  it('no template tile: unchanged with reason', () => {
    const parsed = home();
    for (const s of sections(parsed))
      s.shelfRenderer.content.horizontalListRenderer.items = [];
    const before = structuredClone(parsed);
    expect(rewriteKidsHome(parsed, [row('A', ['aaaaaaaaaaa'])], true)).toEqual({
      kind: 'unchanged',
      reason: 'no template tile'
    });
    expect(parsed).toEqual(before);
  });

  it('nothing to show: unchanged', () => {
    const parsed = home();
    const list =
      parsed.contents.tvBrowseRenderer.content.tvSurfaceContentRenderer.content
        .sectionListRenderer;
    list.contents = list.contents.filter((s: Obj) =>
      /^(for you|watch it again)$/i.test(titleOf(s))
    );
    const before = structuredClone(parsed);
    expect(rewriteKidsHome(parsed, [], true)).toEqual({
      kind: 'unchanged',
      reason: 'nothing to show'
    });
    expect(parsed).toEqual(before);
  });

  it('never throws: an internal error leaves the response unchanged', () => {
    const parsed = home();
    const before = structuredClone(parsed);
    const bad = [
      {
        id: 'x',
        title: 'X',
        get videos(): Video[] {
          throw new Error('boom');
        }
      }
    ];
    expect(rewriteKidsHome(parsed, bad, true)).toEqual({
      kind: 'unchanged',
      reason: 'Error: boom'
    });
    expect(parsed).toEqual(before);
  });
});
