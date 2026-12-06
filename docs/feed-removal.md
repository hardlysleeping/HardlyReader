# Removing feeds and categories, and getting them back

**Status: plan. Nothing in this document is built.** It takes the shape that was
chosen (one removal record per feed or category, a thirty-day window, a restore
area in Settings) and works it out against what this codebase actually does.

## What was asked for

- Delete a feed from a long press (phone) or a right click (desktop).
- A place to see what was removed, restore it, or delete it for good.
- The same for a category.
- A way to make a new category.
- "Move to…" from the same menu, including a new category.

## What the code already does

- A feed menu exists and is already reachable by right click, long press,
  Shift+F10 and the context-menu key (`Sidebar.svelte` `onFeedContextMenu`,
  `onCategoryContextMenu`, `armPress`). The model is
  `feedMenu()`/`categoryMenu()` in `src/lib/contextmenu.ts`, with a two-step
  confirmation (`confirm-remove` → `remove-feed`).
- Removal is immediate and destructive. `reader.removeFeed()` calls
  `backend.unsubscribe()` (`reader.svelte.ts:3723`). On FreshRSS that is
  `ac=unsubscribe` (`freshrss.ts:868`); on a device library it deletes the feed
  row, its entries, its extractions and its reading position
  (`api/local/store.ts:774`). The menu already says so: *"This removes the feed
  and its unread items from the server."*
- Categories are not objects this app owns. On FreshRSS a category is a GReader
  **label**, and the only writer is `subscription/edit` — `a=user/-/label/X`
  files a feed into it, `r=user/-/label/X` files it out (`freshrss.ts:843`). A
  label exists because a feed carries it. There is no GReader call that creates
  an empty one. On a device library a folder **is** a row, and
  `deleteFolder()` refuses while it holds a feed (`store.ts:655-716`).
- Decisions about the sidebar already travel as one document:
  `SidebarDoc` in `src/lib/sidebar-doc.ts` (hidden, pins, pinFeeds, indent, both
  orders), persisted per account under `PREFS_BASE`, transported by device sync
  and migration, merged whole-document with a stamp and a tie-break.
- `/v1/preferences` carries a different set of namespaces (`reading`, `theme`,
  `search`, `topics`, `icons`) for server accounts (`src/lib/prefs-sync.ts`).

Two consequences follow, and they decide the whole design:

1. **Restoring a removed feed is a re-subscribe, not an undo.** After
   `unsubscribe` the feed's entries are gone on both backends, so a restored
   feed comes back with no history and everything unread again. That is the
   accepted cost of removing it properly (the owner's call, 2026-12-06: *"why
   wouldn't it, it's removed"*); the Restore copy says so before it does it.
2. **A category cannot be created empty on a FreshRSS account.** So "new
   category" is only honest where a feed is being filed into it at the same
   moment.

## The model

Removing is **unsubscribing at once, keeping a record for thirty days**.

- Pressing remove writes the record and sends `unsubscribe` (or the local
  delete) straight away. The row disappears because the feed is gone, not
  because it is hidden.
- The record outlives the request for one reason only: so **Restore** has
  something to re-subscribe. It is a receipt, not a hiding place.
- **Restore** re-subscribes the same address into the same category and drops
  the record. The feed comes back with its current posts and none of its
  history: everything it carries is unread again. The confirmation and the
  Restore button both say this.
- **Delete for good** drops the record. If the send failed (a phone offline at
  the press), it retries the send first; a `400 no such feed` counts as done.
- A record past thirty days is dropped on the next start or sync. Nothing else
  is sent, because the feed left when it was removed.
- If the app is uninstalled inside the window, the feed is already gone on the
  server; an installation that comes back simply has no record to restore.

Unread counts while hidden: the reading list's badge sums per-feed counts, so a
removed feed's count must be excluded from the list, every category and the
total, or "removed" reads as "still counting".

## Data

One record, in the account's sidebar preferences (`savePrefs` /
`adoptSidebar`) and in `SidebarDoc`, so device sync and migration carry it:

```ts
interface RemovedEntry {
  kind: "feed" | "category";
  /** The stream id for a feed, the label for a category. */
  id: string;
  title: string;
  /** A feed's own address and icon, so the restore list can draw a row. */
  url?: string;
  iconUrl?: string;
  /** The label it was filed under, so a restore puts it back there. */
  folder?: string | null;
  /** For a category: the feeds that were inside it, in order. */
  feeds?: string[];
  /** When the row left the sidebar, ms. Drives the thirty days. */
  removedAt: number;
  /** Set once the server has been told, so a second device never re-sends. */
  sentAt?: number;
}
```

