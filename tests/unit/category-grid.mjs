/**
 * Headless checks for the pane-1 category grid.
 *
 *   node --experimental-strip-types --import ./tests/unit/register-ts.mjs \
 *     tests/unit/category-grid.mjs
 *
 * The preference is a pure contract; the rest pins the markup and interaction
 * invariants the grid depends on.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import {
  CATEGORY_VIEW_DEFAULT,
  isCategoryView,
} from "../../src/lib/list-view.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

let failures = 0;
let checks = 0;

function check(name, ok, detail = "") {
  checks++;
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
}

function read(rel) {
  return readFileSync(join(root, rel), "utf8");
}

// --- the category-view preference -------------------------------------------

const sidebar = read("src/components/Sidebar.svelte");
const flat = (text) => text.replace(/\s+/g, " ");

function rule(selector) {
  const at = sidebar.indexOf(`\n  ${selector} {`);
  if (at === -1) return "";
  const end = sidebar.indexOf("\n  }", at);
  return sidebar.slice(at, end);
}

check("rows is the default category view", CATEGORY_VIEW_DEFAULT === "rows", CATEGORY_VIEW_DEFAULT);
check("rows and grid are accepted", isCategoryView("rows") && isCategoryView("grid"));
check(
  "anything else is rejected",
  !isCategoryView("Grid") &&
    !isCategoryView("tiles") &&
    !isCategoryView(null) &&
    !isCategoryView(3) &&
    !isCategoryView({ view: "grid" }),
);

// --- the pane-1 toggle -------------------------------------------------------

const findrowStart = sidebar.indexOf('<div class="findrow">');
const findrowEnd = sidebar.indexOf("<!-- The band, and nothing else", findrowStart);
const findrow = findrowStart >= 0 && findrowEnd > findrowStart ? sidebar.slice(findrowStart, findrowEnd) : "";

check(
  "the search row carries one category-view toggle",
  findrow.length > 0 && (findrow.match(/class="category-view"/g) ?? []).length === 1,
);

const toggleStart = findrow.indexOf('class="category-view"');
const toggle = toggleStart >= 0
  ? findrow.slice(findrow.lastIndexOf("<button", toggleStart), findrow.indexOf("</button>", toggleStart) + 9)
  : "";

check(
  "its pressed state follows grid mode",
  flat(toggle).includes('aria-pressed={reading.categoryView === "grid"}'),
);
check(
  "its accessible label names the mode it switches to",
  flat(toggle).includes('aria-label={reading.categoryView === "grid" ? "Show categories as rows" : "Show categories as tiles"}'),
);
check(
  "its title names the mode it switches to",
  flat(toggle).includes('title={reading.categoryView === "grid" ? "Showing tiles — click for category rows" : "Showing rows — click for category tiles"}'),
);
check(
  "pressing it writes the preference",
  flat(toggle).includes('onclick={() => reading.setCategoryView(reading.categoryView === "grid" ? "rows" : "grid")}'),
);
check(
  "the toggle glyph shows the destination view",
  (() => {
    const gridMode = toggle.slice(
      toggle.indexOf('{#if reading.categoryView === "grid"}'),
      toggle.indexOf("{:else}"),
    );
    const rowsMode = toggle.slice(toggle.indexOf("{:else}"), toggle.indexOf("{/if}"));
    return /<path/.test(gridMode) && /<rect/.test(rowsMode);
  })(),
);

// --- the collapsed tile grid -------------------------------------------------

/** The first arm of an `{#if}` block, with nested conditionals kept inside. */
function ifArm(src, start) {
  let depth = 0;
  for (let i = start; i < src.length; i += 1) {
    if (src.startsWith("{#if ", i)) {
      depth += 1;
      i += 4;
    } else if (src.startsWith("{:else", i) && depth === 1) {
      return src.slice(start, i);
    } else if (src.startsWith("{/if}", i)) {
      depth -= 1;
      i += 4;
      if (depth === 0) return src.slice(start, i);
    }
  }
  return "";
}

const gridDiv = sidebar.indexOf('<div class="cat-grid">');
const gridStart = gridDiv >= 0
  ? sidebar.lastIndexOf('{#if reading.categoryView === "grid"}', gridDiv)
  : -1;
