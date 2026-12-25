/**
 * The reverse-chronological toggle in the posts bar.
 *
 *   node --experimental-strip-types --import ./tests/unit/register-ts.mjs \
 *     tests/unit/reverse-order.mjs
 *
 * The list opens newest-first; one button at the right of the filters reverses
 * the loaded posts without touching the cached stream, and the choice is saved
 * beside the rest of the reading settings.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { compileModule } from "svelte/compiler";
import ts from "typescript";

import { settingsKey } from "../../src/lib/settings-scope.ts";

const ROOT = new URL("../../", import.meta.url).pathname;
const GEN_DIR = join(ROOT, `tests/unit/.gen-${process.pid}`);
const ROOT_PATH = join(ROOT, "src");
const read = (path) => readFileSync(join(ROOT_PATH, path), "utf8");

let failures = 0;
let checks = 0;
function check(name, ok, detail = "") {
  checks += 1;
  if (!ok) {
    failures += 1;
    console.log(`FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
}
function absolute(relativePath) {
  return pathToFileURL(join(ROOT, relativePath)).href;
}

function buildReadingModule() {
  const source = read("state/reading.svelte.ts");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    fileName: "reading.svelte.ts",
  });
  const compiled = compileModule(outputText, { generate: "client", filename: "reading.svelte.ts" });
  const code = compiled.js.code
    .replaceAll('"../lib/article-filter"', JSON.stringify(absolute("src/lib/article-filter.ts")))
    .replaceAll('"../lib/list-view"', JSON.stringify(absolute("src/lib/list-view.ts")))
    .replaceAll('"../lib/extract"', JSON.stringify(absolute("src/lib/extract.ts")))
    .replaceAll('"../lib/dwell"', JSON.stringify(absolute("src/lib/dwell.ts")))
    .replaceAll('"../lib/scroll-advance"', JSON.stringify(absolute("src/lib/scroll-advance.ts")))
    .replaceAll('"../lib/reading-layout"', JSON.stringify(absolute("src/lib/reading-layout.ts")))
    .replaceAll('"../lib/settings-scope"', JSON.stringify(absolute("src/lib/settings-scope.ts")));
  mkdirSync(GEN_DIR, { recursive: true });
  const out = join(GEN_DIR, "reading.mjs");
  writeFileSync(out, code);
  return pathToFileURL(out).href;
}

const list = read("components/ArticleList.svelte");
const readerState = read("state/reader.svelte.ts");

// --- the control -------------------------------------------------------------
check(
  "the sort button sits after the star filter",
  (() => {
    const filters = list.indexOf('<div class="filters"');
    const end = list.indexOf("</div>", list.indexOf('aria-label={`Favourite filter', filters));
    const star = list.indexOf('class:on={reading.starFilter !== "off"}', filters);
    const sort = list.indexOf('class="filter sort"', filters);
    return filters >= 0 && star > filters && sort > star && end > sort;
  })(),
  "the toggle belongs to the same group, at its right end",
);
check(
  "one press flips the stored order",
  /onclick=\{\(\) => reading\.toggleReverseOrder\(\)\}/.test(list),
);
check(
  "the control says which way the list reads",
  /aria-label=\{reading\.reverseOrder\s*\?\s*"Showing oldest posts first"\s*:\s*"Showing newest posts first"\}/.test(list) &&
    /aria-pressed=\{reading\.reverseOrder\}/.test(list),
);
check(
  "its glyph swaps direction with the order",
  /\{#if reading\.reverseOrder\}[\s\S]{0,300}\{:else\}[\s\S]{0,300}\{\/if\}/.test(
    list.slice(list.indexOf('class="filter sort"'), list.indexOf("</div>", list.indexOf('class="filter sort"'))),
  ),
);

// --- the list order ----------------------------------------------------------
check(
  "the main list reverses a copy, never the cached items",
  /reading\.reverseOrder \? \[\.\.\.ordered\]\.reverse\(\) : ordered/.test(readerState),
);
check(
  "the merged sections reverse a copy of each section's posts too",
  /reading\.reverseOrder\) return sections;[\s\S]{0,140}\.\.\.section, items: \[\.\.\.section\.items\]\.reverse\(\)/.test(
    readerState,
  ),
);

// --- the saved setting -------------------------------------------------------
try {
  const store = new Map();
  const original = globalThis.localStorage;
  globalThis.localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key),
  };
  const KEY = settingsKey(globalThis.localStorage, "hardlyreader.reading.v1");
  const { reading } = await import(buildReadingModule());
  try {
    store.clear();
    reading.load();
    check("a fresh install reads newest first", reading.reverseOrder === false);
    reading.toggleReverseOrder();
    check("...and one press reads oldest first", reading.reverseOrder === true);
    check(
      "...and the choice is written with the reading settings",
      JSON.parse(store.get(KEY) ?? "null")?.reverseOrder === true,
    );
    reading.load();
    check("the saved direction is restored on load", reading.reverseOrder === true);
    store.set(KEY, JSON.stringify({ reverseOrder: "yes" }));
    reading.load();
    check("a corrupt direction falls back to newest first", reading.reverseOrder === false);
  } finally {
    reading.reverseOrder = false;
    if (original === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = original;
  }
} finally {
  rmSync(GEN_DIR, { recursive: true, force: true });
}

console.log(`${checks} checks, ${failures} failure(s)`);
process.exit(failures === 0 ? 0 : 1);
