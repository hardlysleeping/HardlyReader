# HardlyReader Video Support Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Play direct video files in HardlyReader and add a Videos row that lists video posts across all visible feeds.

**Architecture:** A pure `videoOf()` detector reads direct video declarations and `<video>/<source>` markup from a `StreamItem`. Local feeds retain video metadata in new additive entry columns, and both reading surfaces normalize and render native `<video controls playsinline>` players. A Buzz-style state and posts-pane component provide the all-feeds Videos view.

**Tech Stack:** Svelte 5 + TypeScript, DOMPurify, SQLite/IndexedDB local store, Node `--experimental-strip-types` unit suites.

**Spec:** `docs/superpowers/specs/2026-12-24-hardlyreader-video-support-design.md`

## Global Constraints

- Direct video only: no iframe/YouTube/Vimeo embeds, no page sniffing, no autoplay, no downloads.
- Work only on clean branch `video-support` off `master` at v0.6.51 (`4613452`); never touch the dirty `~/apps/hardlyread` tree.
- Do not change sync documents, server code, or CSP (`frame-src 'none'` stays; `media-src http: https:` remains).
- Local schema changes are additive nullable columns only; `ensureColumns` heals old files and `SCHEMA_VERSION` stays 1.
- Phone CSS lives under `html[data-device="phone"]`; no width breakpoints.
- Run focused unit suites once after implementation; no device-check obligations.

## Review Focus

- Invalid or relative video URLs (javascript:/data:, base resolution) must never produce a playable source.
- A video declared only in an enclosure must play, while the same video inside body HTML must not be drawn twice.
- Old local libraries missing the new columns must still read and write normal entries.
- Videos list must exclude hidden/locked categories and stale aborted loads.
- Opening Videos must close Buzz and feed/search navigation must close Videos; phone navigation must advance to the article.

---

### Task 1: Direct-video detector

**Files:**
- Create: `src/lib/video.ts`
- Test: `tests/unit/video.mjs`

**Interfaces:**
- Consumes: `StreamItem` fields (`enclosure`, `media`, `content`, `summary`, `alternate`, `canonical`).
- Produces: `VideoSource { url: string; type?: string; poster?: string }`; `VIDEO_MAX_ITEMS = 500`; `videoOf(item): VideoSource | null`; `videoSourcesIn(html, base): VideoSource[]`.

- [x] **Step 1: Write failing detection tests**

Create `tests/unit/video.mjs` with checks that:
- a video enclosure (`type="video/mp4"`) returns `{url, type}` with poster from an image enclosure;
- a Media RSS `media.content` video with `media.thumbnail` returns poster;
- `<video src>` and `<source src>` from content/summary resolve relative URLs against the post link;
- `<video poster>` becomes poster;
- images, iframes, YouTube/Vimeo links, `javascript:`/`data:` URLs, and empty items return `null`;
- `videoSourcesIn` returns body video URLs and ignores embeds.

Run: `node --experimental-strip-types --import ./tests/unit/register-ts.mjs tests/unit/video.mjs`
Expected: FAIL (module missing).

- [x] **Step 2: Implement `src/lib/video.ts`**

Check explicit video declarations first: `enclosure` and `media.content` whose type starts `video/` or whose URL has a direct video extension (`.mp4`, `.m4v`, `.webm`, `.mov`, `.ogv`, `.ogg`, ignoring query/fragment), accepting only absolute or resolvable `http(s)` URLs. Then scan content/summary for `<video>`/`<source>` with `src`; use `poster` when present. Poster falls back to `media.thumbnail`, an image enclosure, or no poster. Reject embeddings, non-http(s) schemes, and images. `videoSourcesIn(html, base)` is the HTML-only scan reused by `videoOf`.

- [x] **Step 3: Run tests and commit**

Run the command in Step 1; Expected: PASS. Commit `src/lib/video.ts` and `tests/unit/video.mjs`.

---

### Task 2: Local library retains video declarations

**Files:**
- Modify: `src/lib/rss.ts` (`ParsedEntry` + video parsing beside `imageOf`)
- Modify: `src/api/local/schema.ts` (`entries` columns + `EntryRow`)
- Modify: `src/api/local/store.ts` (`EntryInput`, `putEntries`)
- Modify: `src/api/local/refresh.ts` (map parsed video into `putEntries`)
- Modify: `src/api/local/local-backend.ts` (`toStreamItem`)
- Tests: `tests/unit/rss.mjs`, `tests/unit/local-refresh.mjs`, `tests/unit/local-migrations.mjs`

**Interfaces:**
- Produces: `ParsedEntry.video: { url: string; type: string; poster: string } | null`; `EntryInput.video?: { href: string; type?: string | null; poster?: string | null } | null`; columns `video_href`, `video_type`, `video_poster`.

- [x] **Step 1: Write failing parser/local checks**

Extend `rss.mjs` to assert a video enclosure/Atom enclosure/Media RSS video is parsed with type and poster. Extend `local-refresh.mjs` to refresh a feed carrying a video enclosure and assert the stored entry reconstructs `media.content` video plus poster while keeping an image enclosure. Extend `local-migrations.mjs` to assert `ensureColumns` adds the three `entries` columns to an old table and heals idempotently.

Run each suite; Expected: FAIL.

- [x] **Step 2: Implement parsing, schema, store, refresh, backend**

