# Removing feeds and categories, and getting them back

**Status: built.** Remove from a long press (phone) or a right click (desktop),
find what was removed in Settings, put it back, or finish the job now. This
document says what the code does and why it does it that way; the rules
themselves live in `src/lib/removal.ts`, the store in
`src/state/removal.svelte.ts`, and the wiring in `src/state/reader.svelte.ts`.

## What was asked for

- Delete a feed from a long press (phone) or a right click (desktop).
- A place to see what was removed, restore it, or delete it for good.
- The same for a category — including both readings of it: keep the feeds, or
  take them too.
- A way to make a new category.
- "Move to…" from the same menu, including a new category.

The first three are built. So are the last two: **Move to…** is in the feed
menu, and a new category is named inside that move. A drag files a feed just as
well, and remains the faster way when the target is already on screen.

## The model

Removing is **hiding now, unsubscribing later**.

- Pressing remove writes one record and takes the row out of the sidebar. No
  request is sent.
- The account keeps the subscription during the thirty-day window, so it keeps
  crawling a feed nobody is reading. That is the price of an honest restore, and
  it is the same crawl work the feed already caused.
- **Restore** drops the record. The feed reappears where it was, with its posts
  and its read state intact, because nothing ever left.
- **Delete for good**, or the window expiring, sends the write and only then
  drops the record.
- If the app is uninstalled or the device is lost inside the window, nothing was
  sent: the feed is still subscribed on the next install. The failure direction
  is "the feed survived", never "the feed vanished silently".

The alternative was refused on paper, and the reason is in the code: both
backends throw a feed's entries away with the subscription
(`api/local/store.ts` deletes the feed's `entries` and `extractions`; FreshRSS
drops them server-side). A "restore" that re-subscribes therefore hands back a
feed with its whole history unread. A restore that silently loses history is
worse than no restore.

Unread counts follow the hiding: the reading list's badge is a sum of per-feed
counts (`reader.countFor`), so a removed feed's count is subtracted, and a
removed category's feeds are subtracted from the list's total. Without that,
"removed" reads as "still counting".

## Data

One record per removed feed or category:

```ts
interface RemovedEntry {
  kind: "feed" | "category";
  /** The stream id for a feed, the label for a category. */
  id: string;
  title: string;
  /** A feed's own address and mark, so the restore list can draw a row. */
  url?: string;
  iconUrl?: string;
  /** The label it was filed under, so a restore puts it back there. */
  folder?: string;
  /** A category's feeds, space-separated. */
  feeds?: string;
  /** A category's answer: unfile its feeds, or remove them too. */
  fate?: "unfile" | "remove";
  /** When the row left the sidebar, ms. Drives the thirty days. */
  removedAt: number;
}
```

`feeds` is a **string**, not an array. Ids never contain a space, and a space is
the one separator that keeps the field one level deep. The account's preferences
document bounds nested depth, and a record already sits at the third level — an
array of ids one level down would be dropped by that bound, erasing the whole
record rather than one field.

`sentAt` survives in the type and in the parser for a document written by an
earlier build. Nothing writes it now: a record is delivered and then dropped, so
there is no state between "waiting" and "done".

Bounds: `MAX_REMOVED` (64) records, each field a bounded string, oldest dropped
first, one record per `kind:id` key. A field that cannot be read costs that
field, never the record; a record with no id or no date is dropped, because those
two decide *what* comes back and *whether* it is still waiting.

### Where a record lives

Where the subscription lives:

- **A library on this device** has no account document, so the record is written
  to this device, keyed by the account identity (`lib/account-key`, prefix
  `hardlyreader.removed.v1`). There is no second device to tell.
- **A server account** carries the record in `/v1/preferences` under the
  `removed` namespace (`lib/prefs-sync.ts`), alongside `reading`, `theme`,
  `search`, `topics` and `icons`. A feed removed on the phone is gone from the
  desk's sidebar too. The store still keeps its per-account local copy, so a
  launch paints the right sidebar before the account document has landed.

The namespace is adopted whole. A value with no `records` array leaves this
device alone — an older client that has never heard of the namespace must not
erase a removal by writing nothing. An empty array *is* a value (the other device
restored everything) and is adopted as such.

## The window

| Action | On the press | At thirty days | At "Delete for good" |
|---|---|---|---|
| Feed | row hidden, counts excluded, record written, nothing sent | `unsubscribe`, record dropped | `unsubscribe` now, record dropped |
| Category, "Keep its feeds" | category hidden with its feeds, record written, nothing sent | one `moveFeed` per feed out of the label (they land in Uncategorized), record dropped | the same, now |
| Category, "Remove its feeds too" | the same hiding, `fate: "remove"` | `unsubscribe` per feed, record dropped | the same, now |

The sweep runs at launch (after the sidebar lands) and after each manual sync,
never on a timer: an app that is closed is not a daemon, and a removal that
expires overnight is sent the next time it opens. A failed write keeps the
record for the next attempt — never a silent drop. A refusal that means "no such
feed" is *done*, because the point of the record has been served: something else
already removed it.

