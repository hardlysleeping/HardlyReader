/**
 * Optional features: Buzz, Videos and Source.
 *
 *   node --experimental-strip-types --import ./tests/unit/register-ts.mjs \
 *     tests/unit/features.mjs
 *
 * The pure rules are imported and exercised for real — defaults off, parsing a
 * saved or synced value, the single visibility rule, and the features namespace
 * through the real preferences wire. The rune store and the components cannot
 * be imported in plain Node, so their wiring is read from source, the way the
 * other state suites in this tree do it; the Settings sheet itself is rendered
 * in `settings-panel.mjs`.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  FEATURE_IDS,
  FEATURE_NAMES,
  defaultFeatures,
  featuresFromValue,
  featureShown,
} from "../../src/lib/features.ts";
import { emptyPrefs, parsePreferences, preferencesBody, PREFS_NAMESPACES, withEntry } from "../../src/lib/prefs-sync.ts";

let checks = 0;
let failures = 0;

function check(name, ok, detail = "") {
  checks += 1;
  if (ok) return;
  failures += 1;
  console.log(`FAIL ${name}${detail ? ` — ${detail}` : ""}`);
}

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const at = (path) => readFileSync(join(root, path), "utf8");

const store = at("src/state/features.svelte.ts");
const prefs = at("src/state/prefs.svelte.ts");
const wire = at("src/lib/prefs-sync.ts");
const main = at("src/views/Main.svelte");
const sidebar = at("src/components/Sidebar.svelte");
const panel = at("src/components/FeaturesPanel.svelte");
const settings = at("src/components/SettingsPanel.svelte");

// ----------------------------------------------------------------- the rules

{
  check("three optional rows", FEATURE_IDS.length === 3 && FEATURE_IDS.join(",") === "buzz,videos,source", FEATURE_IDS.join(","));
  check("every row has a name and a description", FEATURE_IDS.every((id) => FEATURE_NAMES[id] && FEATURE_NAMES[id].length > 0));
  const flags = defaultFeatures();
  check("all three are off by default", FEATURE_IDS.every((id) => flags[id] === false));
  check("defaults are a fresh object", defaultFeatures() !== defaultFeatures());

  const saved = featuresFromValue({ buzz: true, videos: false, source: true });
  check("a saved value reads back", saved !== null && saved.buzz === true && saved.videos === false && saved.source === true);

  const partial = featuresFromValue({ buzz: true });
  check("missing switches are off, not borrowed", partial !== null && partial.buzz === true && partial.videos === false && partial.source === false);
  check("unknown keys are ignored", featuresFromValue({ buzz: true, future: true })?.future === undefined);
  check("no recognised switch is refused", featuresFromValue({}) === null);
  check("wrong types are refused", featuresFromValue({ buzz: "yes", videos: 1 }) === null);
  check("non-objects are refused", featuresFromValue(null) === null && featuresFromValue([]) === null && featuresFromValue("buzz") === null);

  check("shown needs both the switch and the subscription", featureShown(saved, "buzz", true) === true);
  check("off is hidden even when paid", featureShown(saved, "videos", true) === false);
  check("on is hidden when not paid", featureShown(saved, "buzz", false) === false);
}

// --------------------------------------------------------------- sync wire

{
  check("features are a synced namespace", /PREFS_NAMESPACES = \[[^\]]*"features"/.test(wire));
  check("...and the prefs store imports the features store", /import \{ features \} from "\.\/features\.svelte"/.test(prefs));
  check("...and knows how to snapshot and adopt them", /features: \{ snapshot: \(\) => features\.snapshot\(\), adopt: \(value\) => features\.adopt\(value\) \}/.test(prefs));

  const value = { buzz: true, videos: false, source: true };
  const doc = withEntry(emptyPrefs(), "features", { updatedAt: 1_790_000_000_000, value });
  const body = preferencesBody(doc);
  const parsed = parsePreferences(body);
  check("the features namespace survives the wire", parsed.entries.features?.value.buzz === true && parsed.entries.features?.value.source === true);
  check("...with all three switches", parsed.entries.features?.value.videos === false);
  check("an older client's allowlist cannot drop it from an unconcerned copy", PREFS_NAMESPACES.includes("features"));
}

// ------------------------------------------------------------ store wiring

{
  check("the store keeps its copy on the device", /readSettings\(localStorage, STORAGE_KEY\)/.test(store) && /writeSettings\(localStorage, STORAGE_KEY/.test(store));
  check("loading falls back to off on a corrupt value", /catch \{/.test(store) && /this\.buzz = flags\.buzz/.test(store));
  check("the snapshot is the shared shape", /snapshot\(\): Record<string, unknown> \{\s*return \{ \.\.\.this\.snapshotFlags\(\) \};/.test(store));
  check("adopt validates through the one parser", /const flags = featuresFromValue\(value\);\s*if \(flags === null\) return;/.test(store));
  check("shown uses the paid gate", /return featureShown\(this\.snapshotFlags\(\), id, paid\);/.test(store));
  check("the app loads the choices with the other stores", /reading\.load\(\);\s*features\.load\(\);/.test(main));
}

// ------------------------------------------------------- sidebar visibility

{
  check("the sidebar imports the features store", /import \{ features \} from "\.\.\/state\/features\.svelte";/.test(sidebar));
  check("buzz asks the gate", /const buzzEnabled = \$derived\(features\.shown\("buzz", reader\.paid\)\)/.test(sidebar));
  check("source asks the gate", /const sourceEnabled = \$derived\(features\.shown\("source", reader\.paid\)\)/.test(sidebar));
  check("videos ask the gate", /const videosEnabled = \$derived\(features\.shown\("videos", reader\.paid\)\)/.test(sidebar));
  check("the Buzz row is behind its switch", /\{#if buzzEnabled\}[\s\S]{0,300}class="row strong buzz-toggle"/.test(sidebar));
  check("the Source row is behind its switch", /\{#if sourceEnabled\}[\s\S]{0,600}class="row strong source-toggle"/.test(sidebar));
  check("the Videos row is behind its switch", /\{#if videosEnabled\}[\s\S]{0,300}class="row strong videos-toggle"/.test(sidebar));

  const cleanup = sidebar.slice(sidebar.indexOf("if (!buzzEnabled)"), sidebar.indexOf("});", sidebar.indexOf("if (!buzzEnabled)")));
  check("switching Buzz off closes the section and its stories", /if \(buzz\.active \|\| buzz\.sectionOpen\) buzz\.close\(\)/.test(cleanup));
  check("switching Videos off closes the list", /if \(!videosEnabled && videos\.active\) videos\.close\(\)/.test(cleanup));
  check("switching Source off folds the section and ends its stream", /if \(!sourceEnabled\)[\s\S]*sourcesOpen = false/.test(cleanup) && /isSourceStream\(reader\.expandedFeedId/.test(cleanup) && /isSourceStream\(focused\.activeStream\)/.test(cleanup));
}

// ----------------------------------------------- the Settings section itself

{
  check("the settings panel mounts the Features component", /import FeaturesPanel from "\.\/FeaturesPanel\.svelte"/.test(settings) && /<FeaturesPanel/.test(settings));
  check("Features sits near the top, right after Accounts", /id: "accounts"[^\n]*\n\s*\{ id: "features"/.test(settings));
  check("Features has an open state like every section", /features: false,/.test(settings) && /"features"/.test(settings));
  check("the upgrade pointer opens Device sync", /opened\["device-sync"\] = true/.test(settings));

  check("each optional row is a labelled switch", /aria-labelledby=\{`feature-label-\$\{id\}`\}/.test(panel) && panel.includes("aria-pressed={features[id]}"));
  check("locked switches stay visible but disabled", /disabled=\{!paid\}/.test(panel) && /Included with HardlySyncing/.test(panel));
  check("and the premium note points to Device sync", /Upgrade in Device sync<\/button>/.test(panel) && /upgradelink/.test(panel));
  check("a paid reader flips the shared store", /onclick=\{\(\) => features\.set\(id, !features\[id\]\)\}/.test(panel));
}

console.log(`${checks - failures}/${checks} checks passed`);
if (failures > 0) process.exit(1);
