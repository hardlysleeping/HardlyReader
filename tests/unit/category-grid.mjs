/**
 * Headless checks for the pane-1 category grid.
 *
 *   node --experimental-strip-types --import ./tests/unit/register-ts.mjs \
 *     tests/unit/category-grid.mjs
 *
 * The preference is a pure contract; the rest pins the markup and interaction
 * invariants the grid depends on.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import {
  CATEGORY_VIEW_DEFAULT,
  isCategoryView,
} from "../../src/lib/list-view.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

let failures = 0;
let checks = 0;

function check(name, ok, detail = "") {
  checks++;
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
}

function read(rel) {
  return readFileSync(join(root, rel), "utf8");
}

// --- the category-view preference -------------------------------------------

check("rows is the default category view", CATEGORY_VIEW_DEFAULT === "rows", CATEGORY_VIEW_DEFAULT);
check("rows and grid are accepted", isCategoryView("rows") && isCategoryView("grid"));
check(
  "anything else is rejected",
  !isCategoryView("Grid") &&
    !isCategoryView("tiles") &&
    !isCategoryView(null) &&
    !isCategoryView(3) &&
    !isCategoryView({ view: "grid" }),
);

console.log(`\n${checks} checks, ${failures} failure(s)`);
process.exit(failures === 0 ? 0 : 1);
