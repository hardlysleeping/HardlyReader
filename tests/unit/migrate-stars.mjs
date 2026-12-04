/**
 * The reading list, and the honesty about what a star can land on.
 *
 * Only the starred register is written: read is this device's own business, and a
 * read mark for an article it has not fetched has nothing to land on. What a star
 * does when its article is missing is `marksSkipped`'s job, in the merge.
 *
 *   node --experimental-strip-types --import ./tests/unit/register-ts.mjs \
 *     tests/unit/migrate-stars.mjs
 */
import { captureStars } from "../../src/api/migrate.ts";
import { isStarred, STATE_STARRED } from "../../src/api/freshrss.ts";

let checks = 0;
let failures = 0;
function check(name, ok, detail = "") {
  checks += 1;
  if (ok) return;
  failures += 1;
  console.log(`FAIL ${name}${detail ? ` — ${detail}` : ""}`);
}

const stamp = { at: 1700000900, rev: 2, by: "device-a" };
const item = (id, categories = []) => ({ id, title: id, categories });

const marks = captureStars(
  [item("tag:example/1", [STATE_STARRED]), item("tag:example/2"), item("tag:example/3", [STATE_STARRED])],
  stamp,
  isStarred,
);
check("only starred articles are marks", Object.keys(marks).length === 2);
check("the unstarred one is absent", marks["tag:example/2"] === undefined);
check("a star is set", marks["tag:example/1"].starred === true);
check("a star is not a read", marks["tag:example/1"].read === false && marks["tag:example/1"].readAt === 0);
check("the star carries the stamp", marks["tag:example/1"].by === "device-a" && marks["tag:example/1"].rev === 2);
check("the star carries when it was seen", marks["tag:example/1"].starredAt === 1700000900);

const twoPages = captureStars(
  [item("tag:example/1", [STATE_STARRED]), item("tag:example/2", [STATE_STARRED]), item("tag:example/2", [STATE_STARRED])],
  stamp,
  isStarred,
);
check("a repeated boundary article is one mark", Object.keys(twoPages).length === 2);

const blank = captureStars([item(""), item("   ", [STATE_STARRED]), item("tag:example/9", [STATE_STARRED])], stamp, isStarred);
check("an article with no id is not a mark", Object.keys(blank).length === 1);

check("nothing starred is an empty document, not a missing one", Object.keys(captureStars([], stamp, isStarred)).length === 0);

console.log(`${checks - failures}/${checks} checks passed`);
if (failures > 0) process.exit(1);
