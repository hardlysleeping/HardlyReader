# HardlyReader Pane-1 Category Grid Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add an optional, synced category-tile view to pane 1 that expands one category in place to show its ordinary feed rows, while leaving the existing row tree and its folds intact.

**Architecture:** Keep the preference in `ReadingState` as `categoryView: "rows" | "grid"`, validated by a pure helper in `lib/list-view.ts`; rows remain the default. In `Sidebar.svelte`, branch only the ordinary category tree: grid mode renders category tiles in the existing `.scroll` container and retains the existing feed-row actions/drag targets for one full-width expanded card. Keep `gridOpenCategoryId` transient and local to `Sidebar`, separate from persisted `collapsedCategories` and `reader.expandedFeedId`.

**Tech Stack:** Svelte 5 + TypeScript, CSS, Node `--experimental-strip-types` unit suites, `svelte-check`.

**Spec:** `docs/category-grid.md`

## Global Constraints

- Work only in `/tmp/opencode/hr-grid` on `plan/category-grid`; never touch `/var/home/bazzite/apps/hardlyread`.
- Default to rows; only the category block changes, not search results, special rows, account bands, footer or counts strip.
- Use one `.scroll` container; expanded cards stay in document flow, full width, with no nested scroller or overlay.
- One transient expanded card maximum; switching to rows preserves `collapsedCategories`, and returning to grid opens none.
- Tile minimum width is 100px (`repeat(auto-fill, minmax(100px, 1fr))`); no custom tile size/column preference or virtualisation.
- Preserve category visibility, pin filtering/order, manual order, hidden/lock treatment, context menus, category reorder and feed-to-category filing.
- Keep ordinary feed row behavior in expanded cards; count opens category posts; no double-tap-to-open-posts on tile headings.
- Opening a grid card clears another inline post list; closing it clears `expandedFeedId` only when that stream belongs to the closing card.
- No custom reflow/FLIP animation; follow existing motion and reduced-motion rules.
- Phone tiles retain at least the current 34px category-row height; the search-row toggle is 30px on phones and must obey existing non-overlapping tap-target rules.
- Do not change `ReaderState`'s category model, OPML import/export, server categories, the layout store, or pane geometry.
- Use synthetic/local test data only; run focused tests and one `svelte-check`, with no device sweep or live-feed probe.

## Review Focus

- Corrupt or missing stored/synced `categoryView`: `tests/unit/category-grid.mjs` and `tests/unit/account-key.mjs` prove strict acceptance of only `rows`/`grid` and fallback to `rows`.
- Account switching and preference adoption: extend `tests/unit/account-key.mjs` to prove grid setting follows the existing reading settings scope and snapshot/adopt cycle.
- Narrow phone pane with many controls: extend `tests/unit/tap-targets.mjs` to prove the new toggle fits at 150px minimum and does not overlap adjacent field controls.
- Long category labels, hidden categories and zero-feed categories: `tests/unit/category-grid.mjs` asserts title truncation, hidden treatment and that empty cards remain expandable/count-accessible.
- Stale inline stream when closing/switching cards: `tests/unit/sidebar-layout.mjs` and `tests/unit/sidebar-collapse.mjs` assert one nested list and that only a stream belonging to the closing card is cleared.

---

## File Structure

- `src/lib/list-view.ts`: owns `CategoryView`, `CATEGORY_VIEW_DEFAULT`, and `isCategoryView`, beside existing view validators.
- `src/state/reading.svelte.ts`: persists, snapshots, adopts and sets `categoryView` in the existing reading namespace.
- `src/components/Sidebar.svelte`: toggle, transient open-card state, grid/tree branches, existing card feed rows, drag semantics and responsive styles.
- `tests/unit/category-grid.mjs`: pure preference contract plus source-level category grid markup/interaction invariants.
- `tests/unit/account-key.mjs`: real compiled reading-store account-scope and adoption coverage.
- `tests/unit/sidebar-layout.mjs`, `tests/unit/category-order.mjs`, `tests/unit/sidebar-collapse.mjs`, `tests/unit/tap-targets.mjs`, `tests/unit/phone-feeds-footer.mjs`: update narrowly where old source assertions need to recognize the additional grid branch while continuing to pin row-mode behavior.

## Tasks

### Task 1: Strict category-view preference

**Files:**
- Modify: `src/lib/list-view.ts`
- Modify: `src/state/reading.svelte.ts`
- Test: `tests/unit/category-grid.mjs`
- Test: `tests/unit/account-key.mjs`

