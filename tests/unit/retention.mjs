// What this device keeps of its library index and its saved text, and when it
// lets go.
//
// Three layers, proved together: the pure policy (`lib/retention.ts`), the store
// that applies it and remembers the graves (`LocalStore`), the cache that adds
// the age cutoff to its settle pass (`lib/body-cache.ts`), and the backend that
// runs the pass after a refresh (`LocalBackend.fetchNew`). The clock is pinned
// where a boundary matters.
import { LocalStore, localItemId } from "../../src/api/local/store.ts";
import { MemoryDatabase } from "../../src/api/local/memory-db.ts";
import { LocalBackend } from "../../src/api/local/local-backend.ts";
import { createBodyCache } from "../../src/lib/body-cache.ts";
import {
  AGE_CHOICES_DAYS,
  DAY_SECONDS,
  ENTRY_RETENTION_DEFAULT,
  ENTRY_RETENTION_KEY,
  ageDaysWords,
  isRetentionDays,
  parseEntryRetention,
  planBodyAge,
  planEntryRetention,
  readEntryRetention,
  writeEntryRetention,
} from "../../src/lib/retention.ts";

let failures = 0;
let checks = 0;
function check(name, ok, detail = "") {
  checks += 1;
  if (!ok) {
    failures += 1;
    console.log(`FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

// A tiny localStorage so the device key can be proved in Node.
const saved = new Map();
globalThis.localStorage = {
  getItem: (key) => (saved.has(key) ? saved.get(key) : null),
  setItem: (key, value) => void saved.set(key, String(value)),
  removeItem: (key) => void saved.delete(key),
};

// 1. The defaults: nothing is forgotten until the reader says so.
check("default policy keeps read posts", ENTRY_RETENTION_DEFAULT.dropRead === false);
check("default policy keeps old posts", ENTRY_RETENTION_DEFAULT.maxAgeDays === 0);
check("the choices start at never", AGE_CHOICES_DAYS[0] === 0);
check("and include the offered ages", [7, 30, 90, 365].every((days) => AGE_CHOICES_DAYS.includes(days)));
check("a day outside the choices is refused", isRetentionDays(3) === false && isRetentionDays("30") === false && isRetentionDays(NaN) === false);
check("an offered choice passes", isRetentionDays(0) === true && isRetentionDays(30) === true);
check("the words", ageDaysWords(0) === "Never" && ageDaysWords(7) === "7 days" && ageDaysWords(365) === "1 year");
check("a corrupt stored policy falls back to the defaults", parseEntryRetention("nope").dropRead === false && parseEntryRetention({ maxAgeDays: 3, dropRead: "yes" }).maxAgeDays === 0);
check("a valid policy is parsed", parseEntryRetention({ dropRead: true, maxAgeDays: 90 }).dropRead === true && parseEntryRetention({ dropRead: true, maxAgeDays: 90 }).maxAgeDays === 90);

// 2. The device key round-trips, and absent storage means the defaults.
writeEntryRetention({ dropRead: true, maxAgeDays: 30 });
check("the policy lands under the device key", saved.has(ENTRY_RETENTION_KEY));
const readBack = readEntryRetention();
check("and reads back as written", readBack.dropRead === true && readBack.maxAgeDays === 30);
saved.set(ENTRY_RETENTION_KEY, "{broken");
check("corrupt JSON is the default policy, not a crash", readEntryRetention().dropRead === false && readEntryRetention().maxAgeDays === 0);
saved.delete(ENTRY_RETENTION_KEY);
check("nothing stored is the default policy", readEntryRetention().dropRead === false && readEntryRetention().maxAgeDays === 0);

// 3. The entry policy: age is measured from publication, falling back to when
//    the device stored it; the boundary is "at or before"; three things survive.
const NOW = 1_800_000_000;
const record = (itemId, extra = {}) => ({
  itemId,
  read: false,
  starred: false,
  superseded: false,
  published: NOW - DAY_SECONDS,
  storedAt: NOW - DAY_SECONDS,
  ...extra,
});
const plan = planEntryRetention(
  [
    record("read-recent", { read: true }),
    record("old-unread", { published: NOW - 31 * DAY_SECONDS }),
    record("starred-old", { starred: true, published: NOW - 400 * DAY_SECONDS }),
    record("superseded-old", { superseded: true, published: NOW - 400 * DAY_SECONDS }),
    record("on-screen-old", { published: NOW - 400 * DAY_SECONDS }),
    record("fresh"),
    record("no-date-old", { published: 0, storedAt: NOW - 31 * DAY_SECONDS }),
    record("exactly-cutoff", { published: NOW - 30 * DAY_SECONDS }),
    record("just-inside", { published: NOW - 30 * DAY_SECONDS + 1 }),
  ],
  { dropRead: true, maxAgeDays: 30, nowSeconds: NOW, keep: ["on-screen-old"] },
);
const dropped = new Set(plan.drop);
check("a read post is forgotten even when recent", dropped.has("read-recent"));
check("a post older than the age is forgotten", dropped.has("old-unread"));
check("with no publication date the stored date is the age", dropped.has("no-date-old"));
check("at exactly the cutoff is old", dropped.has("exactly-cutoff"));
check("one second inside is kept", !dropped.has("just-inside"));
check("a fresh unread post is kept", !dropped.has("fresh"));
check("a star is never forgotten", !dropped.has("starred-old"));
check("a superseded row is never forgotten", !dropped.has("superseded-old"));
check("a post open in a pane is never forgotten", !dropped.has("on-screen-old"));
check("the counts say why", plan.byRead === 1 && plan.byAge === 3, `${plan.byRead}/${plan.byAge}`);
const keepAll = planEntryRetention([record("read", { read: true }), record("old", { published: NOW - 400 * DAY_SECONDS })], {
  dropRead: false,
  maxAgeDays: 0,
  nowSeconds: NOW,
});
check("with both rules off nothing is planned", keepAll.drop.length === 0);

// 4. Saved text age: fetched time is age, the open article survives, and a
//    non-finite cutoff clears nothing.
const agePlan = planBodyAge(
  [
    { itemId: "old", storedAt: NOW - 31 * DAY_SECONDS },
    { itemId: "edge", storedAt: NOW - 30 * DAY_SECONDS },
    { itemId: "fresh", storedAt: NOW - 29 * DAY_SECONDS },
    { itemId: "open", storedAt: NOW - 400 * DAY_SECONDS },
  ],
  { beforeSeconds: NOW - 30 * DAY_SECONDS, keep: ["open"] },
);
check("bodies past the age are cleared", agePlan.includes("old") && agePlan.includes("edge"));
check("a fresh body stays", !agePlan.includes("fresh"));
check("the body on screen stays", !agePlan.includes("open"));
check("a non-finite cutoff clears nothing", planBodyAge([{ itemId: "x", storedAt: 0 }], { beforeSeconds: NaN }).length === 0);

// 5. The store: pruneEntries removes the index row and its saved body, writes
//    a grave, and the feed poll cannot bring it back as new.
const db = new MemoryDatabase();
const store = new LocalStore(db);
const FEED = "https://comics.test/feed.xml";
await store.subscribe(FEED, { title: "Comic pages" });
const nowSeconds = Math.floor(Date.now() / 1000);
const id = (guid) => localItemId(FEED, guid);
await store.putEntries([
  { feedUrl: FEED, guid: "read", title: "Read", published: nowSeconds - 3600 },
  { feedUrl: FEED, guid: "old", title: "Old", published: nowSeconds - 40 * DAY_SECONDS },
  { feedUrl: FEED, guid: "star", title: "Star", published: nowSeconds - 40 * DAY_SECONDS },
  { feedUrl: FEED, guid: "fresh", title: "Fresh", published: nowSeconds - 3600 },
  { feedUrl: FEED, guid: "open", title: "Open", published: nowSeconds - 40 * DAY_SECONDS },
]);
await store.setRead([id("read")], true);
await store.setStarred([id("star")], true);
await store.setRead([id("open")], true);
await store.saveExtraction({ itemId: id("old"), html: "<p>old body</p>" });
await store.saveExtraction({ itemId: id("read"), html: "<p>read body</p>" });
await store.saveExtraction({ itemId: id("star"), html: "<p>starred body</p>" });

const none = await store.pruneEntries();
check("the default pass forgets nothing", none.dropped === 0 && (await store.feeds()).length === 1 && (await store.queryEntries({ count: 50 })).entries.length === 5);

const first = await store.pruneEntries({ dropRead: true, maxAgeDays: 30, now: nowSeconds, keep: [id("open")] });
check("the pass forgets the read and the old posts", first.dropped === 2 && first.byRead === 1 && first.byAge === 1, JSON.stringify(first));
const remaining = (await store.queryEntries({ count: 50 })).entries.map((row) => row.key);
check("the star, the open post and the fresh one remain", remaining.includes(id("star")) && remaining.includes(id("open")) && remaining.includes(id("fresh")) && remaining.length === 3, remaining.join(","));
check("a forgotten post's body goes with it", (await store.extraction(id("old"))) === null && (await store.extraction(id("read"))) === null);
check("a kept post's body stays", (await store.extraction(id("star"))) !== null);
check("the forgotten ids are remembered as graves", (await db.getMany("pruned_entries", [id("old"), id("read")])).length === 2);

const repoll = await store.putEntries([
  { feedUrl: FEED, guid: "old", title: "Old", published: nowSeconds - 40 * DAY_SECONDS },
  { feedUrl: FEED, guid: "read", title: "Read", published: nowSeconds - 3600 },
]);
const after = (await store.queryEntries({ count: 50 })).entries.map((row) => row.key);
check("a later poll does not resurrect a forgotten post", !after.includes(id("old")) && !after.includes(id("read")) && after.length === 3, after.join(","));
check("and does not count it as stored or added", repoll.stored === 0 && repoll.added === 0, JSON.stringify(repoll));

// 6. Unsubscribing takes the graves with the feed, so re-subscribing is clean.
await store.unsubscribe(FEED);
await store.subscribe(FEED, { title: "Comic pages" });
const clean = await store.putEntries([{ feedUrl: FEED, guid: "old", title: "Old", published: nowSeconds }]);
check("a feed removed and added again has no graves left", clean.added === 1, JSON.stringify(clean));

// 7. Saved text age in the store and the cache: cleared even well under the
//    byte ceiling, with the open article and the freshly written one kept.
const bodyHtml = "<p>A kept page.</p>";
await store.saveExtraction({ itemId: id("old"), html: bodyHtml });
await store.saveExtraction({ itemId: id("fresh"), html: bodyHtml });
await store.saveExtraction({ itemId: id("star"), html: bodyHtml });
const oldRow = await store.extraction(id("old"));
const starRow = await store.extraction(id("star"));
await db.write([
  { type: "put", table: "extractions", row: { ...oldRow, extracted_at: nowSeconds - 40 * DAY_SECONDS, used_at: nowSeconds - 40 * DAY_SECONDS } },
  { type: "put", table: "extractions", row: { ...starRow, extracted_at: nowSeconds - 40 * DAY_SECONDS, used_at: nowSeconds - 40 * DAY_SECONDS } },
]);
const oldPruned = await store.pruneBodies(24 * 1024 * 1024, { before: nowSeconds - 30 * DAY_SECONDS, keep: [id("fresh")] });
check("picking an age clears old text under the ceiling", oldPruned.dropped === 2 && oldPruned.byAge === 2, JSON.stringify(oldPruned));
check("the fresh body survives", (await store.extraction(id("fresh"))) !== null);
check("the forgotten bodies are gone", (await store.extraction(id("old"))) === null && (await store.extraction(id("star"))) === null);
check("and the posts themselves are untouched by a body clear", (await store.queryEntries({ count: 50 })).entries.some((row) => row.key === id("old")));

const oldAgain = await store.saveExtraction({ itemId: id("old"), html: bodyHtml });
const starAgain = await store.saveExtraction({ itemId: id("star"), html: bodyHtml });
const oldRowAgain = await store.extraction(id("old"));
const starRowAgain = await store.extraction(id("star"));
await db.write([
  { type: "put", table: "extractions", row: { ...oldRowAgain, extracted_at: nowSeconds - 40 * DAY_SECONDS, used_at: nowSeconds - 40 * DAY_SECONDS } },
  { type: "put", table: "extractions", row: { ...starRowAgain, extracted_at: nowSeconds - 40 * DAY_SECONDS, used_at: nowSeconds - 40 * DAY_SECONDS } },
]);
void oldAgain;
void starAgain;
const shown = new Set([id("star")]);
let cleared = null;
let reported = null;
const cache = createBodyCache({
  library: () => store,
  keeping: () => true,
  limit: () => 24 * 1024 * 1024,
  maxAgeDays: () => 30,
  now: () => nowSeconds,
  onScreen: () => shown,
  measured: (usage) => {
    reported = usage;
  },
  cleared: (pruned) => {
    cleared = pruned;
  },
});
await cache.settle();
check("the cache clears old text through its settle pass", cleared !== null && cleared.byAge === 1 && cleared.dropped === 1, JSON.stringify(cleared));
check("the body a pane is showing stays", (await store.extraction(id("star"))) !== null);
check("and the cache reports the two kept bodies", reported !== null && reported.count === 2, JSON.stringify(reported));
shown.clear();
cleared = null;
await cache.settle();
check("once the pane moves on, the next pass clears it", (await store.extraction(id("star"))) === null && cleared !== null && cleared.byAge === 1, JSON.stringify(cleared));

// 8. The refresh seam: a poll after the reader chose "delete after read" forgets
//    the read post, and a feed still listing it does not add it back.
const bdb = new MemoryDatabase();
const bstore = new LocalStore(bdb);
await bstore.subscribe(FEED, { title: "Comic pages" });
await bstore.putEntries([
  { feedUrl: FEED, guid: "read", title: "Read", published: nowSeconds - 3600 },
  { feedUrl: FEED, guid: "old", title: "Old", published: nowSeconds - 40 * DAY_SECONDS },
]);
await bstore.setRead([id("read")], true);
writeEntryRetention({ dropRead: true, maxAgeDays: 30 });
const xml = `<?xml version="1.0"?><rss version="2.0"><channel><title>Comic pages</title>
  <item><guid>read</guid><title>Read</title><pubDate>Sun, 01 Jan 2026 00:00:00 GMT</pubDate></item>
  <item><guid>old</guid><title>Old</title><pubDate>Sun, 01 Jan 2026 00:00:00 GMT</pubDate></item>
</channel></rss>`;
const backend = new LocalBackend(bstore, {
  fetch: async () => ({
    status: 200,
    headers: { get: () => null },
    text: async () => xml,
  }),
});
await backend.fetchNew({ wake: "manual" });
const bleft = (await bstore.queryEntries({ count: 50 })).entries.map((row) => row.key);
check("a refresh applies the read and age rules", !bleft.includes(id("read")) && !bleft.includes(id("old")) && bleft.length === 0, bleft.join(","));
const reRead = await bstore.putEntries([
  { feedUrl: FEED, guid: "read", title: "Read", published: nowSeconds - 3600 },
  { feedUrl: FEED, guid: "old", title: "Old", published: nowSeconds - 40 * DAY_SECONDS },
]);
check("and a feed still listing them cannot restore them", reRead.added === 0 && (await bstore.queryEntries({ count: 50 })).entries.length === 0, JSON.stringify(reRead));
writeEntryRetention({ dropRead: false, maxAgeDays: 0 });

console.log(`${checks - failures}/${checks} checks passed`);
if (failures) process.exit(1);
