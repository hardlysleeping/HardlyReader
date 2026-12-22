/**
 * The update control: one press that checks every feed, said in words.
 *
 * The complaint this answers was not that fetching was missing — the title bar
 * has had a sync mark all along, and every feed has "Refresh" in its own menu.
 * It was that neither is a *control for updating feeds*: one is a glyph with no
 * word on it, the other is one feed at a time behind a long press. And a full-
 * width row at the bottom of the sidebar was where a thumb reaching for the
 * first feed could land on it, so it lives at the top of Settings instead. What
 * is asserted here is the shape of the answer: a labelled button in the
 * settings sheet, above the scrolling sections, updating the whole window
 * rather than the account in front, and honest about being busy.
 *
 * Nothing here presses anything. The behaviour is `reader.refreshAll`, which has
 * its own suite; this is the wiring and the wording.
 */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (path) => readFileSync(join(root, path), "utf8");
const settings = read("src/components/SettingsPanel.svelte");
const sidebar = read("src/components/Sidebar.svelte");
const reader = read("src/state/reader.svelte.ts");

let checks = 0;
let failures = 0;
function check(name, ok, detail = "") {
  checks += 1;
  if (!ok) {
    failures += 1;
    console.log(`FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

const at = settings.indexOf('class="update-feeds"');
const markup = at < 0 ? "" : settings.slice(at, settings.indexOf("</button>", at));

check("the settings panel draws an update control", settings.includes('class="update-feeds"'));
check(
  "and the sidebar no longer draws it",
  !sidebar.includes('class="update-feeds"') && !sidebar.includes("reader.refreshAll(\"manual\")"),
);
check(
  "the sidebar no longer owns its busy state either",
  !/const updatingFeeds = \$derived/.test(sidebar) && !/const updateText = \$derived/.test(sidebar),
);
check(
  "it updates the whole window, not only the account in front",
  settings.includes('reader.refreshAll("manual")'),
);
check(
  "and it is not the narrower per-account sync",
  /class="update-feeds"[\s\S]{0,400}?reader\.refreshAll\("manual"\)/.test(settings) &&
    !/class="update-feeds"[\s\S]{0,400}?reader\.refresh\(\)/.test(settings),
);
check("it says what it does in words", markup.includes("{updateText}"));
check("the resting words are \"Update feeds\"", settings.includes('"Update feeds"'));
check(
  "a running pass says so, with its count",
  settings.includes("Updating ${reader.sync.done}/${reader.sync.total}…"),
);
check(
  "it cannot be pressed twice at once",
  /class="update-feeds"[\s\S]{0,300}?disabled=\{updatingFeeds\}/.test(settings),
);
check(
  "busy is read from the reader, not held locally",
  settings.includes("const updatingFeeds = $derived(reader.refreshingEveryAccount || reader.sync.active);"),
);
check(
  "an account with no feeds offers nothing to update",
  /\{#if reader\.subscriptions\.length > 0\}[\s\S]{0,300}?class="update-feeds"/.test(settings),
);
check(
  "it sits at the top of the sheet, above the scrolling sections",
  at > settings.indexOf("</header>") && at < settings.indexOf('<div class="body">'),
);
check(
  "a glyph builds the row rather than being the whole control",
  markup.includes("<span>{updateText}</span>"),
);
check(
  "the icon turns while working, and holds still for a reader who asked it to",
  settings.includes(".update-feeds.busy .upd {") &&
    /prefers-reduced-motion: reduce\) \{\s*\.update-feeds\.busy \.upd \{\s*animation: none;/.test(settings),
);

check("the fan-out exists and refuses to overlap itself", /async refreshAll\([\s\S]*?if \(this\.refreshingAll !== null\) return this\.refreshingAll;/.test(reader));
check("the focused account is fetched last, through the drawn path", /async refreshAll\([\s\S]*?await this\.refresh\(\);/.test(reader));

console.log(`${checks - failures}/${checks} checks passed`);
if (failures) process.exit(1);
