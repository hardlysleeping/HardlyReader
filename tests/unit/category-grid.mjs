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
  "a collapsed grid draws no feed rows or post lists",
  !/class="row feed/.test(gridBranch) && !/<ArticleList/.test(gridBranch),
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
  toggle.length >= 0 && // keep the slice check below on the grid branch
    gridBranch.length > 0 &&
    !/clickCategory\s*\(/.test(gridBranch) &&
    !/lastCategoryTap/.test(gridBranch),
);

console.log(`\n${checks} checks, ${failures} failure(s)`);
process.exit(failures === 0 ? 0 : 1);