Parse direct video declarations in `rss.ts` (RSS/Atom enclosure, Media RSS `media:content`, poster from media thumbnail/image enclosure/`<video poster>`). Add nullable `video_href`/`video_type`/`video_poster` columns and `EntryRow` fields. Store them in `putEntries`; map `parsed.entries[].video` in `refresh.ts`; in `toStreamItem` build `media.content` with video URL/type and `media.thumbnail` with poster when present, leaving `enclosure` image behavior unchanged. Move the `ensureColumns` test's expected added-column list to include the new entry columns where applicable.

- [x] **Step 3: Run the three suites and commit**

Run the three focused suites; Expected: PASS. Commit the changes.

---

### Task 3: Normalize sanitized video elements

**Files:**
- Modify: `src/lib/sanitize.ts`
- Test: `tests/unit/videos-ui.mjs`

**Interfaces:**
- Produces: `prepareVideos(root: ParentNode): void`.

- [x] **Step 1: Write failing `prepareVideos` check**

In `tests/unit/videos-ui.mjs`, feed a fake root whose `querySelectorAll("video")` returns fake video elements, and assert `controls`, `playsinline`, `preload="metadata"` are set and `autoplay`/`loop` are removed.

Run: Expected: FAIL.

- [x] **Step 2: Implement `prepareVideos`**

For every `<video>` in the root, set `controls`, `playsinline`, `preload="metadata"`, remove `autoplay` and `loop`; leave poster/source untouched. Never add iframes or scripts.

- [x] **Step 3: Run test and commit**

Run `videos-ui.mjs`; Expected: PASS. Commit.

---

### Task 4: Inline playback in reading surfaces

**Files:**
- Modify: `src/components/ReaderPane.svelte`
- Modify: `src/components/InlineArticle.svelte`
- Test: `tests/unit/videos-ui.mjs`

**Interfaces:**
- Consumes: `videoOf`, `videoSourcesIn`, `prepareVideos`.
- Produces: native lead `<video>` with `controls`, `playsinline`, `preload="metadata"`, and no autoplay; `prepareVideos(node)` in both `attach()` paths.

- [x] **Step 1: Add failing source/behavior checks**

Assert both components import `videoOf`/`videoSourcesIn`/`prepareVideos`, render `controls` + `playsinline` + `preload="metadata"`, suppress the lead image when a lead video is shown, and call `prepareVideos(node)` after `innerHTML` assignment in attach/update.

- [x] **Step 2: Implement playback**

In `ReaderPane.svelte` and `InlineArticle.svelte`, derive a lead clip with `videoOf(item)`, suppress it when `body` already contains the same URL (`videoSourcesIn(body, link)`), render it after the byline/before the body with its poster, skip the lead image while a lead video is present, and call `prepareVideos(node)` wherever `prepareImages(node)` runs. Add `.lead-video` and `.content :global(video)` sizing styles that fit the article column/page without horizontal overflow, including phone rules under `html[data-device="phone"]`.

- [x] **Step 3: Run `videos-ui.mjs`; Expected: PASS. Commit.**

---

### Task 5: Videos state, sidebar row, list and pane wiring

**Files:**
- Create: `src/state/videos.svelte.ts`
- Create: `src/components/VideosList.svelte`
- Modify: `src/components/Sidebar.svelte`
- Modify: `src/views/Main.svelte`
- Modify: `src/components/MobilePaneStack.svelte`
- Test: `tests/unit/videos-ui.mjs`

**Interfaces:**
- `VideosState` exposes `active`, `items`, `loading`, `error`, `count`, `open()`, `close()`, `refreshIfStale(at?)`.
- `VideosList` renders rows from `videoOf(item)`, selects with `reader.select(item)`, and advances phones with `mobileNav.show(3)`.

- [x] **Step 1: Write failing wiring checks**

Assert `videos.svelte.ts` fetches `reader.recentItems(READING_LIST, VIDEO_MAX_ITEMS)`, filters by visible `reader.categories` feeds and `videoOf(item) !== null`, and has generation/abort guards. Assert Sidebar has a `Videos` row after Buzz and before Reading list, toggling via `videos.open()/close()`, shows the count while active, and closes Videos in the same feed/search navigation paths that close Buzz. Assert Main and MobilePaneStack render `VideosList` when `videos.active`. Also check `VideosList` source for `reader.select(item)`, `mobileNav.show(3)`, loading/error/empty states.

- [x] **Step 2: Implement state, component, and wiring**

Mirror Buzz's window load into `VideosState`, with a play-glyph placeholder/poster thumbnail rows, feed title and age meta. Add the Videos sidebar row directly after the Buzz section, a play icon with active styling, phone `mobileNav.show(2)` on toggle, and mutual exclusion: opening Videos closes Buzz; opening Buzz closes Videos. Wire `VideosList` into Main pane 2 and MobilePaneStack pane 2, and close Videos in sidebar `open`, `openHitFeed`, `openHitPost`, and `toggleFeed`.

- [x] **Step 3: Run focused suites and `svelte-check`; commit**

Run `video.mjs`, `videos-ui.mjs`, `rss.mjs`, `local-refresh.mjs`, `local-migrations.mjs`, `buzz-section.mjs`, `csp.mjs`, then `npm run check` (0 errors). Commit.

---

### Task 6: Final verification and release prep

**Files:** none unless verification finds a defect.

- [x] **Step 1:** Run the focused suites in one batch and `npm run check`; record outputs.
- [x] **Step 2:** Update the design/plan status as implemented and commit any doc change.
- [x] **Step 3:** Prepare version bump and release only after the implementation passes review; use one Codemagic dispatch if releasing.
