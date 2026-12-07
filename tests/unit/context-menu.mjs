/**
 * Headless checks for the context-menu primitives.
 *
 *   node --experimental-strip-types --import ./tests/unit/register-ts.mjs \
 *     tests/unit/context-menu.mjs
 *
 * No DOM, no timers, no GUI: the long-press delay is driven through the `Timer`
 * seam, and the rest is pure functions.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { parseState } from "../../src/api/hardlyread.ts";
import {
  CATEGORY_NAME_MAX,
  LONG_PRESS_MS,
  LONG_PRESS_TOLERANCE_PX,
  LongPressTracker,
  anchorForRect,
  armsLongPress,
  categoryMenu,
  checkCategoryName,
  feedMenu,
  isMenuKey,
  placeMenu,
} from "../../src/lib/contextmenu.ts";

let failures = 0;
let checks = 0;

function check(name, ok, detail = "") {
  checks++;
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
}

/** A clock whose timers only fire when the test says so. */
function clock() {
  let next = 1;
  const jobs = new Map();
  return {
    timers: {
      set(callback, ms) {
        const handle = next++;
        jobs.set(handle, { callback, ms });
        return handle;
      },
      clear(handle) {
        jobs.delete(handle);
      },
    },
    get pending() {
      return jobs.size;
    },
    get delays() {
      return [...jobs.values()].map((job) => job.ms);
    },
    fireAll() {
      const due = [...jobs.values()];
      jobs.clear();
      for (const job of due) job.callback();
    },
  };
}

function touch(x, y, pointerType = "touch") {
  return { pointerType, clientX: x, clientY: y };
}

/* ---------------------------------------------------------------------------
 * Long press
 * ------------------------------------------------------------------------- */

{
  const fired = [];
  const time = clock();
  const tracker = new LongPressTracker((point) => fired.push(point), time.timers);

  check("touch arms the tracker", tracker.start(touch(10, 20)) === true && tracker.armed);
  check("the delay is 500 ms", time.delays[0] === LONG_PRESS_MS, String(time.delays[0]));
  check("nothing fires before the delay", fired.length === 0);

  time.fireAll();
  check("the press fires once, at the pointer position", fired.length === 1);
  check("it fires where the finger went down", fired[0].x === 10 && fired[0].y === 20);
  check("a fired press is no longer armed", tracker.armed === false);
}

{
  const fired = [];
  const time = clock();
  const tracker = new LongPressTracker((point) => fired.push(point), time.timers);
  const armed = tracker.start(touch(100, 100, "mouse"));
  check("a mouse never arms", armed === false && tracker.armed === false && time.pending === 0);
}

{
  const fired = [];
  const time = clock();
  const tracker = new LongPressTracker((point) => fired.push(point), time.timers);
  tracker.start(touch(100, 100, "pen"));
  check("a pen arms too", tracker.armed === true);
  time.fireAll();
  check("pen press fires", fired.length === 1);
}

{
  const fired = [];
  const time = clock();
  const tracker = new LongPressTracker((point) => fired.push(point), time.timers);
  tracker.start(touch(100, 100));
  tracker.move(touch(100 + LONG_PRESS_TOLERANCE_PX, 100));
  check("drift inside the tolerance stays armed", tracker.armed === true, `moved ${LONG_PRESS_TOLERANCE_PX}px`);
  time.fireAll();
  check("...and still fires", fired.length === 1);
}

{
  const fired = [];
  const time = clock();
  const tracker = new LongPressTracker((point) => fired.push(point), time.timers);
  tracker.start(touch(100, 100));
  tracker.move(touch(100, 100 + LONG_PRESS_TOLERANCE_PX + 1));
  check("a drag cancels the press", tracker.armed === false && time.pending === 0);
  time.fireAll();
  check("a cancelled press never fires", fired.length === 0);
}

{
  const fired = [];
  const time = clock();
  const tracker = new LongPressTracker((point) => fired.push(point), time.timers);
  tracker.start(touch(100, 100));
  tracker.cancel();
  check("lifting before the delay cancels", tracker.armed === false && time.pending === 0);
  time.fireAll();
  check("a cancelled press never fires", fired.length === 0);
}

