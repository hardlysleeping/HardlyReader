/**
 * The preview, against a library that may already hold some of it.
 *
 *   node --experimental-strip-types --import ./tests/unit/register-ts.mjs \
 *     tests/unit/migrate-plan.mjs
 */
import { captureStructure, emptyCapture, planMigration } from "../../src/api/migrate.ts";
import { emptySnapshot } from "../../src/api/local/sync.ts";

let checks = 0;
let failures = 0;
function check(name, ok, detail = "") {
  checks += 1;
  if (ok) return;
  failures += 1;
  console.log(`FAIL ${name}${detail ? ` — ${detail}` : ""}`);
}

const stamp = { at: 1, rev: 0, by: "device-a" };
const sub = (url, title = "t", labels = ["News"]) => ({
  id: `feed/${url}`,
  url,
  title,
  categories: labels.map((label) => ({ id: `user/-/label/${label}`, label })),
});

const captureOf = (subs, hostMap = {}) => {
  const structure = captureStructure(subs, stamp, hostMap);
  const capture = emptyCapture("device-a", 1);
  capture.snapshot.feeds = structure.feeds;
  capture.snapshot.folders = structure.folders;
  capture.source.feeds = Object.keys(structure.feeds).length;
  capture.source.folders = Object.keys(structure.folders).length;
  capture.source.adapter = false;
  capture.source.feedsFrom = "greader";
  capture.rewrites = structure.rewrites;
  capture.unreachable = structure.unreachable;
  return capture;
};

const local = emptySnapshot("device-a", 1);
const fresh = planMigration(captureOf([sub("https://a.example/rss"), sub("https://b.example/rss")]), local);
check("an empty library takes every feed", fresh.feedsToAdd.length === 2);
check("nothing is known yet", fresh.feedsKnown === 0);
check("a folder is proposed", fresh.foldersToAdd.join() === "News");
check("an empty library has no conflicts to warn about", fresh.warnings.some((w) => /no HardlyReader adapter/.test(w)));

const held = emptySnapshot("device-a", 1);
held.feeds["https://a.example/rss"] = {
  title: "A",
  titleSource: "feed",
  folder: "Old",
  addedAt: 5,
  removed: false,
  at: 5,
  rev: 1,
  by: "device-a",
};
const second = planMigration(captureOf([sub("https://a.example/rss"), sub("https://b.example/rss")]), held);
check("a feed already here is not proposed again", second.feedsToAdd.join() === "https://b.example/rss");
check("and is counted as known", second.feedsKnown === 1);

const tomb = emptySnapshot("device-a", 1);
tomb.feeds["https://a.example/rss"] = { ...held.feeds["https://a.example/rss"], removed: true };
const third = planMigration(captureOf([sub("https://a.example/rss")]), tomb);
check("a removed feed is proposed again", third.feedsToAdd.length === 1);

const knownFolder = emptySnapshot("device-a", 1);
knownFolder.folders.News = { createdAt: 3, removed: false, at: 3, rev: 1, by: "device-a" };
check(
  "a folder already here is not proposed again",
  planMigration(captureOf([sub("https://c.example/rss")]), knownFolder).foldersToAdd.length === 0,
);

const unreachable = planMigration(captureOf([sub("http://pol-ler:8088/feed/1", "P", ["Sites"])]), local);
check("an unreachable feed is still proposed", unreachable.feedsToAdd.length === 1);
check(
  "and is warned about in words",
  unreachable.warnings.some((w) => /only the server can reach/.test(w)),
  JSON.stringify(unreachable.warnings),
);

const rewritten = planMigration(
  captureOf([sub("http://pol-ler:8088/feed/1", "P", ["Sites"])], { "pol-ler:8088": "100.79.162.94:8088" }),
  local,
);
check("a rewritten feed is proposed at its new address", rewritten.feedsToAdd.join().includes("100.79.162.94"));
check("and the preview says the address changed", rewritten.warnings.some((w) => /different address/.test(w)));

const withStars = captureOf([sub("https://d.example/rss")]);
withStars.source.stars = 412;
withStars.source.adapter = true;
const starred = planMigration(withStars, local);
check("stars are carried into the plan", starred.stars === 412);
check(
  "the star warning says they are counted, not invented",
  starred.warnings.some((w) => /skipped and counted/.test(w)),
);

const withSkips = captureOf([sub("https://e.example/rss")]);
withSkips.source.adapter = true;
withSkips.source.feedsFrom = "adapter";
withSkips.skipped.push({ reason: "feed positions this library has no row for", count: 3 });
const skippedPlan = planMigration(withSkips, local);
check(
  "a skip becomes a sentence with its count",
  skippedPlan.warnings.some((w) => /3 feed positions this library has no row for will not be carried/.test(w)),
  JSON.stringify(skippedPlan.warnings),
);
check("an adapter means no adapter warning", !skippedPlan.warnings.some((w) => /no HardlyReader adapter/.test(w)));

console.log(`${checks - failures}/${checks} checks passed`);
if (failures > 0) process.exit(1);
