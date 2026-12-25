/**
 * Sources: feeds grouped by the site they come from.
 */
import { strict as assert } from "node:assert";
import {
  groupSources,
  feedHost,
  sourceOfFeed,
  feedsOfSource,
  sourceStreamId,
  isSourceStream,
  sourceKeyOfStream,
} from "../../src/lib/sources.ts";

const feed = (id, title, url, htmlUrl) => ({
  id,
  title,
  url,
  htmlUrl,
  categories: [],
});

// The publisher's site is the source, not an aggregator that serves the feed.
assert.equal(feedHost(feed("feed/1", "A", "http://pol-ler:8088/site?site=famousboard.com")), "famousboard.com");
assert.equal(
  feedHost(feed("feed/2", "B", "https://news.example.com/rss", "https://www.news.example.com/")),
  "news.example.com",
);
assert.equal(feedHost(feed("feed/3", "C", "https://unknown.internal/rss")), "unknown.internal");
assert.equal(feedHost(feed("feed/4", "D", "feed/4")), null);

// Hosts collapse to the registrable site and a readable label.
assert.deepEqual(sourceOfFeed(feed("feed/1", "A", "https://famousboard.com/rss")), {
  key: "famousboard.com",
  label: "famousboard",
});

// Feeds without a usable site land together under Other.
assert.equal(sourceOfFeed(feed("feed/5", "E", "feed/5")).key, "other");

const feeds = [
  feed("feed/1", "Zeta", "https://famousboard.com/z.xml"),
  feed("feed/2", "Alpha", "https://famousboard.com/a.xml"),
  feed("feed/3", "Beta", "https://famousboard.com/b.xml"),
  feed("feed/4", "News", "https://news.example.com/rss"),
  feed("feed/5", "News 2", "https://www.news.example.com/rss"),
  feed("feed/6", "Duplicate", "https://famousboard.com/a.xml"),
  feed("feed/7", "Mystery", "feed/7"),
];

const counts = new Map([
  ["feed/1", 4],
  ["feed/2", 12],
  ["feed/6", 12],
  ["feed/3", 7],
  ["feed/4", 1],
  ["feed/5", 9],
]);

const groups = groupSources(feeds, (f) => counts.get(f.id) ?? 0);
assert.deepEqual(
  groups.map((g) => g.label),
  ["famousboard", "example", "Other"],
);
assert.deepEqual(
  groups[0].feeds.map((f) => f.id),
  ["feed/2", "feed/6", "feed/3", "feed/1"],
);
assert.equal(groups[1].feeds.length, 2);

// A source is ordered by its feed count, not by any article count.
const many = groupSources([
  feed("feed/1", "A", "https://small.test/rss"),
  feed("feed/2", "B", "https://big.test/1"),
  feed("feed/3", "C", "https://big.test/2"),
  feed("feed/4", "D", "https://big.test/3"),
]);
assert.deepEqual(many.map((g) => g.label), ["big", "small"]);

const stream = sourceStreamId(groups[0]);
assert.equal(stream, "source:famousboard.com");
assert.equal(isSourceStream(stream), true);
assert.equal(isSourceStream("feed/1"), false);
assert.equal(sourceKeyOfStream(stream), "famousboard.com");
assert.deepEqual(feedsOfSource(feeds, stream).map((f) => f.id), ["feed/1", "feed/2", "feed/3", "feed/6"]);

console.log("sources: all checks passed");