{
  const fired = [];
  const time = clock();
  const tracker = new LongPressTracker((point) => fired.push(point), time.timers);
  tracker.start(touch(1, 1));
  tracker.start(touch(2, 2));
  check("a second pointerdown replaces the first", time.pending === 1, `${time.pending} timer(s)`);
  time.fireAll();
  check("only the newer position fires", fired.length === 1 && fired[0].x === 2);
}

{
  const fired = [];
  const time = clock();
  const tracker = new LongPressTracker((point) => fired.push(point), time.timers, 700, 20);
  tracker.start(touch(5, 5));
  check("the delay and tolerance are configurable", time.delays[0] === 700);
  tracker.move(touch(20, 5));
  check("the configured tolerance is honoured", tracker.armed === true);
  tracker.move(touch(30, 5));
  check("...and cancels past it", tracker.armed === false);
}

check("armsLongPress accepts touch", armsLongPress("touch") === true);
check("armsLongPress accepts pen", armsLongPress("pen") === true);
check("armsLongPress rejects mouse", armsLongPress("mouse") === false);
check("armsLongPress rejects an empty pointerType", armsLongPress("") === false);

/* ---------------------------------------------------------------------------
 * Keyboard trigger
 * ------------------------------------------------------------------------- */

{
  const key = (key, shiftKey = false) => ({ key, shiftKey });
  check("Shift+F10 opens the menu", isMenuKey(key("F10", true)) === true);
  check("F10 alone does not", isMenuKey(key("F10")) === false);
  check("the context-menu key opens it", isMenuKey(key("ContextMenu")) === true);
  check("the legacy Apps key opens it", isMenuKey(key("Apps")) === true);
  check("Shift+F11 does not", isMenuKey(key("F11", true)) === false);
  check("a bare Enter does not", isMenuKey(key("Enter")) === false);
}

{
  const anchor = anchorForRect({ left: 40, top: 100, bottom: 128 });
  check("a keyboard menu hangs under the row", anchor.y === 128, String(anchor.y));
  check("...inset from the row's left edge", anchor.x === 52, String(anchor.x));
}

/* ---------------------------------------------------------------------------
 * Placement
 * ------------------------------------------------------------------------- */

{
  const placed = placeMenu({ x: 100, y: 100 }, { width: 200, height: 300 }, { width: 1000, height: 800 });
  check("a menu with room stays at the anchor", placed.x === 100 && placed.y === 100, JSON.stringify(placed));
}

{
  const placed = placeMenu({ x: 950, y: 100 }, { width: 200, height: 300 }, { width: 1000, height: 800 });
  check("near the right edge it flips to the left of the anchor", placed.x === 750, JSON.stringify(placed));
  check("the flip leaves it fully on screen", placed.x + 200 <= 1000 - 8 + 0.001);
}

{
  const placed = placeMenu({ x: 100, y: 780 }, { width: 200, height: 300 }, { width: 1000, height: 800 });
  check("near the bottom it flips above the anchor", placed.y === 480, JSON.stringify(placed));
}

{
  const placed = placeMenu({ x: 5, y: 5 }, { width: 200, height: 300 }, { width: 1000, height: 800 });
  check("it never sits closer than the margin to the edge", placed.x === 8 && placed.y === 8, JSON.stringify(placed));
}

{
  const placed = placeMenu({ x: 950, y: 780 }, { width: 500, height: 900 }, { width: 1000, height: 800 });
  check("a menu taller than the window starts at the top margin", placed.y === 8, JSON.stringify(placed));
  check("an oversized menu still fits horizontally", placed.x >= 8 && placed.x + 500 <= 992, JSON.stringify(placed));
}

/* ---------------------------------------------------------------------------
 * Menu model
 * ------------------------------------------------------------------------- */

function state(overrides = {}) {
  return parseState({
    available: true,
    mode: "strict",
    view: "hidden",
    effectiveView: "hidden",
    hiddenIds: [12],
    locked: false,
    categories: [
      { id: 12, name: "Technology", hidden: true },
      { id: 7, name: "Art", hidden: false },
    ],
    ...overrides,
  });
}

