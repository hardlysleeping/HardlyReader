/**
 * Video support: the wiring, not the detector.
 *
 * The detector has its own suite (`video.mjs`), the local library fields are in
 * `rss.mjs` / `local-refresh.mjs` / `local-backend.mjs`, and CSP invariants are
 * in `csp.mjs`. This suite reads the components and state to pin the pieces a
 * later edit could quietly undo: direct `<video>` is prepared, never autoplayed;
 * both reading surfaces draw a lead clip once; and the Videos row behaves as one
 * more sibling of Buzz over pane 2 without touching the stream underneath.
 *
 *   node --experimental-strip-types --import ./tests/unit/register-ts.mjs \
 *     tests/unit/videos-ui.mjs
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const at = (path) => readFileSync(join(root, path), "utf8");

let failures = 0;
let checks = 0;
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

/** A function's body, up to its own closing brace. */
function body(source, name) {
  const at = source.indexOf(`function ${name}(`);
  if (at < 0) return "";
  const end = source.indexOf("\n  }\n", at);
  return source.slice(at, end < 0 ? at + 1200 : end + 4);
}

const sanitize = at("src/lib/sanitize.ts");
const pane = at("src/components/ReaderPane.svelte");
const inline = at("src/components/InlineArticle.svelte");
const state = at("src/state/videos.svelte.ts");
const sidebar = at("src/components/Sidebar.svelte");
const main = at("src/views/Main.svelte");
const stack = at("src/components/MobilePaneStack.svelte");
const list = at("src/components/VideosList.svelte");

// -------------------------------------------------------------- the sanitiser

{
  check(
    "the sanitiser does not forbid video or source",
    !/FORBID_TAGS:[^\]]*"(?:video|source)"/.test(sanitize),
  );
  check(
    "nor the attributes a clip needs",
    !/FORBID_ATTR:[^\]]*(?:controls|playsinline|preload|poster)/.test(sanitize),
  );
  check("prepareVideos makes it a controlled, inline, metadata-loaded player", () => {
    const start = sanitize.indexOf("export function prepareVideos");
    const end = sanitize.indexOf("\n}", start);
    const fn = start < 0 ? "" : sanitize.slice(start, end);
    return (
      /setAttribute\("controls", ""\)/.test(fn) &&
      /setAttribute\("playsinline", ""\)/.test(fn) &&
      /setAttribute\("preload", "metadata"\)/.test(fn)
    );
  });
  check("prepareVideos never lets a feed autoplay or loop", () => {
    const start = sanitize.indexOf("export function prepareVideos");
    const end = sanitize.indexOf("\n}", start);
    const fn = start < 0 ? "" : sanitize.slice(start, end);
    return /removeAttribute\("autoplay"\)/.test(fn) && /removeAttribute\("loop"\)/.test(fn);
  });
}

// ------------------------------------------------------- both reading surfaces

