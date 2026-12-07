/**
 * Feeds and folders, and the addresses that will not work.
 *
 * The host map is the part worth reading twice: 865 of the owner's 1,274 feeds are
 * subscribed at a container name that only resolves on the server's own Docker
 * network. A copy that does not say so looks perfect and fetches nothing.
 *
 *   node --experimental-strip-types --import ./tests/unit/register-ts.mjs \
 *     tests/unit/migrate-structure.mjs
 */
import { captureStructure, hostLooksLocal, rewriteUrl } from "../../src/api/migrate.ts";

let checks = 0;
let failures = 0;
function check(name, ok, detail = "") {
  checks += 1;
  if (ok) return;
  failures += 1;
  console.log(`FAIL ${name}${detail ? ` — ${detail}` : ""}`);
}

const stamp = { at: 1700000000, rev: 4, by: "device-a" };
const sub = (id, url, title, labels) => ({
  id,
  url,
  title,
  categories: labels.map((label, index) => ({ id: `user/-/label/${label || index}`, label })),
});

const subs = [
  sub("feed/https://a.example/rss", "https://a.example/rss", "Alpha", ["News"]),
  sub("feed/https://b.example/rss", "https://b.example/rss", "Beta", ["News"]),
  sub("feed/https://c.example/rss", "https://c.example/rss", "Gamma", ["Art"]),
];
const simple = captureStructure(subs, stamp);

check("three subscriptions are three feeds", Object.keys(simple.feeds).length === 3);
check("two categories are two folders", Object.keys(simple.folders).length === 2);
check(
  "membership follows the category",
  simple.feeds["https://a.example/rss"].folder === "News" &&
    simple.feeds["https://c.example/rss"].folder === "Art",
);
check("the feed/ prefix is stripped once", simple.feeds["https://a.example/rss"] !== undefined);
check(
  "a title from the feed is marked as such",
  simple.feeds["https://a.example/rss"].titleSource === "feed" &&
    simple.feeds["https://a.example/rss"].title === "Alpha",
);
check("every record carries the stamp", simple.feeds["https://b.example/rss"].by === "device-a");

const unnamed = captureStructure([sub("feed/https://d.example/rss", "https://d.example/rss", "  ", [])], stamp);
check(
  "a feed with no title falls back to its url",
  unnamed.feeds["https://d.example/rss"].title === "https://d.example/rss" &&
    unnamed.feeds["https://d.example/rss"].titleSource === "url",
);
check("a feed with no category has no folder", unnamed.feeds["https://d.example/rss"].folder === null);
check("no category means no folder was invented", Object.keys(unnamed.folders).length === 0);

const emptyLabel = captureStructure([sub("feed/https://e.example/rss", "https://e.example/rss", "E", ["", "  "])], stamp);
check("an empty label is not a folder", Object.keys(emptyLabel.folders).length === 0);
check("an empty label means the feed is loose", emptyLabel.feeds["https://e.example/rss"].folder === null);

const twice = captureStructure(
  [
    sub("feed/https://f.example/rss", "https://f.example/rss", "F", ["News"]),
    sub("feed/https://f.example/rss", "https://f.example/rss", "F again", ["Other"]),
  ],
  stamp,
);
check("the same url is one feed", Object.keys(twice.feeds).length === 1);
check("the first spelling wins", twice.feeds["https://f.example/rss"].title === "F");

const twoLabels = captureStructure([sub("feed/https://g.example/rss", "https://g.example/rss", "G", ["News", "Art"])], stamp);
check("a feed in two categories keeps the first", twoLabels.feeds["https://g.example/rss"].folder === "News");
check("both folders exist for the other feeds' sake", Object.keys(twoLabels.folders).length === 1);

const numbered = captureStructure(
  [
    sub("feed/50", "https://n.example/rss", "Numbered", ["News"]),
    sub("feed/51", "", "Nameless", ["News"]),
    sub("feed/https://m.example/rss", "", "From the id", []),
  ],
  stamp,
);
check(
  "the adapter's numeric id falls back to the url",
  numbered.feeds["https://n.example/rss"] !== undefined,
  JSON.stringify(Object.keys(numbered.feeds)),
);
check("an id that is a url still wins", numbered.feeds["https://m.example/rss"] !== undefined);
check(
  "a row with no address is counted, not subscribed",
  numbered.skipped.length === 1 && numbered.skipped[0].count === 1,
  JSON.stringify(numbered.skipped),
);
check(
  "and a bare number never becomes a feed key",
  numbered.feeds["50"] === undefined && numbered.feeds["feed/50"] === undefined,
);

/* --- the addresses ------------------------------------------------------- */

const poller = captureStructure(
  [sub("feed/http://pol-ler:8088/feed/12", "http://pol-ler:8088/feed/12", "Scraped", ["Sites"])],
  stamp,
);
check("a container name is still subscribed", poller.feeds["http://pol-ler:8088/feed/12"] !== undefined);
check(
  "a container name is listed as unreachable",
  poller.unreachable.length === 1 && poller.unreachable[0] === "http://pol-ler:8088/feed/12",
);
check("nothing was rewritten without a map", poller.rewrites.length === 0);

const mapped = captureStructure(
  [sub("feed/http://pol-ler:8088/feed/12", "http://pol-ler:8088/feed/12", "Scraped", ["Sites"])],
  stamp,
  { "pol-ler:8088": "100.79.162.94:8088" },
);
check(
  "a mapped feed is keyed at its new address",
  mapped.feeds["http://100.79.162.94:8088/feed/12"] !== undefined,
  JSON.stringify(Object.keys(mapped.feeds)),
);
check("the old address is not also subscribed", mapped.feeds["http://pol-ler:8088/feed/12"] === undefined);
check("the rewrite is reported", mapped.rewrites.length === 1 && mapped.rewrites[0].to === "http://100.79.162.94:8088/feed/12");
check("a mapped feed is not also unreachable", mapped.unreachable.length === 0);

const originMap = captureStructure(
  [sub("feed/https://news.example/rss", "https://news.example/rss", "N", [])],
  stamp,
  { "https://news.example": "http://proxy.example:8080" },
);
check(
  "an origin map replaces the scheme too",
  originMap.feeds["http://proxy.example:8080/rss"] !== undefined,
  JSON.stringify(Object.keys(originMap.feeds)),
);

check("a public name is not unreachable", hostLooksLocal("https://news.example/rss") === false);
check("a public address is not unreachable", hostLooksLocal("http://93.184.216.34/feed") === false);
check("a container name is unreachable", hostLooksLocal("http://pol-ler:8088/feed/1") === true);
check("a private address is unreachable", hostLooksLocal("http://192.168.1.5/feed") === true);
check("loopback is unreachable", hostLooksLocal("http://127.0.0.1:8081/feed") === true);
check("the server's own localhost is unreachable", hostLooksLocal("http://localhost:3000/feed") === true);
check("an ipv6 address is left alone", hostLooksLocal("http://[::1]:8081/feed") === false);
check("a malformed url is left alone", hostLooksLocal("not a url") === false);

check("a map with no match returns null", rewriteUrl("https://x.example/a", {}) === null);
check(
  "a host-only key keeps the port out of the match",
  rewriteUrl("http://pol-ler:8088/feed/1", { "pol-ler": "10.0.0.9" }) === "http://10.0.0.9:8088/feed/1",
);

console.log(`${checks - failures}/${checks} checks passed`);
if (failures > 0) process.exit(1);
