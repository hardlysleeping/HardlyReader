/**
 * The first pass over a library that a copy just filled.
 *
 * A copy subscribes 1,274 feeds and stores none of their articles. At the ordinary
 * six-per-wake cap one pass is 213 wakes — nine days — so the copy needs a way to
 * say "every feed, once, now" without making the ordinary wake faster, which is
 * what the cap and the due times exist to prevent.
 *
 *   node --experimental-strip-types --import ./tests/unit/register-ts.mjs \
 *     tests/unit/migrate-crawl.mjs
 */
import { LocalStore } from "../../src/api/local/store.ts";
import { MemoryDatabase } from "../../src/api/local/memory-db.ts";
import { REFRESH_POLICY, everyFeed, importCrawl, refreshDueFeeds } from "../../src/api/local/refresh.ts";

let checks = 0;
let failures = 0;
function check(name, ok, detail = "") {
  checks += 1;
  if (ok) return;
  failures += 1;
  console.log(`FAIL ${name}${detail ? ` — ${detail}` : ""}`);
}

const FEED = (n) => `https://site${String(n).padStart(2, "0")}.example/rss`;

function feedXml(n) {
  return `<?xml version="1.0"?><rss version="2.0"><channel><title>S${n}</title>
  <item><title>post ${n}</title><link>https://site${n}.example/1</link><guid>g${n}</guid></item>
  </channel></rss>`;
}

function response(status, body = "", headers = {}) {
  const map = new Map(Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value]));
  return { status, headers: { get: (name) => map.get(name.toLowerCase()) ?? null }, text: async () => body };
}

async function storeWith(count) {
  const store = new LocalStore(new MemoryDatabase());
  for (let n = 1; n <= count; n += 1) await store.subscribe(FEED(n), { title: `S${n}` });
  return store;
}

/** A fetcher that answers every site with a one-item feed and counts what is in flight. */
function fetcher(options = {}) {
  let inFlight = 0;
  let peak = 0;
  const calls = [];
  const fn = async (url) => {
    calls.push(url);
    inFlight += 1;
    peak = Math.max(peak, inFlight);
    await new Promise((resolve) => setTimeout(resolve, options.delayMs ?? 1));
    inFlight -= 1;
    if (options.fail?.includes(url)) throw new Error("this site is down");
    const n = Number(/\d+/.exec(url)[0]);
    return response(200, feedXml(n));
  };
  fn.calls = calls;
  fn.peak = () => peak;
  return fn;
}

/* --- the cap is what the crawl is for ------------------------------------ */

const six = await storeWith(6);
const ordinary = await refreshDueFeeds({ store: six, fetch: fetcher(), now: 1000 });
check("an ordinary wake takes at most the six the policy allows", ordinary.attempted <= REFRESH_POLICY.maxFeedsPerWake);

const twenty = await storeWith(20);
const crawl = await importCrawl({ store: twenty, fetch: fetcher(), now: 1000 });
check("a crawl visits every feed", crawl.attempted === 20, String(crawl.attempted));
check("a crawl reports the whole library as due", crawl.due === 20, String(crawl.due));
check("a crawl is a wake by name", crawl.wake === "manual");
check("a crawl stores what it fetched", crawl.added === 20, String(crawl.added));

/* --- politeness survives the crawl -------------------------------------- */

const polite = fetcher({ delayMs: 4 });
await importCrawl({ store: await storeWith(30), fetch: polite, now: 1000, concurrency: 4 });
check("no more than four requests are in flight", polite.peak() <= 4, String(polite.peak()));
check("and it does use more than one", polite.peak() > 1, String(polite.peak()));

const impolite = fetcher({ delayMs: 1 });
await importCrawl({ store: await storeWith(20), fetch: impolite, now: 1000, concurrency: 999 });
check("a caller cannot ask for more than the pool allows", impolite.peak() <= 8, String(impolite.peak()));

/* --- one dead site is one line ----------------------------------------- */

const half = fetcher({ fail: [FEED(3), FEED(11)] });
const mixed = await importCrawl({ store: await storeWith(20), fetch: half, now: 1000 });
check("two failures do not stop the pass", mixed.attempted === 20, String(mixed.attempted));
check("both are reported with their address", mixed.failures.length === 2, JSON.stringify(mixed.failures));
check("the other eighteen are stored", mixed.added === 18, String(mixed.added));

/* --- a stopped crawl stops --------------------------------------------- */

const stop = new AbortController();
const slow = fetcher({ delayMs: 5 });
const running = importCrawl({
  store: await storeWith(40),
  fetch: slow,
  now: 1000,
  concurrency: 1,
  signal: stop.signal,
});
setTimeout(() => stop.abort(), 12);
const stopped = await running;
check("a stopped crawl says so", stopped.aborted === true, String(stopped.aborted));
check("a stopped crawl did not visit everything", stopped.attempted < 40, String(stopped.attempted));

/* --- every feed, in a stable order ------------------------------------- */

const rows = [{ key: "https://b.example" }, { key: "https://a.example" }];
check("everyFeed does not sort by due time", everyFeed(rows)[0].key === "https://a.example");
check("everyFeed keeps every row", everyFeed(rows).length === 2);

console.log(`${checks - failures}/${checks} checks passed`);
if (failures > 0) process.exit(1);