for (const [label, source] of [
  ["ReaderPane", pane],
  ["InlineArticle", inline],
]) {
  check(`${label} imports the detector and prepareVideos`, () =>
    /import \{[^}]*prepareVideos[^}]*\} from "\.\.\/lib\/sanitize";/.test(source) &&
    /import \{[^}]*videoOf[^}]*\} from "\.\.\/lib\/video";/.test(source) &&
    /\bvideoSourcesIn\b/.test(source),
  );
  check(`${label} derives a lead clip once`, () =>
    /const leadClip = \$derived\.by\(\(\) => \{/.test(source) &&
    /videoOf\(item\)/.test(source) &&
    /videoSourcesIn\(body, link(?:\s*\|\|\s*null)?\)\.some\(\(source\) => source\.url === clip\.url\)/.test(source),
  );
  check(`${label} renders a native clip with controls, inline and metadata preload`, () => {
    const video = /<video[\s\S]*?<\/video>/.exec(source)?.[0] ?? "";
    return (
      /<source\s+[^>]*src=\{leadClip\.url\}/.test(video) &&
      /type=\{leadClip\.type\}/.test(video) &&
      /controls/.test(video) &&
      /playsinline/.test(video) &&
      /preload="metadata"/.test(video) &&
      !/autoplay/.test(video)
    );
  });
  check(`${label} shows the clip in place of the lead picture`, () =>
    /\{#if leadClip\}[\s\S]{0,160}?<video[\s\S]{0,500}?<\/video>[\s\S]{0,200}?\{:else if lead\}[\s\S]{0,200}?<img[\s\S]{0,60}?class="lead"/.test(source),
  );
  check(`${label} prepares videos on first attach and every update`, () =>
    /innerHTML = html;[\s\S]{0,160}prepareVideos\(node\)/.test(source) &&
    /innerHTML = next;[\s\S]{0,160}prepareVideos\(node\)/.test(source),
  );
  check(`${label} sizes the clip so it cannot overflow the column`, () =>
    /\.lead-video\s*\{[^}]*max-width:/.test(source) &&
    /\.content :global\(video\)\s*\{[^}]*max-width:/.test(source),
  );
}

check(
  "the article pane sizes its lead clip on a phone under the phone selector",
  /:global\(html\[data-device="phone"\]\) \.lead-video\s*\{/.test(pane),
);

// ----------------------------------------------------------------- the state

{
  check("the state is a temporary toggle", () => /active = \$state\(false\)/.test(state));
  check("its window is the same 500-item recent window", () =>
    /reader\.recentItems\(READING_LIST, VIDEO_MAX_ITEMS/.test(state),
  );
  check("only visible feeds are kept", () =>
    /#visibleFeedIds\(\): Set<string>/.test(state) &&
    /visible\.has\(id\)/.test(state) &&
    /reader\.categories/.test(state),
  );
  check("only posts with a direct clip are kept", /videoOf\(item\) !== null/.test(state));
  check("a superseded or aborted load cannot paint", () =>
    /#generation/.test(state) &&
    /new AbortController\(\)/.test(state) &&
    /generation !== this\.#generation/.test(state) &&
    /this\.#abort\?\.abort\(\)/.test(state),
  );
  check("it exposes the four states and a count", () =>
    /items = \$state<StreamItem\[\]>/.test(state) &&
    /loading = \$state\(false\)/.test(state) &&
    /error = \$state<string \| null>/.test(state) &&
    /get count\(\): number \{\s*return this\.items\.length;\s*\}/.test(state),
  );
  check("it has open, close and a stale check", () =>
    /async open\(\): Promise<void>/.test(state) &&
    /close\(\): void/.test(state) &&
    /refreshIfStale\(at: number = Date\.now\(\)\): void/.test(state),
  );
  check("Videos never moves the stream or saves itself", () =>
    !/activeStream\s*=/.test(state) && !/localStorage/.test(state) && !/snapshot/.test(state),
  );
}

// ---------------------------------------------------------------- the sidebar

{
  const buzz = sidebar.indexOf('class="row strong buzz-toggle"');
  const videos = sidebar.indexOf('class="row strong videos-toggle"');
  const reading = sidebar.indexOf('class:active={openStreamId === READING_LIST}');
  check("the Videos row exists in the sidebar", videos !== -1);
  check("...after Buzz and before Reading list", buzz !== -1 && buzz < videos && videos < reading, `${buzz} < ${videos} < ${reading}`);
  check("...a toggle that says whether it is open", /aria-pressed=\{videos\.active\}/.test(sidebar));
  check("...showing its count while open", /\{#if videos\.active && videos\.count > 0\}[\s\S]{0,80}\{videos\.count\}/.test(sidebar));

  const toggle = body(sidebar, "toggleVideos");
  check("the row exists as its own toggle", toggle.length > 0);
  check("tapping it open loads the list", /void videos\.open\(\);/.test(toggle));
  check("tapping it again closes it", /if \(videos\.active\) \{\s*videos\.close\(\);\s*return;/.test(toggle));
  check("opening Videos closes Buzz first", () =>
    /if \(buzz\.active \|\| buzz\.sectionOpen\) \{\s*buzz\.close\(\);/.test(toggle) &&
    toggle.indexOf("buzz.close()") < toggle.indexOf("videos.open()"),
  );
  check("a phone is taken to the video list", /layout\.device === "phone"\) mobileNav\.show\(2\)/.test(toggle));

  const toggleBuzz = body(sidebar, "toggleBuzz");
  check("opening Buzz closes Videos first", () =>
    /if \(videos\.active\) videos\.close\(\);/.test(toggleBuzz) &&
    toggleBuzz.indexOf("videos.close()") < toggleBuzz.indexOf("void buzz.open()"),
  );

  for (const name of ["open", "openHitFeed", "openHitPost", "toggleFeed"]) {
    check(`picking a feed in ${name} closes Videos too`, () => {
      const fn = body(sidebar, name);
      return /if \(videos\.active\) videos\.close\(\);/.test(fn);
    });
  }
}

// -------------------------------------------------------------- the posts pane

{
  check("the desktop pane draws the video list while Videos is open", () =>
    /\{#if buzz\.active\}\s*<BuzzList \/>\s*\{:else if videos\.active\}\s*<VideosList \/>/.test(main),
  );
  check("...and still draws Buzz first when it is open", () =>
    /\{#if buzz\.active\}\s*<BuzzList \/>\s*\{:else if videos\.active\}/.test(main),
  );
  check("the phone's pane 2 does the same", () =>
    /\{#if buzz\.active\}\s*<BuzzList \/>\s*\{:else if videos\.active\}\s*<VideosList \/>/.test(stack),
  );
  check("both panes import the state and component", () =>
    main.includes('import VideosList from "../components/VideosList.svelte";') &&
    main.includes('import { videos } from "../state/videos.svelte";') &&
    stack.includes('import VideosList from "./VideosList.svelte";') &&
    stack.includes('import { videos } from "../state/videos.svelte";'),
  );
}

// ------------------------------------------------------------------ the list

{
  check("rows come from the Videos state", /#each videos\.items as item/.test(list));
  check("a row uses the detector for its clip", /videoOf\(item\)/.test(list));
  check("pressing a row selects it in the reader", /reader\.select\(item\)/.test(list));
  check("on a phone it advances to the article", /layout\.device === "phone"\) mobileNav\.show\(3\)/.test(list));
  check("loading, error and empty states are all present", () =>
    /videos\.loading && videos\.items\.length === 0/.test(list) &&
    /videos\.error !== null/.test(list) &&
    /videos\.items\.length === 0/.test(list) &&
    /videoOf\(item\)/.test(list),
  );
  check("a clip without a poster has a play glyph placeholder", () =>
    /\{#if clip\?\.poster\}[\s\S]{0,260}?<img[\s\S]{0,500}?\{:else\}[\s\S]{0,200}?class="play"/.test(list),
  );
}

if (failures > 0) {
  console.log(`\n${failures} of ${checks} checks failed`);
  process.exit(1);
}
console.log(`videos-ui: ${checks} checks passed`);
