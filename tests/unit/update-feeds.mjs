/**
 * The update control: one press that checks every feed, said in words.
 *
 * The complaint this answers was not that fetching was missing — the title bar
 * has had a sync mark all along, and every feed has "Refresh" in its own menu.
 * It was that neither is a *control for updating feeds*: one is a glyph with no
 * word on it, the other is one feed at a time behind a long press. So what is
 * asserted here is the shape of the answer: a labelled row of the sidebar's
 * own, outside the scrolling list, updating the whole window rather than the
 * account in front, and honest about being busy.
 *
 * Nothing here presses anything. The behaviour is `reader.refreshAll`, which has
 * its own suite; this is the wiring and the wording.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const sidebar = readFileSync(join(root, "src", "components", "Sidebar.svelte"), "utf8");
const reader = readFileSync(join(root, "src", "state", "reader.svelte.ts"), "utf8");

let checks = 0;
let failures = 0;
function check(name, ok, detail = "") {
  checks += 1;
  if (!ok) {
    failures += 1;
    console.log(`FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

const button = sidebar.slice(sidebar.indexOf('class="update-feeds"') - 200);
const markup = sidebar.slice(sidebar.indexOf('class="update-feeds"'), sidebar.indexOf("</button>", sidebar.indexOf('class="update-feeds"')));

check("the panel draws an update control", sidebar.includes('class="update-feeds"'));
check(
  "it updates the whole window, not only the account in front",
  sidebar.includes('reader.refreshAll("manual")'),
);
check(
  "and it is not the narrower per-account sync",
  /class="update-feeds"[\s\S]{0,400}?reader\.refreshAll\("manual"\)/.test(sidebar) &&
    !/class="update-feeds"[\s\S]{0,400}?reader\.refresh\(\)/.test(sidebar),
);
check("it says what it does in words", markup.includes("{updateText}"));
check("the resting words are \"Update feeds\"", sidebar.includes('"Update feeds"'));
check(
  "a running pass says so, with its count",
  sidebar.includes("Updating ${reader.sync.done}/${reader.sync.total}…"),
);
check("it cannot be pressed twice at once", /class="update-feeds"[\s\S]{0,300}?disabled=\{updatingFeeds\}/.test(sidebar));
check(
  "busy is read from the reader, not held locally",
  sidebar.includes("const updatingFeeds = $derived(reader.refreshingEveryAccount || reader.sync.active);"),
);
check("an account with no feeds offers nothing to update", /\{#if !emptyLibrary\}[\s\S]{0,300}?class="update-feeds"/.test(sidebar));
check(
  "it sits outside the list that scrolls",
  sidebar.indexOf('class="update-feeds"') > sidebar.indexOf('class="scroll"') &&
    sidebar.indexOf('class="update-feeds"') < sidebar.indexOf('class="add"'),
);
check(
  "a glyph builds the row rather than being the whole control",
  markup.includes("<span>{updateText}</span>"),
);
check(
  "the icon turns while working, and holds still for a reader who asked it to",
  sidebar.includes(".update-feeds.busy .upd {") &&
    /prefers-reduced-motion: reduce\) \{\s*\.update-feeds\.busy \.upd \{\s*animation: none;/.test(sidebar),
);

check("the fan-out exists and refuses to overlap itself", /async refreshAll\([\s\S]*?if \(this\.refreshingAll !== null\) return this\.refreshingAll;/.test(reader));
check("the focused account is fetched last, through the drawn path", /async refreshAll\([\s\S]*?await this\.refresh\(\);/.test(reader));

console.log(`${checks - failures}/${checks} checks passed`);
if (failures) process.exit(1);