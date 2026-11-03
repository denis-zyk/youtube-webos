# Kids playlists

Shows the grown-up's `Kids:` YouTube playlists as the first rows of the kids
profile's Home, followed by YouTube Kids' own "Shared" and "Approved for you"
shelves. Everything else stays plain YouTube AdFree.

All code lives in this folder. Upstream touch points: one import in
`src/userScript.ts`, the `enableKidsPlaylists` option in `src/config.js`, and
one section call in `src/ui.js`.

Tests: `pnpm test` (vitest, scoped to this folder).
