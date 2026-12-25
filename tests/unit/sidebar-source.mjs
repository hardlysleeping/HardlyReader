/**
 * Source: the sidebar section, its interactions, and the synthetic stream.
 *
 * The grouping rules have their own suite (`sources.mjs`). What is asserted
 * here is the wiring a later edit could quietly undo: Source sits under Buzz,
 * a click folds a source's feeds open, a double tap opens all its feeds in the
 * posts pane, a feed row behaves like every other feed row, and the reader
 * composes a source stream instead of asking the server for one.
 *
 *   node --experimental-strip-types --import ./tests/unit/register-ts.mjs \
 *     tests/unit/sidebar-source.mjs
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

/** A method or function body, up to its own closing brace. */
function body(source, name) {
  const match = new RegExp(`\\n  (?:(?:private|public) )?(?:async )?(?:function )?${name}\\(`).exec(source);
  if (match === null) return "";
  const at = match.index + 1;
  const end = source.indexOf("\n  }\n", at);
  return source.slice(at, end < 0 ? at + 2400 : end + 4);
}

const sidebar = at("src/components/Sidebar.svelte");
const reader = at("src/state/reader.svelte.ts");

// ---------------------------------------------------------------- placement

{
  const buzz = sidebar.indexOf('class="row strong buzz-toggle"');
  const source = sidebar.indexOf('class="row strong source-toggle"');
  const videos = sidebar.indexOf('class="row strong videos-toggle"');
  check("the Source row exists in the sidebar", source !== -1);
  check("...under Buzz and above Videos", buzz !== -1 && source > buzz && source < videos, `${buzz} < ${source} < ${videos}`);
  check("it imports the pure grouping rules", () =>
    /import \{[^}]*groupSources[^}]*\} from "\.\.\/lib\/sources";/.test(sidebar),
  );

  const derived = sidebar.slice(sidebar.indexOf("const sources = $derived("), sidebar.indexOf("let sourcesOpen"));
  check("sources are derived from every visible feed", () =>
    /reader\.categories\.flatMap\(\(category\) => category\.feeds\)/.test(derived),
  );
  check("...grouped by source with the reader's article count", () =>
    /groupSources\([\s\S]*reader\.countFor\(feed\.id\)/.test(derived),
  );
  check("the section starts folded", /let sourcesOpen = \$state\(false\)/.test(sidebar));

  const toggle = body(sidebar, "toggleSources");
  check("pressing Source toggles the section", /sourcesOpen = !sourcesOpen/.test(toggle));
  check("closing it also ends an inline source stream", () =>
    /isSourceStream\(reader\.expandedFeedId \?\? ""\)/.test(toggle) &&
    /reader\.setExpandedFeed\(null\)/.test(toggle),
  );
}

// ------------------------------------------------------------- interaction

{
  const click = body(sidebar, "clickSource");
  check("a press on the fold area only folds", () =>
    /closest\("\.fold-hit"\)/.test(click) && /toggleSource\(source\.key\)/.test(click),
  );
  check("a double tap opens every feed in the source", () =>
    /DOUBLE_TAP_MS/.test(click) && /void openSourceAll\(source\)/.test(click),
  );
  check("...after opening the source's feed list if folded", /if \(!expandedSources\[source\.key\]\) toggleSource\(source\.key\)/.test(click));

  const all = body(sidebar, "openSourceAll");
  check("opening all posts closes Buzz and Videos first", () =>
    /if \(buzz\.active\) buzz\.close\(\)/.test(all) &&
    /if \(videos\.active\) videos\.close\(\)/.test(all) &&
    all.indexOf("buzz.close()") < all.indexOf("anchorSource"),
  );
  check("one-pane phone unfolds the source inline", /if \(inlinePosts\) \{\s*await anchorSource\(source\)/.test(all));
  check("other layouts open the synthetic stream in the posts pane", () =>
    /focused\.openStream\(id,\s*source\.label\)/.test(all) &&
    /sourceStreamId\(source\)/.test(all),
  );
  check("a phone stack lands on pane 2", /layout\.device === "phone"\) mobileNav\.show\(2\)/.test(all));

  const anchor = body(sidebar, "anchorSource");
  check("inline source posts unfold under the source row", () =>
    /reader\.setExpandedFeed\(id\)/.test(anchor) &&
    /reader\.openStream\(id,\s*source\.label\)/.test(anchor) &&
    /pinFeed\(id\)/.test(anchor) &&
    /rememberTreePlace\(\)/.test(anchor) &&
    /collapseInline\(\)/.test(anchor),
  );

  const feed = body(sidebar, "openSourceFeed");
  check("one-pane phone opens a source feed inline", /if \(inlinePosts\) \{\s*void toggleFeed\(feed\)/.test(feed));
  check("other layouts open the feed and land on pane 2", () =>
    /openFeed\(feed\)/.test(feed) && /layout\.device === "phone"\) mobileNav\.show\(2\)/.test(feed),
  );
  check("the source row uses the category's double-tap window", /const doubled = lastSourceTap\.key === source\.key/.test(sidebar));
}

