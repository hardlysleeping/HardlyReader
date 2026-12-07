/**
 * Removing a feed or a category, and getting it back — the rules, headless.
 *
 *   node --experimental-strip-types --import ./tests/unit/register-ts.mjs \
 *     tests/unit/removal.mjs
 *
 * The pure library (`lib/removal`) is exercised directly. The wiring (what
 * `reader` does with a record, and when it sends) is checked against the source,
 * because it talks to a backend and a DOM the unit harness does not stand up —
 * the same split `context-menu.mjs` uses for its own store calls.
 */
import { readFileSync } from "node:fs";

import {
  MAX_REMOVED,
  REMOVAL_WINDOW_MS,
  addRemoval,
  daysLeft,
  daysWaiting,
  describeRemoval,
  dueRemovals,
  feedCountWords,
  feedsOf,
  findRemoval,
  hiddenCategoryLabels,
  hiddenFeedIds,
  isDue,
  parseRemoved,
  removalExpiry,
  removalKey,
  removedAgo,
  withoutRemoval,
} from "../../src/lib/removal.ts";

let failures = 0;
let checks = 0;

function check(name, ok, detail = "") {
  checks++;
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
}

const DAY = 24 * 60 * 60 * 1000;
const NOW = 1_700_000_000_000;

const feed = (overrides = {}) => ({
  kind: "feed",
  id: "feed/12",
  title: "Ars Technica",
  removedAt: NOW,
  ...overrides,
});

const category = (overrides = {}) => ({
  kind: "category",
  id: "Technology",
  title: "Technology",
  feeds: "feed/12 feed/13",
  fate: "unfile",
  removedAt: NOW,
  ...overrides,
});

/* ---------------------------------------------------------------------------
 * Parsing: one bad field costs that field, never the record
 * ------------------------------------------------------------------------- */

{
  const parsed = parseRemoved([feed({ url: "https://example.com/feed", folder: "Tech", iconUrl: "https://example.com/i.png" })]);
  const [entry] = parsed;
  check("a feed record parses", parsed.length === 1 && entry.id === "feed/12");
  check("its address survives", entry.url === "https://example.com/feed");
  check("its folder survives, so a restore files it back", entry.folder === "Tech");
  check("its icon survives", entry.iconUrl === "https://example.com/i.png");
  check("a record with no sentAt is still waiting", entry.sentAt === undefined);
}

{
  const parsed = parseRemoved([category()]);
  check("a category record parses", parsed.length === 1 && parsed[0].kind === "category");
  check("its feeds survive as a string, not an array", typeof parsed[0].feeds === "string");
  check("its fate survives", parsed[0].fate === "unfile");
  check("an unknown fate is dropped, not guessed", parseRemoved([category({ fate: "maybe" })])[0].fate === undefined);
}

{
  const parsed = parseRemoved([{ kind: "feed", title: "No id", removedAt: NOW }]);
  check("a record with no id is dropped", parsed.length === 0);
  check("a record with no date is dropped", parseRemoved([{ kind: "feed", id: "x", removedAt: 0 }]).length === 0);
  check("a record of an unknown kind is dropped", parseRemoved([{ kind: "folder", id: "x", removedAt: NOW }]).length === 0);
  check("a title is optional but an id is not", parseRemoved([{ kind: "feed", id: "feed/1", removedAt: NOW }])[0].title === "feed/1");
  check("a non-array is nothing", parseRemoved({ records: [] }).length === 0 && parseRemoved(null).length === 0);
}

{
  const sent = parseRemoved([feed({ removedAt: NOW, sentAt: NOW + 5 })])[0];
  check("a sent record keeps its stamp", sent.sentAt === NOW + 5);
  const nonsense = parseRemoved([feed({ removedAt: NOW, sentAt: NOW - 5 })]);
  check("a stamp before the removal is refused", nonsense[0].sentAt === undefined);
}

{
  const twice = parseRemoved([feed(), feed({ title: "Second" })]);
  check("two records for one row collapse to the first", twice.length === 1 && twice[0].title === "Ars Technica");
}

{
  const many = Array.from({ length: MAX_REMOVED + 10 }, (_, index) => feed({ id: `feed/${index}` }));
  check("the cap holds", parseRemoved(many).length === MAX_REMOVED, String(parseRemoved(many).length));
}

/* ---------------------------------------------------------------------------
 * Adding, finding, dropping
 * ------------------------------------------------------------------------- */