**Interfaces:**
- Produces: `export type CategoryView = "rows" | "grid"`, `export const CATEGORY_VIEW_DEFAULT: CategoryView = "rows"`, and `export function isCategoryView(value: unknown): value is CategoryView` from `src/lib/list-view.ts`.
- Produces: `reading.categoryView`, `reading.setCategoryView(view: CategoryView): void`, and inclusion of `categoryView` in `snapshot()` / `applySaved()`.

- [ ] **Step 1: Add failing pure validator tests**

In `tests/unit/category-grid.mjs`, import the three exports and assert `rows` and `grid` are accepted, while `"Grid"`, `"tiles"`, `null`, numbers and objects are rejected; assert the default is `rows`.

- [ ] **Step 2: Run the focused test and confirm failure**

Run: `node --experimental-strip-types --import ./tests/unit/register-ts.mjs tests/unit/category-grid.mjs`
Expected: FAIL because the new exports do not exist.

- [ ] **Step 3: Implement the view type and validator**

Add the strict two-value union, `rows` default and validator in `src/lib/list-view.ts`; do not change `ListView` or the post-column grid constants.

- [ ] **Step 4: Add reading-store persistence tests**

Extend the compiled-store section of `tests/unit/account-key.mjs`: a fresh store reads `rows`; `setCategoryView("grid")` writes the reading blob; another feed account on the same device reads `grid`; `snapshot()` contains `categoryView`; `adopt({ categoryView: "grid" })` applies it; missing/invalid values after `load()` or `adopt({ categoryView: "tiles" })` resolve to `rows`. Keep existing reading-module import replacement for `list-view.ts`.

- [ ] **Step 5: Implement reading-store field, default, validation and setter**

Add the validator import and state field. Set `rows` in `defaults()`, include it in `snapshot()`, apply only when `isCategoryView(saved.categoryView)`, and add `setCategoryView(view)` using the existing early-return + `save()` pattern used by `setListView`.

- [ ] **Step 6: Run preference tests**

Run: `node --experimental-strip-types --import ./tests/unit/register-ts.mjs tests/unit/category-grid.mjs` and `node --experimental-strip-types --import ./tests/unit/register-ts.mjs tests/unit/account-key.mjs`
Expected: both pass; account scoping and existing reading settings remain unchanged.

- [ ] **Step 7: Commit**

```bash
git add src/lib/list-view.ts src/state/reading.svelte.ts tests/unit/category-grid.mjs tests/unit/account-key.mjs
git commit -m "feat: persist pane category view"
```

### Task 2: Pane-1 view toggle and collapsed tile grid

**Files:**
- Modify: `src/components/Sidebar.svelte`
- Modify: `tests/unit/category-grid.mjs`
- Modify: `tests/unit/tap-targets.mjs`
- Modify only if a strict source assertion needs to recognize the new branch: `tests/unit/sidebar-layout.mjs`, `tests/unit/category-order.mjs`, `tests/unit/sidebar-collapse.mjs`, `tests/unit/phone-feeds-footer.mjs`

**Interfaces:**
- Consumes: `reading.categoryView`, `reading.setCategoryView(view)`, `CategoryView` validator from Task 1.
- Produces: a pane-1 toggle with `aria-pressed={reading.categoryView === "grid"}`, label/title that describes the destination mode, and a tile grid whose category order is exactly `reader.categories`.

- [ ] **Step 1: Add failing markup and tap-target assertions**

In `tests/unit/category-grid.mjs`, assert the `.findrow` has one button whose pressed state follows grid mode, whose accessible label/title distinguishes the destination mode, and whose click calls `reading.setCategoryView`. Assert the ordinary category block has a rows/grid branch, the grid uses `repeat(auto-fill, minmax(100px, 1fr))`, and each tile still uses `reader.categories` order. Assert a collapsed grid renders no feed rows, hidden categories keep the hidden treatment, zero-feed categories still render a tile, and long labels use ellipsis/overflow containment. Assert the tile heading does not call `clickCategory`/`lastCategoryTap` (no double tap opens posts). In `tests/unit/tap-targets.mjs`, add the new `.category-view` control to the phone control model at 30×30px, with the existing 6px `.findrow` gap and no overlap with the field/theme/pin controls at the 150px sidebar minimum.

- [ ] **Step 2: Run focused tests to confirm failure**

Run: `node --experimental-strip-types --import ./tests/unit/register-ts.mjs tests/unit/category-grid.mjs` and `node --experimental-strip-types --import ./tests/unit/register-ts.mjs tests/unit/tap-targets.mjs`
Expected: FAIL on missing toggle/grid markup and new control sizing.

- [ ] **Step 3: Add the toggle beside the existing `.findrow` controls**

