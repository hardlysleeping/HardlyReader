/**
 * The shape of a copy, before any of it is written.
 *
 * These are the promises the rest of the migration is built on: three tiers and
 * no boolean, an honest list of what a copy cannot bring, and a description line
 * that says the feed count rather than "complete".
 *
 *   node --experimental-strip-types --import ./tests/unit/register-ts.mjs \
 *     tests/unit/migrate-contract.mjs
 */
import * as migrate from "../../src/api/migrate.ts";

let checks = 0;
let failures = 0;
function check(name, ok, detail = "") {
  checks += 1;
  if (ok) return;
  failures += 1;
  console.log(`FAIL ${name}${detail ? ` — ${detail}` : ""}`);
}

const plan = {
  feedsToAdd: ["https://a.example/feed"],
  feedsKnown: 2,
  foldersToAdd: ["News"],
  rewrites: [],
  unreachable: [],
  marksLanded: 0,
  marksSkipped: 0,
  warnings: [],
};

check("three tiers, and none of them is 'everything'", migrate.MIGRATION_TIERS.join() === "structure,stars,content");
check(
  "the tiers are the ones the panel offers",
  migrate.MIGRATION_TIERS.every((tier) => typeof tier === "string"),
);

check("four things a copy cannot bring", migrate.MIGRATION_UNSUPPORTED.length === 4);
check(
  "the unsupported list names history",
  migrate.MIGRATION_UNSUPPORTED.some((line) => /history/i.test(line)),
);
check(
  "the unsupported list names read marks",
  migrate.MIGRATION_UNSUPPORTED.some((line) => /read marks/i.test(line)),
);

check(
  "the line says feeds and folders",
  /1 feed,/.test(migrate.describeMigration(plan)) && /1 folder/.test(migrate.describeMigration(plan)),
  migrate.describeMigration(plan),
);
check(
  "the line says what is already here",
  /2 already here/.test(migrate.describeMigration(plan)),
  migrate.describeMigration(plan),
);
check(
  "the line counts the unreachable feeds as a warning",
  /need an address on this network/.test(
    migrate.describeMigration({ ...plan, unreachable: ["http://pol-ler:8088/feed/1"] }),
  ),
);
check(
  "an unreachable list of one reads as singular",
  /1 feed need/.test(migrate.describeMigration({ ...plan, unreachable: ["http://pol-ler:8088/feed/1"] })),
);
check(
  "five thousand feeds do not say '5 feeds'",
  /5000 feeds/.test(
    migrate.describeMigration({ ...plan, feedsToAdd: Array.from({ length: 5000 }, (_, i) => `u${i}`) }),
  ),
);

const empty = migrate.emptyCapture("device-a", 1700000000);
check("an empty capture is a valid document", empty.snapshot.version > 0 || empty.snapshot.version === 0);
check("an empty capture holds no feeds", Object.keys(empty.snapshot.feeds).length === 0);
check("an empty capture says nothing about the arrangement", empty.snapshot.sidebar === null);
check("an empty capture has no adapter", empty.source.adapter === false);
check("an empty capture has no indent", empty.source.indentPx === null);
check("an empty capture has empty preferences", Object.keys(empty.snapshot.prefs.entries).length === 0);

console.log(`${checks - failures}/${checks} checks passed`);
if (failures > 0) process.exit(1);