// ------------------------------------------------------------------ markup

{
  const section = sidebar.slice(
    sidebar.indexOf('<div class="section source-section">'),
    sidebar.indexOf('<div class="section videos-section">'),
  );
  check("the Source row shows its source count while open", () =>
    /\{#if sourcesOpen\}\s*<span class="count">\{sources\.length\}<\/span>/.test(section),
  );
  check("each source is drawn as a row tree with a fold hit", () =>
    /#each sources as source \(source\.key\)/.test(section) &&
    /class="row group-title source-title"/.test(section) &&
    /class="fold-hit"/.test(section) &&
    /data-inline-row=\{streamId\}/.test(section),
  );
  check("the source row expands its feed list and shows the feed count", () =>
    /\{#if expandedSources\[source\.key\] === true\}/.test(section) &&
    /<span class="count">\{source\.feeds\.length\}<\/span>/.test(section),
  );
  check("an inline source stream draws the nested posts list", () =>
    /\{#if inlinePosts && expandedFeed === streamId\}\s*<ArticleList nested \/>/.test(section),
  );
  check("source feed rows reuse the ordinary feed row affordances", () =>
    /#each source\.feeds as feed \(feed\.id\)/.test(section) &&
    /class="row feed source-feed"/.test(section) &&
    /class:pinned=\{reader\.isFeedPinned\(feed\.id\)\}/.test(section) &&
    /reader\.prefetchStream\(feed\.id\)/.test(section) &&
    /oncontextmenu=\{\(event\) => onFeedContextMenu\(event, feed\)\}/.test(section) &&
    /onkeydown=\{\(event\) => onFeedKeydown\(event, feed\)\}/.test(section) &&
    /onpointerdown=\{\(event\) => onFeedPointerDown\(event, feed\)\}/.test(section) &&
    /onclick=\{\(\) => openSourceFeed\(feed\)\}/.test(section),
  );
  check("an inline source feed draws its nested posts list", () =>
    /\{#if inlinePosts && expandedFeed === feed\.id\}\s*<ArticleList nested \/>/.test(section),
  );
}

// ------------------------------------------------------------ reader wiring

{
  check("the reader treats source ids as its own stream kind", () =>
    /if \(isSourceStream\(stream\)\) \{\s*if \(this\.items\.length > 0\)/.test(reader) &&
    /await this\.loadSourceStream\(stream, load\)/.test(reader),
  );
  check("source counts sum their feeds", () =>
    /if \(isSourceStream\(id\)\) \{\s*const feeds = feedsOfSource\(this\.categories\.flatMap/.test(reader) &&
    /reduce\(\(sum, feed\) => sum \+ this\.countFor\(feed\.id\), 0\)/.test(reader),
  );
  check("source streams are never remembered as a server page", () =>
    /isSourceStream\(stream\)\) return;/.test(reader) &&
    /!isSourceStream\(this\.activeStream\)/.test(reader) &&
    /if \(isSourceStream\(streamId\)\) return;/.test(reader),
  );

  const load = body(reader, "loadSourceStream");
  check("a source stream composes its feeds' newest posts", () =>
    /feedsOfSource\(visible,\s*stream\)/.test(load) &&
    /this\.source\(\)\.stream\(feed\.id, \{ count: perFeed, signal \}\)/.test(load) &&
    /merged\.sort\(\(a, b\) => timestampOf\(b\) - timestampOf\(a\)\)/.test(load),
  );
  check("...bounded in flight and deduplicated", () =>
    /Math\.min\(8,\s*feeds\.length\)/.test(load) && /seen\.has\(item\.id\)/.test(load),
  );
  check("a failed feed is skipped; every failure is reported", () =>
    /if \(aborted\(error\)\) return;\s*failures\.push\(error\)/.test(load) &&
    /if \(pages\.length === 0\)/.test(load),
  );
  check("a source with no visible feeds settles empty without an error", /if \(feeds\.length === 0\) \{\s*this\.items = \[\];/.test(load));
}

if (failures > 0) {
  console.log(`\n${failures} of ${checks} checks failed`);
  process.exit(1);
}
console.log(`sidebar-source: ${checks} checks passed`);
