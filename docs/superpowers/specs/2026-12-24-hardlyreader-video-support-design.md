# HardlyReader video support — design

Date: 2026-12-24
Status: awaiting owner approval
Base: `master` @ `4613452` (v0.6.51)

## Intent

Readers whose feeds carry video can watch direct videos in HardlyReader on iPhone and desktop/web, and can open one **Videos** view showing video posts from every visible feed in one place.

The owner chose:

- **Scope (Q15): direct video files only.** Video enclosures, Media RSS video items, and HTML5 `<video>`/`<source>` in feed content. YouTube/Vimeo/iframe embeds are not played or counted, and linked pages are not fetched to discover video.
- **Placement (Q16): a Videos row beside Buzz.** Regular feed lists and their filters stay unchanged; there is no per-list video filter.

## Goals

- Detect direct video posts consistently in FreshRSS-backed libraries and local libraries.
- Play them inline with native controls on iPhone and desktop/web: no autoplay, no new permissions.
- Add a Videos sidebar row that opens one list of recent video posts across all visible feeds, following the Buzz pattern.
- Keep the existing reader, filters, views, Buzz, and CSP intact.

## Non-goals

- Embedded players (YouTube, Vimeo, Instagram, X), iframe frames, page scraping, DRM/HLS protocol work.
- Video downloads, offline video storage, autoplay, custom player controls, or background playback.
- Changing regular feed lists, adding a per-list media filter, or changing sync documents.

## Approaches considered

- **Direct video only (chosen).** Smallest change, works with the existing `media-src http: https:` policy and sanitized article HTML. Embed posts remain ordinary links/posts.
- **Direct plus allowlisted embeds (rejected).** Would require relaxing `frame-src 'none'`, a click-to-load iframe card, and provider-specific handling. Deferred unless the owner later asks.
- **Page sniffing (rejected).** Fetches every article page to find undeclared video; slow and unreliable.

For placement: **Videos row beside Buzz (chosen)** matches all-feeds-in-one-place and keeps feed rows untouched. A per-list video filter was offered and declined.

## Constraints

- Article HTML remains sanitized by DOMPurify; scripts, iframes, forms, inline styles stay removed. CSP `frame-src 'none'` stays as is.
- Local sync moves state/preferences, never articles or media metadata. New entry fields are local-library metadata only.
- Do not touch the dirty `~/apps/hardlyread` working copy; work stays on a clean branch off `master` at v0.6.51.
- No device-verification obligations; unit checks only. iPhone behaviour is implemented from the native video attributes and verified by the owner when he chooses.

## Design

### 1. Direct-video detection (`src/lib/video.ts`)

A pure module returning the first playable direct clip for a `StreamItem`:

- Checks explicit video declarations first: `enclosure` / `media.content` with `type` starting `video/` or a direct video file extension, plus RSS/Atom `video` parsing fields.
- Then checks `<video src>` or `<source src>` inside feed content/summary.
- Result: `{ url, type?, poster? }`, with http(s) URLs only; relative URLs resolve against the item link. Poster comes from the feed thumbnail/image enclosure or a `poster` attribute.
- Ignores iframes, YouTube/Vimeo links, and image enclosures. Embed-only posts do not appear in Videos.

### 2. Local library keeps video metadata

- `src/lib/rss.ts` parses direct video enclosure / Atom enclosure / Media RSS video content and a poster image alongside the existing lead image.
- `src/api/local/schema.ts` adds nullable `video_href`, `video_type`, `video_poster` columns to `entries` (SQLite `ensureColumns` heals old files; IndexedDB rows simply gain optional fields). No sync format change.
- `refresh.ts` writes them; `store.ts` stores them; `local-backend.ts` returns them as `media.content` video plus `media.thumbnail` poster, preserving the image enclosure.
- Historical local rows with no video metadata are only detected when their stored HTML carries `<video>`; FreshRSS-backed items already carry enclosure/media fields. No forced re-fetch.

### 3. Playback in ReaderPane

- `ReaderPane` shows a lead native player for a detected clip when the body does not already contain that same video URL: `<video controls playsinline preload="metadata" poster?><source ...></video>`. No autoplay.
- `sanitize.ts` gains `prepareVideos(root)` called wherever sanitized content is attached: set `controls`, `playsinline`, `preload="metadata"`, remove `autoplay`/`loop`, keep poster; never create iframes.
- Style `.lead-video` and `.content :global(video)` to fit the article column/page on desktop and phone without sideways overflow.
- If playback fails, native controls remain; the existing external link still opens the original post.

### 4. Videos view

- `src/state/videos.svelte.ts` mirrors Buzz's simple one-shot window: `active`, `items`, `loading`, `error`; loads `reader.recentItems(READING_LIST, 500)` and keeps items from visible feeds where `videoOf(item) !== null`. It does not change `reader.activeStream`, is not persisted/synced, uses generation/abort guards, and closes on feed/stream picks. Videos and Buzz are mutually exclusive.
- Sidebar: a `Videos` row right after the Buzz section and before Reading list, same strong row/icon style, active state and count when active/open. Pressing toggles videos; on a phone showing the list uses the existing `mobileNav.show(2)` pattern. Tapping Buzz closes Videos and vice versa.
- `src/components/VideosList.svelte` renders the list in pane 2 (desktop and `MobilePaneStack`): header `Videos`, count, loading/error/empty note, rows with poster thumbnail or play glyph, title, feed name, age. Tapping selects the item through `reader.select` and opens the existing ReaderPane; on a phone advances to the article pane.
- Videos list covers the same recent window as Buzz (up to 500 reading-list items), not all history.
- `Main.svelte` and `MobilePaneStack.svelte` choose `VideosList` before `BuzzList`/`ArticleList` while active; sidebar feed taps and search hits close Videos just as they close Buzz.

## Tests

- Detection module: enclosure, Media RSS, `<video>/<source>`, poster, relative URLs, rejects images/embeds/invalid schemes.
- RSS parser + local refresh/store/backend roundtrip for video fields, plus column-healing check; no sync-document changes.
- Videos state/selection: video-only filtering, visible feeds, count, stale/abort guard; source checks for sidebar row, mutual exclusion, Main/MobilePaneStack branches, phone navigation.
- ReaderPane/sanitize: playable attributes (`controls`, `playsinline`, `preload="metadata"`, no autoplay), duplicate suppression, CSP still `frame-src 'none'`/`media-src` unchanged.
- Run focused unit suites once and `svelte-check` (0 errors).