{
  const menu = categoryMenu(state(), "Technology", false);
  check("a shown row says Show", menu.toggle.label === "Show", menu.toggle.label);
  check("Show asks the server for hidden:false", menu.toggle.action.type === "hidden" && menu.toggle.action.hidden === false);
  check("Show is enabled when the category is known", menu.toggle.disabled === false);
  check("the menu is titled with the category", menu.label === "Technology");
  check("no note when everything is usable", menu.note === null, String(menu.note));
}

{
  const menu = categoryMenu(state(), "Art", false);
  check("a hidden-capable row says Hide", menu.toggle.label === "Hide", menu.toggle.label);
  check("Hide asks the server for hidden:true", menu.toggle.action.hidden === true);
}

{
  const menu = categoryMenu(state(), "Uncategorized", false);
  check("an unknown category cannot be toggled", menu.toggle.disabled === true);
  check("...and the note says why", /no id/.test(menu.note ?? ""), String(menu.note));
  check("...but it can still be marked", menu.pin.disabled === false);
}

{
  const menu = categoryMenu(parseState({ available: false }), "Technology", false);
  check("without Hidden Categories the hide item is still there", menu.toggle !== null);
  check("...but disabled, because there is nowhere to write", menu.toggle.disabled === true);
  check("...and the note says why", /not answering/.test(menu.note ?? ""), menu.note ?? "");
  check("...the mark is still offered, kept on this device", menu.pin !== null && menu.pin.disabled === false && menu.pin.action.type === "pin");
  // The note is the whole reason the row can stay: without it, a disabled Hide
  // would look like a bug rather than a fact about the server.
  check("...and the reason is in the note, not left to guesswork", /not answering/.test(menu.note ?? ""), String(menu.note));
}

{
  // Views do not belong in a row menu: revealing hidden rows from a row menu
  // defeats hiding them. They live on the sidebar band.
  const menu = categoryMenu(state(), "Technology", false);
  check("a category menu offers no view entries", !("views" in menu));
  check("an unmarked category offers Pin", menu.pin.label === "Pin" && menu.pin.action.pinned === true);
  check("a marked category offers Unpin", categoryMenu(state(), "Technology", true).pin.label === "Unpin");
  check("Unpin asks for pinned:false", categoryMenu(state(), "Technology", true).pin.action.pinned === false);
  // One mark, one word, one glyph: the menu says "pin" for a category and for a
  // feed, and the row does not invent a second vocabulary for the same fact.
  check("a category and a feed use the same glyph", menu.pin.glyph === feedMenu("Ars Technica").pin?.glyph);
  check("nothing in the model is called a favorite", !("favorite" in menu) && !("favorite" in feedMenu("Ars Technica")));
}

{
  const menu = categoryMenu(state({ view: "revealed", effectiveView: "hidden", locked: true }), "Technology", false);
  check("a locked extension is announced", /locked/.test(menu.note ?? ""), String(menu.note));
  check("locked items stay clickable so the server can answer", menu.toggle.disabled === false);
}

{
  const menu = feedMenu("Ars Technica", false, false);
  check("a feed can be pinned", menu.pin?.label === "Pin");
  check("a pinned feed can be unpinned", feedMenu("Ars Technica", false, true).pin?.label === "Unpin");
  check("confirming a removal hides the pin item", feedMenu("Ars Technica", true, false).pin === null);
  check("the menu model has no indent field at all", !("indent" in menu));
}

/* ---------------------------------------------------------------------------
 * What the menu may reach for
 *
 * The menu is a FreshRSS client first. Removal is the GReader API's own
 * `subscription/edit`; a feed pin never leaves this device; a category pin is
 * kept here when the extension is absent. Only hide and pin cross into an
 * extension, and they have to: `subscription/list` drops every feed at
 * priority <= -10 without returning that priority, so a hidden category is not
 * in the API at all and its id is the extension's to give.
 * ------------------------------------------------------------------------- */

{
  const missing = categoryMenu(state({ available: false }), "Technology", false);
  check("with no extension the hide item is still shown", missing.toggle !== null && missing.toggle.label === "Hide");
  check("with no extension the hide item cannot be used", missing.toggle.disabled === true);
  check("with no extension the reason is stated", /not answering/.test(missing.note ?? ""));
  check("with no extension the pin still works, kept on this device", missing.pin.disabled === false && missing.pin.action.type === "pin");
}