Bounds: at most 64 records (the same order as `MAX_LIST`'s neighbours in
`sidebar-doc.ts`), each field a bounded string, oldest dropped first. A record
that cannot be read is dropped, not guessed at — the existing `parseSidebar`
rules.

Merge: the document already merges whole, newest stamp wins. That trade-off is
accepted elsewhere and stays: a removal made on the phone and a pin made on the
desk can cost each other, and the cost of losing a removal record is a feed that
is merely still subscribed.

## Behaviour

| Action | At the press | Restore | "Delete for good" |
|---|---|---|---|
| Feed | `unsubscribe`, `sentAt` stamped, counts excluded, record kept | re-subscribe the address into its category, record dropped | resend if `sentAt` is unset, record dropped |
| Category | one `r=user/-/label/X` per feed (they become Uncategorized), record kept | re-file each feed back under the label, record dropped | resend if `sentAt` is unset, record dropped |

The send is attempted at the press and, if it failed, retried once at start and
after each sync — not on a timer: the app is not a daemon. A failed send keeps
the record and retries next time, never a silent drop. A `400 no such feed`
counts as done: something else already removed it.

Cross-device: whichever device presses remove sends, and `sentAt` (written before
the request, cleared on failure) is the record that says so, so two devices
racing produce one unsubscribe and one no-op. A restore from another device
re-subscribes; the record carries the address and category, so it does not need
the feed row that the other device deleted.

## Categories

- **Delete category…** removes the label from each of its feeds. The feeds stay
  subscribed and land in Uncategorized. This is the only thing that can be done
  to a category without destroying feeds, and the confirmation says exactly
  that: *"The feeds stay, unfiled."*
- **New category…** lives inside **Move to…**, not as a standalone button: the
  move creates the label as it files the feed, so a category is never a row that
  exists on one device and not on the server. On a device library the same path
  creates the folder row.
- **Move to…** lists the existing categories, Uncategorized, and New category…
  It is `moveFeed`/`arrangeFeed` with a chosen target instead of a drop, so
  membership is still the server's and still rolled back when refused.
- Restoring a removed category re-files its feeds under the label again; it does
  not re-subscribe anything, because deleting a category never unsubscribed.

## UI

- Feed menu: Refresh, Pin, Full text, **Move to…**, **Remove** (existing two-step
  confirmation, reworded: *"Moves this feed to Recently removed. You can put it
  back for thirty days."*).
- Category menu: Hide/Show, Pin, Icon, **Delete category…** (two-step). A
  category's *feeds* are moved one at a time through the feed menu; there is no
  bulk move, and adding one would be a second way to do what the first already
  does safely.
- Settings gains **Recently removed** beside the other sections: one row per
  record, the feed's icon and title, "removed 3 days ago", **Restore** and
  **Delete for good**. Empty state: *"Nothing removed. A feed you remove waits
  here for thirty days."*
- A second restore surface is not built: the sidebar has no room for a trash
  zone on a 390 px screen, and Settings is already where destructive things are
  explained.

## Not doing

- An undo toast. The record is the undo, and two mechanisms for one intention is
  how a feed gets removed twice.
- Re-subscribing as "restore". It cannot bring back what the server deleted.
- Per-post removal, or a trash for individual items. Different feature, and the
  posts follow their feed.

## Gates

- `tests/unit/sidebar-doc.mjs` — a record parses, a corrupt one is dropped, the
  cap holds, `sameSidebar` sees a removal as a change.
- `tests/unit/context-menu.mjs` — both menus carry the new items with and
  without a confirmation step.
- New `tests/unit/removal.mjs` — remove writes a record and sends nothing;
  restore clears it; the sweep sends once, stamps `sentAt`, drops the record,
  and keeps it on failure; `400` is done; counts exclude a hidden feed.
- A measured run: remove a feed in the demo build, reload, confirm it is still
  gone and still subscribed (the demo's backend logs nothing), restore it, and
  delete another for good.

## Open decisions

1. ~~**Where the thirty days is spent.**~~ **Decided (2026-12-06): at once.**
   Removing unsubscribes immediately; the thirty days is only how long the
   receipt lives so Restore can re-subscribe. Restore does not bring history
   back, and says so.
2. **Cross-device for FreshRSS accounts.** `SidebarDoc` carries records between
   local libraries today. Carrying them through `/v1/preferences` as well means
   adding a `removed` namespace; not doing it means a removal on the phone does
   not hide the feed on the desk.
3. **Category delete and its feeds.** The plan unfiles them. The other reading of
   "delete category" is "and its feeds go with it", which is a bulk unsubscribe
   and belongs in its own confirmation, not behind one word.