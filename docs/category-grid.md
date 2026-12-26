# Pane 1 as a grid of categories

**Status: concept, not built.** This document records the design agreed so far
for an optional way to draw the feeds pane's category tree. Nothing here is in
the code.

## What was asked for

- The feeds pane (pane 1) can be switched to show categories as a grid of cards
  instead of the row tree.
- Pressing a category card expands it **in place** into a full-width card that
  lists its feeds in the ordinary way, pushing the cards before and after it up
  or down.
- The mode is optional and has a toggle somewhere in pane 1.
- **One card is open at a time** (decision Q21, option A). Opening another card
  closes the previous one, matching the existing single inline expansion.

## Boundary: what the mode changes

Only the category block in `Sidebar.svelte` changes shape.

- Reading list, Favourites, Buzz, Sources, Videos, account bands, the search
  field, the band, the add/OPML footer and the counts strip stay as they are.
- Search, people and author results stay grouped rows. The grid is the category
  tree, not a skin for every row in pane 1.
- The category list is still `reader.categories`: hidden categories, the pin
  filter, pinned ordering, manual order and account scoping are applied there,
  not in the grid.
- Still one scroll container: `.scroll`. The grid lives inside it; the expanded
  card grows in normal flow and the grid reflows around it. No overlay, no
  nested scroller.

## Toggle

A small button in the pane-1 search row (`.findrow`), beside the search field
and the existing search/people/theme controls. It shows a grid glyph in rows
mode and a rows glyph in grid mode, with `aria-pressed`, a label like "Show
categories as tiles", and a tooltip. On a phone it is a 30 px control in the
same row, following the existing tap-target rules.

Default is **rows**, so nothing changes for anyone until they press it.

The choice is a display preference, not arrangement: proposed home is the
reading store (`hardlyreader.reading.v1`, synced `reading` namespace) as
`categoryView: "rows" | "grid"`, with a strict validator and defaults so a
missing or corrupt value reads as rows. It applies in every layout that draws
pane 1: desktop 1/2/3 panes, split view, landscape phone, and both phone
portrait shapes.

## The collapsed grid

Categories become tiles in a CSS grid with a minimum tile width around 100 px
(`repeat(auto-fill, minmax(100px, 1fr))`), giving two columns at the default
240 px sidebar, one column at the phone's 150 px minimum, and more as a wider
pane allows. Tile width is not separately configurable.

Each tile carries:

- the category glyph (or letter fallback) and label;
- the unread count as the open-posts target, as the row's `.open` button is
  today;
- pinned outline and the existing hidden/lock treatment;
- context menu on right-click, long press or Shift+F10;
- category drag for order, with feed drag able to file a feed onto a tile.

A tile's main button is a single action: press to expand, press again to
collapse. The count opens the category's posts. Double-tapping the tile name to
open posts is **not** carried into the grid: after the first tap the card has
reflowed under the finger, so a second tap at the same place would land on a
feed row or a moved neighbour. The count remains the one-press way to open all
of a category's posts.

## The expanded card

The open tile takes the full width of the grid (`grid-column: 1 / -1`) and shows
its ordinary feed list under its heading: the same feed rows, icons, counts,
pins, menus and drag behaviour the row tree uses when a category is unfolded.

- Expansion state is local and transient: one `gridOpenCategoryId` in
  `Sidebar.svelte`. It is not saved and not the same thing as
  `collapsedCategories`, so switching back to rows restores every row fold
  exactly as it was. Returning to the grid starts with no card open.
- Opening another card closes the previous one. Pressing the open card's
  heading closes it.
- Feed press inside the card behaves as today: opens the feed's posts in the
  next pane, or unfolds that feed's posts inline under its row when the layout
  is one pane (`inlinePosts`).
- The category's count opens all posts: in multi-pane layouts it still calls
  `openCategory`; in one-pane it expands the card if needed and uses
  `anchorCategory` so the nested `ArticleList` is drawn inside the card.
- Opening a card collapses an inline post list that belongs to another
  category/row, so two large unfolded lists never stack. Pressing a feed inside
  the open card may still unfold its own posts while the card stays open.
  Closing the card clears `expandedFeedId` when that stream belongs to the card.

The reflow itself is plain flow: cards above keep their place and cards below
move down. No custom FLIP animation in the first cut; existing motion preference
and reduced-motion rules apply to anything already animated (the card opening
itself snaps).

## Accessibility

- The tile heading is a real button with `aria-expanded` and `aria-controls`
  pointing at its card body.
- The count is a separate button labelled "Open posts in <category>".
- Tabs follow DOM order; feed rows in the open card keep their current keyboard
  behaviour. No roving-tabindex grid widget is introduced.
- Focus stays on the tile heading when it expands or collapses; focus is not
  moved into the shown feed list.

## Phone

The mode works wherever pane 1 is drawn, including the phone's stack overlay
(`inlinePosts={false}`) and the one-pane walk (`inlinePosts={true}`). The grid
uses the single vertical scroll of `.scroll`; touch panning and long-press drag
thresholds are unchanged, and tiles keep at least the existing thumb target
height. Tapping a feed in the stack still opens pane 2 and slides the stack.

## Scale

There is no virtualisation in the sidebar today. Collapsed grid mode draws only
category tiles — no feed rows — and only one expanded card renders feeds, so
its DOM is no larger than the current tree with one category unfolded. The
existing "large library starts folded" rule stays a rows-mode behaviour;
`collapsedCategories` is untouched by the grid.

## Touchpoints (for the later implementation plan)

- `src/components/Sidebar.svelte`: category block markup, the `.findrow`
  toggle, local open-card state, grid CSS, drop-target geometry for tiles.
- `src/state/reading.svelte.ts`: `categoryView` field, snapshot, adopt,
  validator, setter; `docs`/tests for the reading namespace.
- Tests: new grid cases plus existing sidebar invariants
  (`sidebar-layout.mjs`, `category-order.mjs`, `sidebar-collapse.mjs`,
  `phone-feeds-footer.mjs`, `reading-layout.mjs`).

Not changing: `ReaderState`'s category model, OPML import/export, server
categories, the layout store, or the pane geometry module.

## Not in this mode

- Grid-shaped search results, special rows, feed tiles, or a category detail
  page.
- Several open cards (decided against in Q21).
- Per-user tile size or column count, and virtualisation.