{
  const menu = feedMenu("Ars Technica", false, false);
  check("a feed row offers nothing that needs an extension", menu.toggle === null && menu.pin !== null && menu.remove !== null);
}

/* ---------------------------------------------------------------------------
 * Where a feed's text comes from
 *
 * One question per feed, three answers, and the model is where the words live:
 * the component draws whatever it is handed, so the labels and the ticked one
 * are checked here rather than by looking at markup.
 * ------------------------------------------------------------------------- */

{
  const menu = feedMenu("Ars Technica", false);
  check("a fresh feed answers Auto", menu.fullText.length === 3 && menu.fullText[0].label === "Auto");
  check("the three answers are in one order", menu.fullText.map((item) => item.label).join(",") === "Auto,Feed,Full webpage");
  check("each answer carries its own action", menu.fullText.map((item) => item.action.type).join(",") === "full-text,full-text,full-text");
  check("and its own answer in the action", menu.fullText.map((item) => item.action.mode).join(",") === "auto,feed,article");
  check("exactly one is ticked", menu.fullText.filter((item) => item.checked).length === 1);
  check("and it is the feed's answer", menu.fullText[0].checked === true);

  const told = feedMenu("Ars Technica", false, false, "article");
  check("a feed told Full webpage ticks that one", told.fullText[2].checked === true && told.fullText[0].checked === false);
  check("nothing here is disabled: it never needs a server", told.fullText.every((item) => !item.disabled));

  const truncating = feedMenu("Ars Technica", false, false, "auto", true);
  check("Auto says what it will do for a feed that truncates", /cuts its posts short/.test(truncating.fullText[0].hint ?? ""));
  check("and for one it has seen send whole posts", !/cuts its posts short/.test(menu.fullText[0].hint ?? ""));
  check("the two absolute answers say what they fetch", /nothing is fetched/.test(menu.fullText[1].hint ?? "") && /fetch/i.test(menu.fullText[2].hint ?? ""));

  const confirming = feedMenu("Ars Technica", true);
  check("a removal being confirmed asks nothing else", confirming.fullText.length === 0);
}

{
  const menu = categoryMenu(state(), "Technology", false);
  check("a category has no full-text answer of its own", menu.fullText.length === 0);
}

{
  const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const source = readFileSync(join(root, "src/state/reader.svelte.ts"), "utf8");
  const removeFeed = source.slice(source.indexOf("async removeFeed("), source.indexOf("async removeCategory("));
  // Removal is a record, not a server write: the subscription has to survive the
  // thirty days for Restore to be an honest restore.
  check(
    "removing a feed writes one record and sends nothing",
    /removal\.add\(record\)/.test(removeFeed) && !/backend\.unsubscribe/.test(removeFeed),
  );
  check("the record carries the folder so a restore files it back", /record\.folder = folder/.test(removeFeed));
  check(
    "removing a feed is not routed through the adapter",
    !/hardlyread/i.test(removeFeed),
  );
}


{
  // The row menu draws one mark, with one glyph. Two glyphs for one state read
  // as two different facts, which is how a pin starts to look like a favourite.
  const component = readFileSync(new URL("../../src/components/CategoryMenu.svelte", import.meta.url), "utf8");
  check("the menu draws one mark glyph", (component.match(/class="pin-glyph"/g) ?? []).length === 1);
  check("and it has no second mark symbol", !/🔖/.test(component));
}