const gridBranch = gridStart >= 0 ? ifArm(sidebar, gridStart) : "";

check(
  "the category block branches between rows and grid",
  gridBranch.length > 0 && flat(gridBranch).includes('<div class="cat-grid">'),
);
check(
  "the grid uses the auto-fill column rule",
  /grid-template-columns:\s*repeat\(auto-fill, minmax\(100px, 1fr\)\);/.test(rule(".cat-grid")),
);
check(
  "every tile still comes from reader.categories in order",
  flat(gridBranch).includes("{#each reader.categories as category, index (category.id)}") &&
    !/\.sort\(|\.filter\(/.test(gridBranch),
);
check(
  "feed rows and post lists are drawn only inside an expanded card",
  !/class="row feed/.test(gridBranch.slice(0, gridBranch.indexOf("{#if gridOpen}") === -1 ? 0 : gridBranch.indexOf("{#if gridOpen}"))) &&
    /\{#if gridOpen\}[\s\S]*class="row feed[\s\S]*<ArticleList nested \/>/.test(gridBranch),
);
check(
  "hidden categories keep the hidden treatment on their tile",
  flat(gridBranch).includes("class:is-hidden={hiddenCat}") &&
    /color:\s*var\(--tone-hidden\);/.test(rule(".group-title.is-hidden .label")),
);
check(
  "a category with no feeds still renders a tile",
  !/\{#(?:if|each)[^}]*category\.feeds\.length/.test(gridBranch) &&
    !/\{:(?:else )?if[^}]*category\.feeds\.length/.test(gridBranch) &&
    !/category\.feeds\.length/.test(rule(".cat-grid")),
);
check(
  "long tile labels ellipsise inside their tile",
  /overflow:\s*hidden;/.test(rule(".cat-tile .label")) &&
    /text-overflow:\s*ellipsis;/.test(rule(".cat-tile .label")) &&
    /white-space:\s*nowrap;/.test(rule(".cat-tile .label")),
);
check(
  "tiles keep at least the 34px thumb height",
  /min-height:\s*34px;/.test(rule(".cat-tile .group")),
);
check(
  "the tile heading does not reuse the row double-tap opener",
  toggle.length > 0 &&
    gridBranch.length > 0 &&
    !/clickCategory\s*\(/.test(gridBranch) &&
    !/lastCategoryTap/.test(gridBranch),
);

// --- the expanded card ------------------------------------------------------

function fnBody(name) {
  const start = sidebar.indexOf(`function ${name}(`);
  if (start === -1) return "";
  const end = sidebar.indexOf("\n  }\n", start);
  return end === -1 ? "" : sidebar.slice(start, end + 4);
}

const openCardAt = gridBranch.indexOf("{#if gridOpen}");
const tileHead = openCardAt >= 0 ? gridBranch.slice(0, openCardAt) : "";
const cardBranch = openCardAt >= 0 ? gridBranch.slice(openCardAt) : "";

check(
  "tile headings keep the category menu, keyboard and drag target contract",
  /oncontextmenu=\{\(event\) => onCategoryContextMenu\(event, category\)\}/.test(tileHead) &&
    /onkeydown=\{\(event\) => onCategoryKeydown\(event, category\)\}/.test(tileHead) &&
    /onpointerdown=\{\(event\) => onCategoryPointerDown\(event, category\)\}/.test(tileHead) &&
    /aria-haspopup="menu"/.test(tileHead) &&
    /data-drop-cat=\{category\.label\}/.test(tileHead) &&
    /data-drop-cat-row=\{category\.id\}/.test(tileHead) &&
    /data-drop-cat-next=\{reader\.categories\[index \+ 1\]\?\.id \?\? null\}/.test(tileHead) &&
    /data-drop-head=\{category\.label\}/.test(tileHead) &&
    /data-drop-head-prev=\{reader\.categories\[index - 1\]\?\.label \?\? ""\}/.test(tileHead) &&
    /data-drop-head-first=\{gridOpen \? \(category\.feeds\[0\]\?\.id \?\? ""\) : ""\}/.test(tileHead) &&
    /class:drop-end=\{drop !== null &&\s*drop\.target === category\.label &&\s*drop\.before === null &&\s*\(!gridOpen \|\| category\.feeds\.length === 0\)\}/.test(
      tileHead,
    ) &&
    /data-cat-section=\{category\.id\}/.test(tileHead) &&
    /data-cat-next=\{reader\.categories\[index \+ 1\]\?\.id \?\? null\}/.test(tileHead) &&
    /data-drag-block/.test(tileHead),
);

check(
  "there is one transient local open-card id, never persisted",
  /let gridOpenCategoryId = \$state<string \| null>\(null\);/.test(sidebar) &&
    !/gridOpenCategoryId/.test(read("src/state/reading.svelte.ts")) &&
    !/gridOpenCategoryId/.test(read("src/state/reader.svelte.ts")),
);
check(
  "the tile heading announces expansion and points at a stable card body",
  flat(gridBranch).includes("aria-expanded={gridOpen}") &&
    flat(gridBranch).includes("aria-controls={gridOpen ? gridCardId(category) : undefined}") &&
    flat(gridBranch).includes("id={gridCardId(category)}") &&
    flat(cardBranch).includes('<div class="cat-card" id={gridCardId(category)}>') &&
    /function gridCardId\(category: CategoryGroup\): string \{\s*return `cat-card-\$\{encodeURIComponent\(category\.id\)\}`;\s*\}/.test(
      flat(fnBody("gridCardId")),
    ) &&
    !flat(gridBranch).includes("aria-controls={`cat-card-") &&
    !/gridOpenCategoryId/.test(rule(".cat-card")),
);
check(
  "pressing the heading toggles the card through its handler",
  flat(gridBranch).includes("onclick={() => toggleGridCard(category)}"),
);
check(
  "a different tile replaces the open card; the open tile closes it",
  /if \(gridOpenCategoryId === category\.id\) \{[\s\S]{0,160}closeGridCard\(category\);\s*return;/.test(
    flat(fnBody("toggleGridCard")),
  ) &&
    /gridOpenCategoryId = category\.id;/.test(fnBody("openGridCard")) &&
    /openGridCard\(category\);/.test(fnBody("toggleGridCard")) &&
    !/gridOpenCategoryId\s*=\s*\[|gridOpenCategoryId.*new Set/.test(sidebar),
);
check(
  "the count button is separately labelled to open posts",
  flat(gridBranch).includes('aria-label={`Open posts in ${category.label}`}') &&
    flat(gridBranch).includes("onclick={() => openGridCategoryPosts(category)}"),
);
check(
  "one pane expands the card if needed, then anchors the category stream",
  (() => {
    const body = flat(fnBody("openGridCategoryPosts"));
    return (
      /if \(!inlinePosts\) \{\s*openCategory\(category\);/.test(body) &&
      /if \(gridOpenCategoryId !== category\.id\) openGridCard\(category\);/.test(body) &&
      /if \(inlinePosts\)|if \(!inlinePosts\)/.test(body) &&
      /void anchorCategory\(category\);/.test(body) &&
      !/mobileNav\.show\(2\)/.test(body)
    );
  })(),
);
check(
  "multi-pane count opens the category stream directly",
  /if \(!inlinePosts\) \{\s*openCategory\(category\);\s*return;/.test(flat(fnBody("openGridCategoryPosts"))),
);
check(
  "open-card feed rows keep toggleFeed in one pane and openFeed in the stack",
  /if \(feedDrag\.justDropped\(\)\) return;\s*if \(inlinePosts\) void toggleFeed\(feed\);\s*else openFeed\(feed\);/.test(
    flat(cardBranch),
  ),
);
check(
  "only the open card renders feed rows and post lists",
  cardBranch.length > 0 &&
    /class="row feed/.test(cardBranch) &&
    /\{#if inlinePosts && expandedFeed === feed\.id\}\s*<ArticleList nested \/>/.test(cardBranch) &&
    /\{#if inlinePosts && expandedFeed === category\.id\}\s*<ArticleList nested \/>/.test(cardBranch),
);
check(
  "a grid interaction never folds the row tree",
  !/toggleCategory|collapsedCategories|toggle\(category\.id\)/.test(gridBranch) &&
    !/toggleCategory|collapsedCategories/.test(fnBody("toggleGridCard")) &&
    !/toggleCategory|collapsedCategories/.test(fnBody("openGridCategoryPosts")),
);
check(
  "leaving grid closes an open card and clears a stream it owns",
  (() => {
    const at = sidebar.indexOf('reading.categoryView !== "grid"');
    const block = at >= 0 ? sidebar.slice(at, sidebar.indexOf("});", at)) : "";
    const flatBlock = flat(block);
    return (
      /gridOpenCategoryId !== null/.test(flatBlock) &&
      /reader\.categories\.find\(\(category\) => category\.id === gridOpenCategoryId\)/.test(flatBlock) &&
      /closeGridCard\(openCategory\)/.test(flatBlock) &&
      /else[\s\S]{0,80}gridOpenCategoryId = null;/.test(flatBlock)
    );
  })(),
);
check(
  "opening a card clears an inline stream owned by another row",
  /function gridCategoryOwnsFeed\([\s\S]{0,220}streamId === category\.id \|\| category\.feeds\.some\(\(feed\) => feed\.id === streamId\)/.test(
    flat(sidebar),
  ) &&
    /if \(!gridCategoryOwnsFeed\(category, stream\)\) \{[\s\S]{0,200}reader\.setExpandedFeed\(null\);[\s\S]{0,120}treeBeforeUnfold = null;/.test(
      flat(fnBody("clearGridUnrelatedStream")),
    ) &&
    /if \(inlinePosts\) clearGridUnrelatedStream\(category\);/.test(flat(fnBody("openGridCard"))),
);
check(
  "closing a card clears only a stream that belongs to it, and leaving reuses it",
  (() => {
    const close = flat(fnBody("closeGridCard"));
    return (
      /gridOpenCategoryId = null;/.test(close) &&
      /const stream = reader\.expandedFeedId;[\s\S]{0,260}gridCategoryOwnsFeed\(category, stream\)[\s\S]{0,220}reader\.setExpandedFeed\(null\);[\s\S]{0,120}treeBeforeUnfold = null;/.test(
        close,
      ) &&
      /if \(stream !== null && gridCategoryOwnsFeed\(category, stream\)\)[\s\S]{0,120}pinnedAt = 0;/.test(close) &&
      /closeGridCard\(category\);/.test(fnBody("toggleGridCard"))
    );
  })(),
);
check(
  "card handlers never move focus",
  !/\.focus\(/.test(fnBody("toggleGridCard")) &&
    !/\.focus\(/.test(fnBody("closeGridCard")) &&
    !/\.focus\(/.test(fnBody("openGridCard")) &&
    !/\.focus\(/.test(fnBody("openGridCategoryPosts")) &&
    !/\.focus\(/.test(cardBranch),
);
check(
  "the expanded card is full width and stays in normal flow",
  /grid-column:\s*1 \/ -1;/.test(rule(".cat-tile.expanded")) &&
    !/position:\s*(absolute|fixed);/.test(rule(".cat-tile.expanded")) &&
    !/position:\s*(absolute|fixed);/.test(rule(".cat-card")),
);
check(
  "the card opens in plain flow, with no custom animation",
  !/animation:|transition:/.test(rule(".cat-tile.expanded")) &&
    !/animation:|transition:/.test(rule(".cat-card")) &&
    !/flip|animate\(/i.test(gridBranch) &&
    !/flip|animate\(/i.test(fnBody("toggleGridCard")),
);
check(
  "expanded feed rows keep feed drag, menu and drop attributes",
  /class="row feed"/.test(cardBranch) &&
    /data-drop-feed=\{feed\.id\}/.test(cardBranch) &&
    /data-drop-cat=\{category\.label\}/.test(cardBranch) &&
    /data-drop-next=\{category\.feeds\[index \+ 1\]\?\.id \?\? null\}/.test(cardBranch) &&
    /data-no-drag-scroll/.test(cardBranch) &&
    /oncontextmenu=\{\(event\) => onFeedContextMenu\(event, feed\)\}/.test(cardBranch) &&
    /onpointerdown=\{\(event\) => onFeedPointerDown\(event, feed\)\}/.test(cardBranch),
);

console.log(`\n${checks} checks, ${failures} failure(s)`);
process.exit(failures === 0 ? 0 : 1);