{
  const one = addRemoval([], feed());
  check("a new record is the only one", one.length === 1);
  const two = addRemoval(one, feed({ id: "feed/13" }));
  check("the newest is first", two[0].id === "feed/13");
  const replaced = addRemoval(two, feed({ title: "Renamed" }));
  check("re-adding one row replaces it, never duplicates", replaced.length === 2);
  check("...with the newer record's words", replaced[0].title === "Renamed");
  check("keying is kind and id together", removalKey(feed()) === "feed:feed/12" && removalKey(category()) === "category:Technology");
}

{
  const list = [feed(), category()];
  check("find returns the record", findRemoval(list, "feed", "feed/12")?.id === "feed/12");
  check("find misses cleanly", findRemoval(list, "category", "feed/12") === null);
  const after = withoutRemoval(list, "feed", "feed/12");
  check("without drops exactly one", after.length === 1 && after[0].kind === "category");
}

{
  const capped = [];
  let list = capped;
  for (let index = 0; index < MAX_REMOVED + 5; index++) list = addRemoval(list, feed({ id: `feed/${index}` }));
  check("add caps at the maximum", list.length === MAX_REMOVED, String(list.length));
  check("...keeping the newest", list[0].id === `feed/${MAX_REMOVED + 4}`);
}

/* ---------------------------------------------------------------------------
 * What is hidden
 * ------------------------------------------------------------------------- */

{
  const list = [feed({ id: "feed/1" }), category({ feeds: "feed/2 feed/3" })];
  const feeds = hiddenFeedIds(list);
  check("a feed record hides its feed", feeds.has("feed/1"));
  check("a category record hides its feeds", feeds.has("feed/2") && feeds.has("feed/3"));
  check("nothing else is hidden", feeds.size === 3);
  check("a category record hides its label", hiddenCategoryLabels(list).has("Technology"));
  check("a feed record does not hide a label", hiddenCategoryLabels([feed()]).size === 0);
}

{
  check("feeds split on the one separator ids cannot contain", feedsOf(category()).join(",") === "feed/12,feed/13");
  check("a category with no feeds keeps none", feedsOf(category({ feeds: undefined })).length === 0);
  check("a trailing space is not an id", feedsOf(category({ feeds: "feed/12 " })).join(",") === "feed/12");
}

/* ---------------------------------------------------------------------------
 * The window
 * ------------------------------------------------------------------------- */

{
  const record = feed({ removedAt: NOW });
  check("not due the moment it is removed", isDue(record, NOW) === false);
  check("not due at twenty-nine days", isDue(record, NOW + 29 * DAY) === false);
  check("due at thirty days", isDue(record, NOW + REMOVAL_WINDOW_MS) === true);
  check("a sent record is never due again", isDue({ ...record, sentAt: NOW + 1 }, NOW + 400 * DAY) === false);
  check("dueRemovals finds the expired ones", dueRemovals([record, feed({ id: "feed/2", removedAt: NOW + 20 * DAY })], NOW + REMOVAL_WINDOW_MS).length === 1);
}

{
  const record = feed({ removedAt: NOW });
  check("no days waited on the day itself", daysWaiting(record, NOW + 3600_000) === 0);
  check("a whole day counts", daysWaiting(record, NOW + DAY) === 1);
  check("thirty days left on the first day", daysLeft(record, NOW) === 30);
  check("one day left on the last", daysLeft(record, NOW + 29 * DAY) === 1);
  check("nothing left at the end", daysLeft(record, NOW + REMOVAL_WINDOW_MS) === 0);
  check("never negative", daysLeft(record, NOW + 90 * DAY) === 0);
}

{
  const record = feed({ removedAt: NOW });
  check("today, said plainly", removedAgo(record, NOW) === "Removed today");
  check("yesterday, said plainly", removedAgo(record, NOW + DAY) === "Removed yesterday");
  check("older, with the count", removedAgo(record, NOW + 12 * DAY) === "Removed 12 days ago");
  check("the expiry is days left, not a date", removalExpiry(record, NOW + 3 * DAY) === "27 days left");
  check("one day is singular", removalExpiry(record, NOW + 29 * DAY) === "1 day left");
  check("the last day says so", removalExpiry(record, NOW + 30 * DAY) === "Removed for good today");
  check("the row line joins both halves", describeRemoval(record, NOW) === "Removed today · 30 days left");
  check("a sent record says it is gone from the server", describeRemoval({ ...record, sentAt: NOW + 1 }, NOW) === "Removed from the server");
}