/* ---------------------------------------------------------------------------
 * A pin names where it is going.
 *
 * A mark has two possible homes — the extension's favourites, or this device's
 * own set — and the press means something different in each. The item is the
 * same either way (the pin works, so nothing is disabled and no note is owed),
 * so the backing is a hint on the item. With the extension keeping the marks,
 * not a word of it is drawn.
 * ------------------------------------------------------------------------- */
{
  const local = categoryMenu(state(), "Technology", false, "extension", true);
  check("with the marks kept here, the pin says so", local.pin?.hint === "Kept on this device", String(local.pin?.hint));
  check("...as a hint, not a note about a broken server", local.note === null, String(local.note));
  check("...and the item still works", local.pin?.disabled === false && local.pin?.label === "Pin");

  const backend = categoryMenu(state(), "Technology", false, "extension", false);
  check("with the extension keeping them, the pin says nothing", backend.pin?.hint === undefined, String(backend.pin?.hint));
  check("the extension's store is the default", categoryMenu(state(), "Technology", false).pin?.hint === undefined);
  check("the hide item is not given the pin's hint", local.toggle?.hint === undefined, String(local.toggle?.hint));

  // A library on this device keeps its own marks, so the same sentence appears
  // there — and a feed's mark is always local, but has only one home to name, so
  // its item is left alone.
  const noServer = categoryMenu(parseState({ available: false }), "Technology", false, "local", true);
  check("a library on this device says the same", noServer.pin?.hint === "Kept on this device", String(noServer.pin?.hint));
  check("a feed's mark names no choice it does not have", feedMenu("Ars Technica").pin?.hint === undefined);

  // The hint has to reach the surface: a hint nobody draws is a fact the reader
  // is never told.
  const menuSource = readFileSync(new URL("../../src/components/CategoryMenu.svelte", import.meta.url), "utf8");
  check("the menu draws the pin's hint as its tooltip", /title=\{pin\.hint \?\? ""\}/.test(menuSource));
}

/* ---------------------------------------------------------------------------
 * Refresh, on both kinds of row
 * ------------------------------------------------------------------------- */

