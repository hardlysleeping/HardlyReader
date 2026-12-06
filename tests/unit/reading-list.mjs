/**
 * The reading list's order and identity.
 *
 *   node --experimental-strip-types --import ./tests/unit/register-ts.mjs \
 *     tests/unit/reading-list.mjs
 *
 * The reader's own filtering (which feeds are showing) lives on `ReaderState` and
 * is exercised through the sidebar's behaviour; this is the half that can be
 * decided without a server: a post's identity and the order rows are drawn in.
 */

import { postKey, readingListOrder } from "../../src/lib/reading-list.ts";

let checks = 0;
let failures = 0;

function check(name, ok, detail = "") {
  checks += 1;
  if (!ok) {
    failures += 1;
    console.log(`FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

const post = (id, over = {}) => ({
  id,
  title: over.title ?? `Post ${id}`,
  published: over.published ?? 1_700_000_000,
  ...over,
});

// ------------------------------------------------------------------ identity --

check(
  "a canonical address is the identity",
  postKey(post("hr:a1/x", { canonical: [{ href: "https://example.com/a" }] })) ===
    "link:https://example.com/a",
);
check(
  "alternate stands in when there is no canonical",
  postKey(post("hr:a1/x", { alternate: [{ href: "https://example.com/b" }] })) ===
    "link:https://example.com/b",
);
check(
  "canonical wins over alternate",
  postKey(
    post("hr:a1/x", {
      canonical: [{ href: "https://example.com/canonical" }],
      alternate: [{ href: "https://example.com/other" }],
    }),
  ) === "link:https://example.com/canonical",
);
check(
  "surrounding space does not make a second post",
  postKey(post("hr:a1/x", { canonical: [{ href: "  https://example.com/a  " }] })) ===
    "link:https://example.com/a",
);
check("a post with no address still says who it is", postKey(post("hr:a1/x", { title: "Same", published: 12 })) === "title:same@12000");
check("a post with neither address nor title is left alone", postKey(post("hr:a1/x", { title: "" })) === null);

// -------------------------------------------------------------------- dedupe --

const twoAccounts = [
  post("hr:a1/item-1", { canonical: [{ href: "https://example.com/story" }], published: 30 }),
  post("hr:b2/item-9", { canonical: [{ href: "https://example.com/story" }], published: 30 }),
];
check("the same link from two accounts is one row", readingListOrder(twoAccounts).length === 1);

const fromFeedAndCategory = [
  post("hr:a1/item-1", { alternate: [{ href: "https://example.com/x" }] }),
  post("hr:a1/item-1", { alternate: [{ href: "https://example.com/x" }] }),
];
check("the same post fetched twice is one row", readingListOrder(fromFeedAndCategory).length === 1);

const noLinks = [
  post("a", { title: "Untitled note", published: 10 }),
  post("b", { title: "Untitled note", published: 10 }),
  post("c", { title: "Untitled note", published: 11 }),
];
check("untitled rows at the same time collapse", readingListOrder(noLinks).length === 2);

const distinct = [
  post("a", { title: "One", published: 5 }),
  post("b", { title: "Two", published: 5 }),
];
check("different titles stay two rows", readingListOrder(distinct).length === 2);

// --------------------------------------------------------------------- order --

const merged = [
  post("hr:a1/1", { published: 10 }),
  post("hr:b2/2", { published: 40 }),
  post("hr:a1/3", { published: 25 }),
];
check(
  "newest first across accounts",
  readingListOrder(merged).map((item) => item.id).join(",") === "hr:b2/2,hr:a1/3,hr:a1/1",
);

const usec = [
  post("old", { published: 999 }),
  post("new", { published: 1, timestampUsec: "5000000000" }),
];
check(
  "timestampUsec decides when it is present",
  readingListOrder(usec).map((item) => item.id).join(",") === "new,old",
);

const tied = [post("b", { published: 5 }), post("a", { published: 5 })];
check(
  "a tie breaks on the id, never on arrival order",
  readingListOrder(tied).map((item) => item.id).join(",") === "a,b",
);

// The input is not mutated: the reader hands it its own page.
const page = [post("first", { published: 1 }), post("second", { published: 2 })];
const before = page.map((item) => item.id).join(",");
readingListOrder(page);
check("the page keeps its own order", page.map((item) => item.id).join(",") === before);

check("an empty page is an empty list", readingListOrder([]).length === 0);

if (failures > 0) {
  console.log(`\n${failures} of ${checks} checks failed`);
  process.exit(1);
}
console.log(`reading-list: ${checks} checks passed`);