{
  check("one feed is singular", feedCountWords(1) === "1 feed");
  check("several are plural", feedCountWords(3) === "3 feeds");
  check("none is still plural", feedCountWords(0) === "0 feeds");
}

/* ---------------------------------------------------------------------------
 * The wiring: record now, write at the end
 * ------------------------------------------------------------------------- */

const root = new URL("../..", import.meta.url);
const reader = readFileSync(new URL("src/state/reader.svelte.ts", root), "utf8");
const prefs = readFileSync(new URL("src/lib/prefs-sync.ts", root), "utf8");
const settings = readFileSync(new URL("src/components/SettingsPanel.svelte", root), "utf8");

{
  const removeFeed = reader.slice(reader.indexOf("async removeFeed("), reader.indexOf("async removeCategory("));
  check("removing a feed writes a record", /removal\.add\(record\)/.test(removeFeed));
  check("...and sends nothing", !/backend\.unsubscribe/.test(removeFeed) && !/\.unsubscribe\(/.test(removeFeed));
  check("...and leaves the row's stream for the reading list", /this\.activeStream === streamId/.test(removeFeed));
}

{
  const removeCategory = reader.slice(reader.indexOf("async removeCategory("), reader.indexOf("private categoryFeedCount("));
  check("removing a category writes one record", /removal\.add\(\{/.test(removeCategory));
  check("...carrying every feed as a space-joined string", /feeds: feeds\.join\(" "\)/.test(removeCategory));
  check("...and the choice made in the menu", /fate,/.test(removeCategory));
  check("...and sends nothing", !/\.unsubscribe\(/.test(removeCategory) && !/\.moveFeed\(/.test(removeCategory));
}

{
  const deliver = reader.slice(reader.indexOf("private async deliverRemoval("), reader.indexOf("private async deliverUnsubscribe("));
  check("a feed record is unsubscribed", /entry\.kind === "feed"[\s\S]{0,120}deliverUnsubscribe/.test(deliver));
  check("a removed category's feeds are unsubscribed", /entry\.fate === "remove"[\s\S]{0,140}deliverUnsubscribe/.test(deliver));
  check("an unfiled category's feeds are moved out, not deleted", /moveFeed\(\{ streamId: feedId, to: null, from: entry\.id \}\)/.test(deliver));
  check("an already-gone feed counts as done", /alreadyGone\(error\)/.test(deliver));
}

{
  const sweep = reader.slice(reader.indexOf("async sweepRemovals("), reader.indexOf("private async deliverRemoval("));
  check("the sweep sends only what is due", /removal\.due\(\)/.test(sweep));
  check("...drops a record only when the write landed", /if \(await this\.deliverRemoval\(entry\)\) removal\.forget/.test(sweep));
  check("...and never races itself", /this\.sweeping/.test(sweep));
  const start = reader.slice(reader.indexOf("async start("), reader.indexOf("private readPlace("));
  check("a launch sweeps, once the sidebar has landed", /if \(sidebarLanded\) void this\.sweepRemovals\(\)/.test(start));
  check("a launch points the store at this account", /removal\.setScope\(this\.scope\)/.test(start));
  const refresh = reader.slice(reader.indexOf("async refresh("), reader.indexOf("get canGoBackToStream("));
  check("a sync sweeps too", /void this\.sweepRemovals\(\)/.test(refresh));
}

{
  const del = reader.slice(reader.indexOf("async deleteRemovalForGood("), reader.indexOf("private sweeping"));
  check("delete for good sends before forgetting", /const done = await this\.deliverRemoval\(entry\);\s*if \(done\) removal\.forget/.test(del));
  check("...and refuses without an account to write to", /if \(!this\.canRead\) return false/.test(del));
}

{
  check("the removals travel in the account's preferences", /PREFS_NAMESPACES = \[[^\]]*"removed"/.test(prefs));
  check("...adopting the account's copy", /removed: \{ snapshot: \(\) => removal\.snapshot\(\), adopt:/.test(readFileSync(new URL("src/state/prefs.svelte.ts", root), "utf8")));
}

{
  check("Settings draws a Recently removed section", /id: "removed", label: "Recently removed"/.test(settings));
  check("...mounting the panel that restores and deletes", /section\.id === "removed"[\s\S]{0,200}<RemovedPanel \/>/.test(settings));
}

console.log(`\n${checks} checks, ${failures} failure(s)`);
process.exit(failures === 0 ? 0 : 1);