Use a 30px button on phone and a compact pointer-sized button elsewhere, with inline grid/rows SVGs, destination label/title, `aria-pressed`, and click through `reading.setCategoryView`. Keep it visible in all modes and do not change the search input or existing search/people/theme/pin controls.

- [ ] **Step 4: Render collapsed grid tiles from the same categories**

Add a grid-mode branch around only the existing `{#each reader.categories ...}` category tree. Use `grid-template-columns: repeat(auto-fill, minmax(100px, 1fr))`. Render each tile's category glyph or initials fallback, ellipsised label, unread count as a distinct button, pinned outline, hidden/lock treatment, and at least 34px tile height. Preserve rows mode markup and `collapsedCategories` behavior without sharing a toggle state with the grid.

- [ ] **Step 5: Run focused toggle, phone target and sidebar invariant tests**

Run: `node --experimental-strip-types --import ./tests/unit/register-ts.mjs tests/unit/category-grid.mjs`, `node --experimental-strip-types --import ./tests/unit/register-ts.mjs tests/unit/tap-targets.mjs`, and the existing `sidebar-layout.mjs`, `category-order.mjs`, `sidebar-collapse.mjs`, `phone-feeds-footer.mjs` suites.
Expected: PASS; grid is opt-in, the 150px phone case has non-overlapping controls, and any adjusted source assertion still pins the rows-mode behavior.

- [ ] **Step 6: Commit**

```bash
git add src/components/Sidebar.svelte tests/unit/category-grid.mjs tests/unit/tap-targets.mjs tests/unit/sidebar-layout.mjs tests/unit/category-order.mjs tests/unit/sidebar-collapse.mjs tests/unit/phone-feeds-footer.mjs
git commit -m "feat: add pane category tile grid"
```

### Task 3: In-place expanded card, stream behavior, accessibility and drag parity

**Files:**
- Modify: `src/components/Sidebar.svelte`
- Modify: `tests/unit/category-grid.mjs`
- Modify: `tests/unit/sidebar-layout.mjs`
- Modify: `tests/unit/category-order.mjs`
- Modify: `tests/unit/sidebar-collapse.mjs`

**Interfaces:**
- Consumes: `.category-view` and grid branch from Task 2; existing `CategoryGroup`, `anchorCategory`, `openCategory`, `toggleFeed`, `reader.expandedFeedId`, `feedDrag`, `categoryDrag`, `onCategoryContextMenu`, `onCategoryKeydown` and pointer handlers.
- Produces: local transient `gridOpenCategoryId: string | null`; exactly one full-width expanded card; existing `ArticleList` and feed rows remain the only post/feed behavior.

- [ ] **Step 1: Add failing card interaction and accessibility assertions**

In `tests/unit/category-grid.mjs`, assert the main tile button has `aria-expanded` and stable `aria-controls`; the card body carries the matching id; opening another tile replaces the local id; clicking the open heading closes it; the count button has `aria-label="Open posts in <label>"`; focus is not programmatically moved and the handler calls no `focus()`; the opened card is full width (`grid-column: 1 / -1`) and in normal flow; only the open card renders feed rows. Assert count behavior: one-pane (`inlinePosts`) opens the card if needed then calls `anchorCategory`; multi-pane/stack (`!inlinePosts`) calls `openCategory`; feed rows retain `toggleFeed` in one-pane and `openFeed` in the stack. Assert card opening clears an unrelated inline stream (any expanded stream not owned by the newly opened category), while card close clears `expandedFeedId` only if it belongs to that category (the category id or one of its feed ids); grid interactions never write `collapsedCategories`, switching back to rows clears the transient card, and returning to grid starts with none open. Assert no custom FLIP/card-open animation is introduced.

- [ ] **Step 2: Run the grid test to confirm failure**

Run: `node --experimental-strip-types --import ./tests/unit/register-ts.mjs tests/unit/category-grid.mjs`
Expected: FAIL on missing expanded-card state/behavior.

- [ ] **Step 3: Implement one transient open-card state and interactions**

Add `let gridOpenCategoryId = $state<string | null>(null)`. A tile heading toggles its id (or null); a different id replaces it. Do not write it to `reading`, `collapsedCategories` or `expandedFeedId`. When opening a card while `inlinePosts`, clear any expanded stream not owned by the newly opened category (owned = its category id or a feed id in `category.feeds`), resetting `treeBeforeUnfold` with it. When closing a card, clear `reader.expandedFeedId` and `treeBeforeUnfold` only if the stream belongs to that card. Reset `gridOpenCategoryId = null` whenever `categoryView` is not `grid` (toggle handler or a reactive effect covering sync changes), without modifying `collapsedCategories`.

