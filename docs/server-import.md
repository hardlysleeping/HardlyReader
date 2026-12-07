# Copying a server's library onto this device

The one direction this app moves a library *toward* the device: Settings → **Copy from a server**.
It reads a signed-in FreshRSS account through GReader and the Hardly Read adapter, builds the same
document an archive holds, and hands it to `integrateSnapshot` — the merge the folder sync already
uses. Nothing about merging is new here; what is new is where the document came from.

The reader must be reading **On this device** to run it. That is not a preference: the copy writes
into the open library, and opening a second handle on one SQLite file is corruption rather than a
conflict. The server it reads *from* is chosen from the account list, because by definition it is
not the one being read.

## What travels, and what cannot

| | |
|---|---|
| Feeds and folders | the subscription list, keyed by URL; the first category label is the folder |
| Which list | the **adapter's** `/v1/subscriptions`, not GReader's — see below |
| The arrangement | hidden categories, pins, both views, the indent, and the two orders |
| Preferences | the settings document, whole |
| Stars | the starred stream, walked to the end (`MAX_PAGES`) |
| **Article history** | **no** — 217,780 entries stay on the server (the owner's library, 2026-12-04) |
| **Read marks** | **only for articles this device holds**; the rest have nothing to land on and are counted as `marksSkipped` |
| CrossSite people, pol-ler scraper definitions, person-category rules | no local equivalent; a second authority would be worse than none |
| Feed priorities the server enforces | not copied; only the hidden set is |

The arrangement has one exception to the stamp rule below, and it is the reason the rule needed one:
a reader's own sidebar is stamped *now* even when it holds nothing (`sidebarDoc()` always returns a
document), so a copy stamped second one could never win. `sidebarIsEmpty` decides the case — an
arrangement with no hidden set, no pins, no indent and no orders is not an opinion — and the copy
adopts its own only into one of those. An arrangement that says something is left exactly as it is,
and the preview does not pretend otherwise.

A copy stamps its records at **second one** (`MIGRATION_STAMP_AT`) rather than at the current second.
It is a stranger to this library: it knows the server's shape, not when the reader last touched
anything here, so it fills what is missing and never outranks an edit made on this device. That is
also why running the copy twice changes nothing the second time.

## Two things only a live server says

**GReader's list is not the library.** `subscription/list` stops at `priority -10`, and Hidden
Categories puts a feed there while its category is hidden: on the owner's server GReader answers
**226** feeds and the adapter answers **1,274**. A copy built on GReader silently drops everything
the reader had hidden — 1,048 feeds — and then copies the arrangement for categories whose feeds are
not there. So the adapter's `/v1/subscriptions` is the source when it answers, and GReader is only the
fallback for a server without one.

**An id is not always an address.** GReader sends `feed/https://…`; the adapter sends `feed/50` and
puts the URL in `url`. A copy that trusts the id subscribes `"50"` — which the store refuses, aborting
the whole run halfway through. `feedUrlOf` takes the id when it is a web address and falls back to
`url`, and a row with neither is counted in `skipped` rather than thrown at.

## The addresses that do not work

A server can reach feeds no device can. Measured on the owner's library (2026-12-05): **867** feeds
are subscribed at `http://pol-ler:8088/feed/N` — a Docker container name FreshRSS resolves because the
two containers share `pol-ler_pol-ler-network` — and a further **10** at `172.19.0.1`, the bridge
gateway, which resolves nowhere either. A phone cannot resolve them, and neither can a desktop.

So the plan lists every such feed (`hostLooksLocal`: a single-label host, a private address, or
`localhost`) and asks for the address it should use from here (`HostMap`). A rewrite is keyed by
origin, then `host:port`, then host, and it is **reported, never guessed** — an address is typed by
the reader and remembered (`hardlyreader.copy.hostmap`). Change an address after planning and the plan
is cleared, because applying a capture read before the address was typed would subscribe the old one.

## Why the articles are empty afterwards

The copy carries structure and state, not bodies. Until each feed is fetched once, the library is
organised and empty, so the section offers **Fetch the articles now**: `importCrawl` in
`api/local/refresh.ts` — every feed once, through the same bounded pool a wake uses (4 in flight by
default, 8 at the very most). The politeness cap is untouched: at the ordinary six-per-wake cap one
pass over 1,274 feeds is 213 wakes, about nine days, which is why the crawl exists at all.

A phone can carry the copy; it is not built to carry 1,274 scraped feeds day to day. That claim needs
the server milestones (`~/.hermes/plans/2026-11-02_214353-hardlyreader-standalone-platform.md`), not
this feature.

## The promise that is tested, not reviewed

`tests/unit/migrate-readonly.mjs` reads the two source files and refuses any value import outside a
read allowlist, any call to a write function, and any request method other than GET. A copy that
changed the thing it copied is the one bug nobody could undo.

## Proving it

```bash
for t in migrate-contract migrate-structure migrate-arrangement migrate-stars \
         migrate-plan migrate-apply migrate-readonly migrate-crawl; do
  node --experimental-strip-types --import ./tests/unit/register-ts.mjs tests/unit/$t.mjs
done
```