// The owner: "need to be able to refresh feeds and update on long press for
// categories and feeds not just sync". One item, both rows, first in the menu,
// and it never disables: it is a read, and the only thing here that can be
// asked for while the account is in any state at all.
{
  const category = categoryMenu(parseState({ available: false }), "Technology", false);
  const feed = feedMenu("Ars Technica", false);
  check("a category row can be refreshed", category.refresh.label === "Refresh" && category.refresh.action.type === "refresh");
  check("...and so can a feed row", feed.refresh.label === "Refresh" && feed.refresh.action.type === "refresh");
  check("it is never disabled, even with no extension and no id", !category.refresh.disabled && !feed.refresh.disabled);
  // The wording is the honest half: reading is ours, crawling is the server's.
  check("the hint says the crawl is the server's", /server has crawled/.test(feed.refresh.hint ?? ""), String(feed.refresh.hint));
  check("...on a category too", /server has crawled/.test(category.refresh.hint ?? ""));
  // A removal question is still a removal question; refresh does not join it,
  // because it is the one item that changes nothing.
  check("the removal question keeps it", feedMenu("Ars Technica", true).refresh.action.type === "refresh");

  const readerSource = readFileSync(new URL("../../src/state/reader.svelte.ts", import.meta.url), "utf8");
  check(
    "the action closes the menu and refreshes the row",
    /case "refresh": \{\s*this\.menu = null;/.test(readerSource) &&
      /await this\.refreshRow\(stream, target\.kind === "category"\)/.test(readerSource),
  );
  check(
    "a category refreshes the label every feed under it carries",
    /this\.categories\.find\(\(group\) => group\.label === target\.label\)\?\.id/.test(readerSource),
  );
  const row = readerSource.slice(readerSource.indexOf("async refreshRow("), readerSource.indexOf("async refreshRow(") + 1600);
  check("the row's refresh flushes pending writes first", /\.\.\.?flushWrites\(true\)/.test(row) || /await this\.flushWrites\(true\)/.test(row));
  check("...asks the server for the counts beside it", /this\.loadSidebar\(this\.syncReport\)/.test(row));
  check("...forcibly, not from this window's cache", /reloadStream\(\{ force: true/.test(row));
  check(
    "...and only when the row is what is on screen",
    /onScreen/.test(row) && /\.\.\.?\(onScreen \? \[this\.reloadStream/.test(row.replace(/\n/g, " ")),
  );
  check(
    "a local library is asked to fetch, as the sync does",
    /const fetcher = this\.source\(\)\.fetchNew;/.test(row) && /fetcher\.call\(this\.source\(\), \{ wake: "manual" \}\)/.test(row),
  );
}

/* ---------------------------------------------------------------------------
 * Removing a category: two options, then a confirmation
 *
 * Deleting a category is two questions, not one. What happens to its feeds is a
 * choice (unfile them, or unsubscribe them), and only once that is answered does
 * the menu ask to confirm the answer. One word for two very different outcomes
 * would be a trap, and a confirmation before the choice would confirm the wrong
 * thing.
 * ------------------------------------------------------------------------- */
{
  const opening = categoryMenu(state(), "Technology", false, "extension", false, "none", 3);
  check("the ordinary category menu offers one removal item", opening.remove?.label === "Delete category…");
  check("...which asks the question, it does not remove", opening.remove?.action.type === "remove-category");
  check("...and nothing is being confirmed yet", opening.confirm.length === 0);
  check("the removal item is never disabled", opening.remove?.disabled === false);

  const choosing = categoryMenu(state(), "Technology", false, "extension", false, "choose", 3);
  check("the choice replaces the ordinary items", choosing.remove === null && choosing.toggle === null && choosing.pin === null);
  check("...with exactly two outcomes and a way out", choosing.confirm.length === 3);
  check(
    "the first keeps the feeds",
    choosing.confirm[0].action.type === "category-unfile" && /stay subscribed/.test(choosing.confirm[0].hint ?? ""),
  );
  check(
    "the second removes them",
    choosing.confirm[1].action.type === "category-remove-feeds" && /unsubscribes/.test(choosing.confirm[1].hint ?? ""),
  );
  check("the way out closes the menu", choosing.confirm[2].action.type === "cancel-remove");
  check("the choice names the number it is about", /its 3 feeds/.test(choosing.note ?? ""), String(choosing.note));
  check("one feed is said in the singular", /its feed/.test(categoryMenu(state(), "Technology", false, "extension", false, "choose", 1).note ?? ""));

  const confirmUnfile = categoryMenu(state(), "Technology", false, "extension", false, "unfile", 3);
  check("choosing to keep them asks a second time", confirmUnfile.confirm[0].action.type === "confirm-category-unfile");
  check("...with Back to the choice, not to a closed menu", confirmUnfile.confirm[1].action.type === "cancel-remove");
  check("...and says what stays", /stay subscribed/.test(confirmUnfile.note ?? ""), String(confirmUnfile.note));

  const confirmFeeds = categoryMenu(state(), "Technology", false, "extension", false, "feeds", 3);
  check("choosing to remove them asks to confirm that answer", confirmFeeds.confirm[0].action.type === "confirm-category-remove-feeds");
  check("...naming the feeds in the sentence", /3 feeds/.test(confirmFeeds.note ?? ""), String(confirmFeeds.note));
  check("...and Back returns to the choice", confirmFeeds.confirm[1].action.type === "cancel-remove");

  // The confirmation has to come *after* the choice, which is the order the
  // stages walk: none -> choose -> unfile/feeds. A menu that confirmed first
  // would confirm a question nobody had answered.
  const readerSource = readFileSync(new URL("../../src/state/reader.svelte.ts", import.meta.url), "utf8");
  check(
    "the menu walks none -> choose -> confirm",
    /case "remove-category":[\s\S]{0,260}stage: "choose"/.test(readerSource) &&
      /case "category-unfile":[\s\S]{0,80}stage: "unfile"/.test(readerSource) &&
      /case "category-remove-feeds":[\s\S]{0,80}stage: "feeds"/.test(readerSource),
  );
  check(
    "Back from a confirmation returns to the choice",
    /menu\.stage === "unfile" \|\| menu\.stage === "feeds" \? \{ \.\.\.menu, stage: "choose" \} : null/.test(readerSource),
  );
}

/* ---------------------------------------------------------------------------
 * The feed removal says what it now does
 * ------------------------------------------------------------------------- */
{
  const feed = feedMenu("Ars Technica", true);
  check("a feed's confirmation names the window", /thirty days/.test(feed.note ?? ""), String(feed.note));
  check("...and promises Restore puts it back", /Restore puts it back/.test(feed.note ?? ""));
  check("...and says what happens after", /unsubscribed/.test(feed.note ?? ""));
  check("the second step holds both answers", feed.confirm.map((item) => item.action.type).join(",") === "remove-feed,cancel-remove");
}

/* ---------------------------------------------------------------------------
 * Moving a feed: the list, the new name, and what a name may be
 * ------------------------------------------------------------------------- */
const PLACES = [
  { label: "Uncategorized", current: false },
  { label: "Art", current: false },
  { label: "Technology", current: true },
];

{
  const ordinary = feedMenu("Ars Technica", false, false, "auto", false, "none", PLACES);
  check("a feed row offers Move to…", ordinary.move?.action.type === "open-move", String(ordinary.move?.action.type));
  check("...saying where the feed is now", ordinary.move?.hint === "Now in Technology", String(ordinary.move?.hint));
  check("...and drawing no list until it is chosen", ordinary.destinations.length === 0 && !ordinary.naming);
  check("the ordinary menu still offers full text and removal", ordinary.fullText.length === 3 && ordinary.remove !== null);

  const list = feedMenu("Ars Technica", false, false, "auto", false, "move", PLACES);
  const labels = list.destinations.map((item) => item.label);
  check("the move asks one question instead of the whole menu", list.move === null && list.pin === null && list.fullText.length === 0 && list.remove === null);
  check("Uncategorized is a place a feed can go", labels[0] === "Uncategorized", labels.join(","));
  check("...then the categories that exist, in the sidebar's order", labels.slice(1, 3).join(",") === "Art,Technology", labels.join(","));
  check("...and the two ways out of the list", labels.at(-2) === "New category…" && labels.at(-1) === "Back", labels.join(","));
  check("Uncategorized is sent as the absence of a label", list.destinations[0].action.to === null, String(list.destinations[0].action.to));
  check("a category is sent as its name", list.destinations[1].action.to === "Art", String(list.destinations[1].action.to));
  check("the feed's current category is ticked", list.destinations[2].checked === true && list.destinations[1].checked === false);
  check("...and disabled, because the move would write nothing", list.destinations[2].disabled === true);
  check("...and says why", /already here/.test(list.destinations[2].hint ?? ""), String(list.destinations[2].hint));
  check("New category… asks for a name", list.destinations.at(-2).action.type === "open-new-category");
  check("Back returns to the feed menu", list.destinations.at(-1).action.type === "cancel-move");
  check("the current category is named for the tree", list.currentCategory === "Technology", String(list.currentCategory));

  const naming = feedMenu("Ars Technica", false, false, "auto", false, "name", PLACES);
  check("the naming step says it is naming", naming.naming === true);
  check("...keeps the list for its own duplicate check", naming.destinations.length === PLACES.length + 2);
  check("...and says a category lives only while a feed is in it", /only while a feed is in it/.test(naming.note ?? ""), String(naming.note));
  check("naming draws no ordinary items over the field", naming.move === null && naming.remove === null && naming.fullText.length === 0);
}

{
  const { name, problem } = checkCategoryName("  Design   systems  ");
  check("a name is trimmed and its runs of space collapsed", name === "Design systems", name);
  check("a clean name has no problem", problem === null, String(problem));
  check("an empty name is refused", checkCategoryName("   ").problem !== null);
  check("a slash is refused, because a label is a URL segment", checkCategoryName("Design/Systems").problem !== null);
  check("Uncategorized is refused whatever its case", checkCategoryName("UNCATEGORIZED").problem !== null);
  check(`a name longer than ${CATEGORY_NAME_MAX} characters is refused`, checkCategoryName("x".repeat(CATEGORY_NAME_MAX + 1)).problem !== null);
  check("...and one exactly that long is fine", checkCategoryName("x".repeat(CATEGORY_NAME_MAX)).problem === null);
  check("a name that exists is refused", checkCategoryName("technology", ["Technology"]).problem !== null);
  check("...and the refusal says which name", /Technology/.test(checkCategoryName("technology", ["Technology"]).problem ?? ""));
  check("an accent is a different name", checkCategoryName("Diseño", ["Diseno"]).problem === null);
}

console.log(`\n${checks} checks, ${failures} failure(s)`);
process.exit(failures === 0 ? 0 : 1);