- [ ] **Step 4: Render expanded card in normal grid flow**

Give the open card `grid-column: 1 / -1`; place its heading/count at the top and its feed rows beneath using the same feed-row markup and handlers as rows mode. Reuse `ArticleList nested` only under the existing single `expandedFeedId` condition, and suppress feed rows for closed tiles. In one-pane mode a feed press calls `toggleFeed`; in the stack/other layouts it calls `openFeed`. The count uses `anchorCategory` for inline mode (opening the card first if needed) and `openCategory` otherwise. Keep focus on the pressed heading; do not call `focus()` from grid card handlers.

- [ ] **Step 5: Preserve category context menu, keyboard menu and drag/drop targets**

On tile headings retain right-click `onCategoryContextMenu`, menu-key `onCategoryKeydown`, long-press `onCategoryPointerDown`, pointer move/up/cancel handlers and `aria-haspopup="menu"`. Keep `data-drop-cat-row`, `data-drop-cat-next`, `data-drop-head`, `data-drop-head-prev`, `data-drop-head-first`, `data-cat-section`, `data-cat-next` on each category target/block for order; keep `data-drop-cat={category.label}` on tile and feed rows so a feed can be filed onto a tile. Keep drop feedback for feed insertion, category-before and category-end. Do not change `src/lib/feed-drag.ts`: its existing attribute contract must resolve tiles and expanded feed rows unchanged.

- [ ] **Step 6: Run category interaction and existing invariant tests**

Run: `node --experimental-strip-types --import ./tests/unit/register-ts.mjs tests/unit/category-grid.mjs`, `node --experimental-strip-types --import ./tests/unit/register-ts.mjs tests/unit/sidebar-layout.mjs`, `node --experimental-strip-types --import ./tests/unit/register-ts.mjs tests/unit/category-order.mjs`, and `node --experimental-strip-types --import ./tests/unit/register-ts.mjs tests/unit/sidebar-collapse.mjs`.
Expected: all pass. Update only assertions that assumed there was exactly one category markup branch; retain explicit checks for unchanged row-mode behavior, selector strings and single nested-post-list ownership.

- [ ] **Step 7: Commit**

```bash
git add src/components/Sidebar.svelte tests/unit/category-grid.mjs tests/unit/sidebar-layout.mjs tests/unit/category-order.mjs tests/unit/sidebar-collapse.mjs
git commit -m "feat: expand category tiles in place"
```

### Task 4: Full focused verification and plan closeout

**Files:**
- Test: `tests/unit/category-grid.mjs`
- Test: `tests/unit/account-key.mjs`
- Test: `tests/unit/sidebar-layout.mjs`
- Test: `tests/unit/category-order.mjs`
- Test: `tests/unit/sidebar-collapse.mjs`
- Test: `tests/unit/tap-targets.mjs`
- Test: `tests/unit/phone-feeds-footer.mjs`

- [ ] **Step 1: Run the focused suite once**

Run:
```bash
node --experimental-strip-types --import ./tests/unit/register-ts.mjs tests/unit/category-grid.mjs
node --experimental-strip-types --import ./tests/unit/register-ts.mjs tests/unit/account-key.mjs
node --experimental-strip-types --import ./tests/unit/register-ts.mjs tests/unit/sidebar-layout.mjs
node --experimental-strip-types --import ./tests/unit/register-ts.mjs tests/unit/category-order.mjs
node --experimental-strip-types --import ./tests/unit/register-ts.mjs tests/unit/sidebar-collapse.mjs
node --experimental-strip-types --import ./tests/unit/register-ts.mjs tests/unit/tap-targets.mjs
node --experimental-strip-types --import ./tests/unit/register-ts.mjs tests/unit/phone-feeds-footer.mjs
```
Expected: each command exits 0; no live server/feed calls.

- [ ] **Step 2: Run Svelte type/component validation once**

Run: `npx svelte-check --tsconfig ./tsconfig.json --threshold error`
Expected: exit 0 with no errors above the repository's threshold.

- [ ] **Step 3: Review the diff against `docs/category-grid.md`**

Check each spec section: toggle/default/sync scope; rows and every pane-1 layout; ordering/filter/pins/hidden; single-card normal-flow expansion; count/feed behavior in both inline and multi-pane layouts; drag/menu; accessible semantics/focus; phone controls; reduced motion; no virtualization or unrelated rows. Resolve any mismatch before marking done.

- [ ] **Step 4: Commit any verification-only test adjustment**

If the review changes files, commit the exact files with `test: verify pane category grid`; otherwise do not create an empty commit.
