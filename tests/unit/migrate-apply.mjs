/**
 * A copy end to end, against a fake server and a real store.
 *
 * The store is the real `LocalStore` on the memory database, because the point of
 * this suite is that the existing merge engine accepts a captured document — a
 * fake store would prove only that my fake agrees with my fake.
 *
 * Two claims matter most: the second run changes nothing (a copy claims nothing,
 * so it cannot re-win an argument it already lost), and a star for an article the
 * library does not hold is counted as skipped rather than invented.
 *
 *   node --experimental-strip-types --import ./tests/unit/register-ts.mjs \
 *     tests/unit/migrate-apply.mjs
 */
import { migrateFromServer } from "../../src/api/migrate-source.ts";
import { LocalStore } from "../../src/api/local/store.ts";
import { MemoryDatabase } from "../../src/api/local/memory-db.ts";
import { emptyPrefs } from "../../src/lib/prefs-sync.ts";

let checks = 0;
let failures = 0;
function check(name, ok, detail = "") {
  checks += 1;
  if (ok) return;
  failures += 1;
  console.log(`FAIL ${name}${detail ? ` — ${detail}` : ""}`);
}

const session = {
  serverUrl: "https://fresh.example",
  email: "reader",
  authToken: "token",
  apiPath: "/api/greader.php",
};

const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
const notFound = () => new Response(JSON.stringify({ error: { code: "route_not_found" } }), { status: 404 });

const subs = [
  {
    id: "feed/https://a.example/rss",
    url: "https://a.example/rss",
    title: "Alpha",
    categories: [{ id: "user/-/label/News", label: "News" }],
  },
  {
    id: "feed/https://b.example/rss",
    url: "https://b.example/rss",
    title: "Beta",
    categories: [{ id: "user/-/label/News", label: "News" }],
  },
];

const starItem = (id) => ({ id, title: id, categories: ["user/-/state/com.google/starred"] });

const requests = [];
function fakeServer(pages = [[starItem("tag:example/1"), starItem("tag:example/2")]]) {
  return async (input) => {
    const url = String(input);
    requests.push(url);
    if (url.includes("/subscription/list")) return json({ subscriptions: subs });
    if (url.includes("/state/com.google/starred")) {
      const page = requests.filter((u) => u.includes("/state/com.google/starred")).length - 1;
      const items = pages[page] ?? [];
      const continuation = page + 1 < pages.length ? `c${page + 1}` : undefined;
      return json({ id: "user/-/state/com.google/starred", items, ...(continuation ? { continuation } : {}) });
    }
    if (url.includes("/unread-count")) return json({ unreadcounts: [] });
    return notFound();
  };
}

const prefs = () => ({ local: emptyPrefs(), adopt: () => {} });

async function run(transport, store) {
  return migrateFromServer({
    session,
    transport,
    tier: "stars",
    hostMap: {},
    store,
    prefs: prefs(),
    device: "device-test",
  });
}

/* --- the first copy ------------------------------------------------------ */

const store = new LocalStore(new MemoryDatabase());
const first = await run(fakeServer(), store);

check("the plan proposes both feeds", first.plan.feedsToAdd.length === 2, JSON.stringify(first.plan.feedsToAdd));
check("both feeds landed", first.applied.feedsAdded.length === 2, JSON.stringify(first.applied.feedsAdded));
check("the folder landed", first.applied.foldersAdded.join() === "News", JSON.stringify(first.applied.foldersAdded));
check("the server said nothing about the arrangement", first.capture.snapshot.sidebar === null);
check("a server without an adapter is reported as such", first.capture.source.adapter === false);
check(
  "and the preview says only feeds and folders travel",
  first.plan.warnings.some((w) => /no HardlyReader adapter/.test(w)),
);
check("the store really holds the feeds", (await store.feeds()).length === 2);

check("both stars were read", first.capture.source.stars === 2);
check("no star could land, because no article is here", first.applied.marksApplied === 0);
check("and both are counted as skipped", first.applied.marksSkipped === 2, String(first.applied.marksSkipped));

/* --- nothing was written to the server ---------------------------------- */

const writes = requests.filter((url) => /edit-tag|subscription\/edit|subscription\/quickadd|unread-count\?/.test(url));
check("no write route was called", writes.length === 0, JSON.stringify(writes));

/* --- the second copy changes nothing ------------------------------------ */

requests.length = 0;
const second = await run(fakeServer(), store);
check("a second copy adds no feeds", second.applied.feedsAdded.length === 0, JSON.stringify(second.applied.feedsAdded));
check("a second copy adds no folders", second.applied.foldersAdded.length === 0);
check("a second copy knows both feeds", second.plan.feedsKnown === 2);
check("and proposes none", second.plan.feedsToAdd.length === 0);

/* --- the starred walk --------------------------------------------------- */

requests.length = 0;
const paged = await run(fakeServer([[starItem("tag:example/1")], [starItem("tag:example/1"), starItem("tag:example/2")]]), new LocalStore(new MemoryDatabase()));
check(
  "a paged walk asks for the next continuation",
  requests.some((url) => /c=/.test(url)),
  JSON.stringify(requests),
);
check("a repeated boundary article is one star", paged.capture.source.stars === 2, String(paged.capture.source.stars));

console.log(`${checks - failures}/${checks} checks passed`);
if (failures > 0) process.exit(1);
