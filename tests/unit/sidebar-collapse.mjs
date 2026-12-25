/**
 * Inline collapse: collapsing an unfolded feed or category returns the tree to
 * the row that opened it, not to the offset the tree happened to be scrolled to
 * before it opened (often 0, which threw the reader above the category they had
 * just collapsed).
 *
 *   node --experimental-strip-types --import ./tests/unit/register-ts.mjs \
 *     tests/unit/sidebar-collapse.mjs
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const sidebar = readFileSync(join(root, "src/components/Sidebar.svelte"), "utf8");

let checks = 0;
let failures = 0;
function check(name, ok, detail = "") {
  checks += 1;
  let passed = false;
  try {
    passed = typeof ok === "function" ? ok() : ok;
  } catch (error) {
    detail = detail || String(error);
  }
  if (!passed) {
    failures += 1;
    console.log(`FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

const start = sidebar.indexOf("async function collapseInline()");
const end = sidebar.indexOf("\n  }\n", start);
const fn = start < 0 ? "" : sidebar.slice(start, end + 4);

check("collapseInline exists", fn.length > 0);
check("it clears the unfolded row and waits for the DOM", () =>
  fn.indexOf("reader.setExpandedFeed(null)") >= 0 &&
  fn.indexOf("reader.setExpandedFeed(null)") < fn.indexOf("await tick()"),
);
check("it resets the pin and consumes the saved pre-open offset", () =>
  /pinnedAt = 0;/.test(fn) && /const saved = treeBeforeUnfold;/.test(fn) && /treeBeforeUnfold = null;/.test(fn),
);
check("it looks up the collapsed row after the posts are gone", () => {
  const tick = fn.indexOf("await tick()");
  const lookup = fn.indexOf("const row = unfoldedRow(id)");
  return tick >= 0 && lookup > tick;
});
check("with the row present it anchors to the row offset", () =>
  /row\.getBoundingClientRect\(\)\.top - feedTree\.getBoundingClientRect\(\)\.top \+ feedTree\.scrollTop/.test(fn) &&
  /feedTree\.scrollTo\(\{ top: Math\.max\(0, offset - 8\) \}\)/.test(fn),
);
check("the row anchor is preferred over the saved offset", () => {
  const fallback = fn.indexOf("if (row === null)");
  const anchor = fn.indexOf("const offset =");
  return fallback >= 0 && anchor > fallback;
});
check("with no row it falls back to the saved pre-open offset", () =>
  /if \(row === null\) \{[\s\S]*?if \(saved !== null\) feedTree\.scrollTo\(\{ top: Math\.max\(0, saved\) \}\)/.test(fn),
);

console.log(`${checks - failures}/${checks} checks passed`);
if (failures > 0) process.exit(1);
