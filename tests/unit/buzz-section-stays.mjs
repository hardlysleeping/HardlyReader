/**
 * A feed picked inside a Buzz topic keeps Buzz open.
 *
 * The section and pane 2 used to share one boolean: opening Buzz put the stories
 * in the posts pane, and any feed tap set that boolean false, which collapsed the
 * topic list as well. Tapping a feed from inside a topic is navigation inside
 * Buzz, not a request to shut it — the owner's report was that the tap "throws me
 * out of Buzz and collapses it".
 *
 * `buzz.sectionOpen` is the section; `buzz.active` is pane 2. A tap from inside a
 * topic leaves the stories but keeps the section (`leaveStories`), and the ⚡ row
 * still shuts both. A feed tap from the tree keeps the old behaviour: it leaves
 * Buzz entirely.
 *
 * The behaviour lives in markup and state, so this suite reads it out of the
 * sources rather than building a browser.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const sidebar = readFileSync(join(root, "src/components/Sidebar.svelte"), "utf8");
const state = readFileSync(join(root, "src/state/buzz.svelte.ts"), "utf8");
const stack = readFileSync(join(root, "src/components/MobilePaneStack.svelte"), "utf8");
const main = readFileSync(join(root, "src/views/Main.svelte"), "utf8");

let failures = 0;
let checks = 0;
function check(name, ok, detail = "") {
  checks += 1;
  if (!ok) {
    failures += 1;
    console.log(`FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

/** A named function's body, up to the next top-level `function`/`}` pairing we care about. */
function block(start, length = 1200) {
  const at = state.indexOf(start);
  return at < 0 ? "" : state.slice(at, at + length);
}

// ------------------------------------------------------------------- the state --

check("the section has its own flag", /sectionOpen = \$state\(false\)/.test(state));
check(
  "leaving the stories keeps the section",
  /leaveStories\(\): void \{\s*this\.active = false;/.test(state) &&
    !/leaveStories\(\): void \{[\s\S]{0,120}sectionOpen = false/.test(state),
);
check("closing shuts both", /this\.active = false;[\s\S]{0,120}this\.sectionOpen = false;/.test(state));
check("opening opens both", /this\.active = true;[\s\S]{0,120}this\.sectionOpen = true;/.test(state));

// Picking a topic row is a request for stories: with pane 2 handed to a feed by a
// tap, the topic has to bring the stories back or the row does nothing visible.
const topic = block("async selectTopic(");
check("a topic row brings the stories back", /this\.active = true;/.test(topic));

// ---------------------------------------------------------------- the sidebar --

check("the section body follows the section flag", /\{#if buzz\.sectionOpen\}/.test(sidebar));
check("the ⚡ row is marked from the section flag", /class:active=\{buzz\.sectionOpen\}/.test(sidebar));
check("the ⚡ shuts the section", /if \(buzz\.sectionOpen\) \{\s*buzz\.close\(\);\s*return;/.test(sidebar));

const feedRow = sidebar.slice(
  sidebar.indexOf('class="row buzz-feed"'),
  sidebar.indexOf('class="row buzz-feed"') + 400,
);
check("a feed inside a topic exists", feedRow.startsWith("class=\"row buzz-feed\""), feedRow.slice(0, 40));
check("it does not call close", !/buzz\.close\(\)/.test(feedRow));
check("it goes through the inside-Buzz path", /openBuzzFeed\(feed\)/.test(feedRow));

/** A function's body, cut at its own closing brace rather than at a length. */
function body(source, name) {
  const at = source.indexOf(`function ${name}(`);
  if (at < 0) return "";
  const end = source.indexOf("\n  }\n", at);
  return source.slice(at, end < 0 ? at + 900 : end + 4);
}

const openBuzz = body(sidebar, "openBuzzFeed");
check("the inside-Buzz path exists", openBuzz.length > 0);
check("it leaves the stories, not the section", /buzz\.leaveStories\(\)/.test(openBuzz));
check("and never closes Buzz", !/buzz\.close\(\)/.test(openBuzz));
check("it opens the feed in the posts pane", /focused\.openStream\(feed\.id, feed\.title\)/.test(openBuzz));
check("or unfolds it in one panel", /reader\.setExpandedFeed\(feed\.id\)/.test(openBuzz));

// ------------------------------------------------ the tree tap keeps its rule --

// The original complaint that made feed taps leave Buzz: pane 2 is Buzz while it
// is open, so a tree tap that left it up showed stories instead of the feed.
const open = sidebar.slice(sidebar.indexOf("async function open(streamId"), sidebar.indexOf("async function open(streamId") + 700);
check("a tree feed tap still leaves Buzz", /if \(buzz\.active\) buzz\.close\(\);/.test(open));

// ------------------------------------------------------- pane 2 still switches --

check("paid pane 2 still draws Buzz while it is active", /\{#if buzz\.active\}\s*<BuzzList \/>/.test(stack));
check("the desktop pane does the same", /\{#if buzz\.active\}\s*<BuzzList/.test(main));

if (failures > 0) {
  console.log(`\n${failures} of ${checks} checks failed`);
  process.exit(1);
}
console.log(`buzz-section-stays: ${checks} checks passed`);