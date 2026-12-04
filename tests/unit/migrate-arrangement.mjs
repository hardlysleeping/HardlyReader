/**
 * The arrangement: hidden categories, pins, indent and order.
 *
 * The rule these checks defend is the one that is invisible until it goes wrong:
 * a server that has no adapter said *nothing* about the sidebar, and "nothing"
 * must not arrive as an empty arrangement that clears the reader's own.
 *
 *   node --experimental-strip-types --import ./tests/unit/register-ts.mjs \
 *     tests/unit/migrate-arrangement.mjs
 */
import { captureArrangement } from "../../src/api/migrate.ts";

let checks = 0;
let failures = 0;
function check(name, ok, detail = "") {
  checks += 1;
  if (ok) return;
  failures += 1;
  console.log(`FAIL ${name}${detail ? ` — ${detail}` : ""}`);
}

const stamp = { at: 1700000500, rev: 7, by: "device-a" };

const state = (over = {}) => ({
  apiVersion: 1,
  hiddenCategories: {
    available: true,
    mode: "strict",
    view: "hidden",
    effectiveView: "hidden",
    hiddenIds: [2, 3],
    locked: false,
    hasPasscode: false,
    categories: [
      { id: 1, name: "News", hidden: false },
      { id: 2, name: "Celeb", hidden: true },
      { id: 3, name: "Art", hidden: true },
    ],
    ...(over.hiddenCategories ?? {}),
  },
  favorites: {
    available: true,
    view: "all",
    ids: [3],
    categories: [
      { id: 1, name: "News", favorite: false },
      { id: 2, name: "Celeb", favorite: false },
      { id: 3, name: "Art", favorite: true },
    ],
    ...(over.favorites ?? {}),
  },
  sidebarIndent: { available: true, px: 24, max: 60, ...(over.sidebarIndent ?? {}) },
  peopleAvailable: false,
});

check(
  "no adapter and no positions means no arrangement at all",
  captureArrangement({ state: null, positions: null, prefs: null, stamp }).sidebar === null,
);
check(
  "an empty preferences document is used, not null",
  Object.keys(captureArrangement({ state: null, positions: null, prefs: null, stamp }).prefs.entries).length === 0,
);

const full = captureArrangement({
  state: state(),
  positions: { updatedAt: 1, categories: ["1", "2", "3"], feeds: ["feed/https://a.example/rss"] },
  prefs: null,
  stamp,
});
check("an arrangement exists once the adapter answers", full.sidebar !== null);
check(
  "hidden categories arrive by name",
  full.sidebar.hidden.join() === "Celeb,Art",
  JSON.stringify(full.sidebar.hidden),
);
check("hiddenIds is what decides, when it is there", full.sidebar.hidden.includes("Celeb"));

const authority = captureArrangement({
  state: state({ hiddenCategories: { hiddenIds: [2] } }),
  positions: null,
  prefs: null,
  stamp,
});
check(
  "hiddenIds outranks the per-category flags",
  authority.sidebar.hidden.join() === "Celeb",
  JSON.stringify(authority.sidebar.hidden),
);

const flagsOnly = captureArrangement({
  state: state({ hiddenCategories: { hiddenIds: [] } }),
  positions: null,
  prefs: null,
  stamp,
});
check(
  "with no ids, the flags are the answer",
  flagsOnly.sidebar.hidden.join() === "Celeb,Art",
  JSON.stringify(flagsOnly.sidebar.hidden),
);
check("pinned categories arrive by name", full.sidebar.pins.join() === "Art", JSON.stringify(full.sidebar.pins));
check("the hidden view travels", full.sidebar.hiddenView === "hidden");
check("the pin view travels", full.sidebar.pinView === "all");
check("the indent travels", full.sidebar.indentPx === 24);
check("the sidebar carries the stamp", full.sidebar.by === "device-a" && full.sidebar.rev === 7);
check("feed pins are not invented", Array.isArray(full.sidebar.pinFeeds) && full.sidebar.pinFeeds.length === 0);

const mapped = captureArrangement({
  state: state(),
  positions: { updatedAt: 1, categories: ["1", "2", "3", "99"], feeds: ["feed/a", "feed/b", "feed/zzz"] },
  prefs: null,
  stamp,
  keyOf: (id) => (["1", "2", "3", "feed/a", "feed/b"].includes(id) ? `local:${id}` : null),
});
check(
  "a mapped order is translated, not copied",
  mapped.sidebar.categoryOrder.join() === "local:1,local:2,local:3",
  JSON.stringify(mapped.sidebar.categoryOrder),
);
check(
  "an unmapped position is dropped",
  mapped.sidebar.feedOrder.join() === "local:feed/a,local:feed/b",
  JSON.stringify(mapped.sidebar.feedOrder),
);
check(
  "and counted, twice, with its own reason",
  mapped.skipped.length === 2 &&
    mapped.skipped.some((s) => /feed positions/.test(s.reason) && s.count === 1) &&
    mapped.skipped.some((s) => /category positions/.test(s.reason) && s.count === 1),
  JSON.stringify(mapped.skipped),
);

const noAdapter = captureArrangement({
  state: {
    apiVersion: 1,
    hiddenCategories: { available: false, mode: "", view: "hidden", effectiveView: "hidden", hiddenIds: [], locked: false, hasPasscode: false, categories: [] },
    favorites: { available: false, view: "all", ids: [], categories: [] },
    sidebarIndent: { available: false, px: 12, max: 60 },
    peopleAvailable: false,
  },
  positions: { updatedAt: 1, categories: [], feeds: [] },
  prefs: null,
  stamp,
});
check(
  "an unavailable extension contributes nothing, not zero",
  noAdapter.sidebar.hidden.length === 0 && noAdapter.sidebar.pins.length === 0,
);
check("an unavailable indent is null, not the fallback", noAdapter.sidebar.indentPx === null);

const prefs = { apiVersion: 1, updatedAt: 9, entries: { theme: { updatedAt: 9, value: { accent: "red" } } } };
check(
  "the preferences document travels whole",
  captureArrangement({ state: null, positions: null, prefs, stamp }).prefs.entries.theme.value.accent === "red",
);

console.log(`${checks - failures}/${checks} checks passed`);
if (failures > 0) process.exit(1);