Two devices do not race over a stamp. Each delivers the same record from its own
copy; the second attempt gets the "already gone" answer, which counts as done.

## Categories

A category is not an object this app owns. On FreshRSS it is a GReader **label**,
and the only writer is `subscription/edit` — `a=user/-/label/X` files a feed into
it, `r=user/-/label/X` files it out. A label exists because a feed carries it;
there is no GReader call that creates an empty one. On a device library a folder
*is* a row, and `deleteFolder()` refuses while it holds a feed.

So:

- **Delete category…** asks two questions. First what happens to the feeds —
  *Keep its feeds* (they stay subscribed and move to Uncategorized) or *Remove its
  feeds too* (they are unsubscribed). Then, once that is answered, it asks to
  confirm the answer. One word for two very different outcomes would be a trap,
  and a confirmation *before* the choice would confirm a question nobody had
  answered. **Back** returns to the choice, not to a closed menu.
- Nothing is written during the window, so Restore puts the category back with
  every feed still filed in it.
- A empty category cannot be created on a FreshRSS account, so a "New category…"
  item can only be honest as part of a move: the move creates the label as it
  files the feed. That is exactly what the drag does today, and it is why the
  item is not built yet rather than being faked as an empty folder.

## UI

- Feed menu: Refresh, Pin, Full text, **Move to…**, **Remove feed…**. The
  confirmation says: *"Moves this feed to Recently removed, where it waits thirty
  days. Restore puts it back exactly as it was; after that it is unsubscribed."*
- Category menu: Hide/Show, Pin, Icon, **Delete category…**, then the two-stage
  walk above.
- Settings gains **Recently removed** beside the other sections: one row per
  record with the feed's icon or a folder mark, its title, "Removed 3 days ago ·
  27 days left", and for a category its size and what the window will do to its
  feeds. Two controls per row: **Restore** and **Delete for good** (the only
  control in the panel that writes to the server, and its tooltip says so).
  Empty state: *"Nothing removed. A feed or category you remove waits here for
  thirty days, and Restore puts it back exactly as it was."*
- There is no second restore surface. The sidebar has no room for a trash zone on
  a 390 px screen, and Settings is already where destructive things are
  explained.

## Moving a feed

**Move to…** in a feed's menu is the same write a drag makes, without a
destination under the pointer.

- The list is Uncategorized first, then the categories the sidebar is showing,
  in the sidebar's own order. The feed's current category is ticked and disabled:
  moving a feed where it already is would be a write with nothing to show for it.
- Choosing a category sends one `ac=edit`: the new label is added and the old one
  removed. Uncategorized is the absence of a label, never a label called that, so
  it is expressed as a removal only.
- The move is drawn at once and rolled back if the library refuses it.
  Membership belongs to the library — the account's label, or the device
  library's own folder row — unlike the order inside a category, which is this
  device's and is sent afterwards.
- **New category…** is the last item. The name is checked before anything is
  sent: trimmed and space-collapsed, no slash, not "Uncategorized", not a name
  that already exists. A FreshRSS label exists only while a feed carries it, so
  naming the category and filing this feed in it are one request; a device
  library writes the folder row in the same transaction.

## Not doing

- An undo toast. The record is the undo, and two mechanisms for one intention is
  how a feed gets removed twice.
- Re-subscribing as "restore". It cannot bring back what the server deleted.
- Per-post removal, or a trash for individual items. Different feature, and the
  posts follow their feed.
- A `sentAt` handshake between devices. The "already gone" answer is the
  handshake.

## Gates

- `tests/unit/removal.mjs` — the record model: parsing (one bad field costs that
  field), the cap, keying, hiding sets, the window arithmetic, the row's wording;
  and against the source, that removal writes a record and sends nothing, that a
  category's feeds are a space-joined string, that the sweep sends only what is
  due and drops a record only when the write landed, that "already gone" counts
  as done, and that Settings draws and mounts the section.
- `tests/unit/context-menu.mjs` — the category walk (`none → choose →
  unfile/feeds`), the choice naming its feed count, Back returning to the choice,
  the feed confirmation naming the window; and the move: the places in sidebar
  order, the current one ticked and disabled, Uncategorized sent as `null`, the
  name step, and every refusal a name may meet.
- `tests/unit/menu-render.mjs` — the move group and the naming form as drawn,
  including the tick and the disabled current category.
- `tests/unit/favorites.mjs` — the reader end to end with a recorded `fetch`:
  removing a feed writes the record, sends no request, and leaves the
  subscription in place; the open stream falls back to the reading list; a move
  writes one `ac=edit` with the new label added and the old removed; a new
  category is created by that same write; a refused name sends nothing and keeps
  the form open.
- `tests/unit/settings-panel.mjs` — the section is a disclosure with content in
  it, and nothing is drawn twice.