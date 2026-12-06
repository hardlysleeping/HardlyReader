/**
 * The copy reads. It never writes.
 *
 * This is a static check on purpose. A suite that calls the module and inspects a
 * fake server's log proves the paths it happened to exercise; a copy that grew a
 * write on some error branch would pass it. What must be true is that no write
 * function is in the module's import graph at all, so this reads the source and
 * refuses any value import outside the read allowlist.
 *
 * Prose is not code: the panel's own sentences say "they will subscribe here", so
 * comments and string literals are stripped before the call-site scan. What is
 * left is the import lists and the identifiers actually used.
 *
 * The rule it enforces: a copy that changed the thing it copied is the one bug
 * nobody could undo, and 217,780 articles is what there is to lose.
 *
 *   node --experimental-strip-types --import ./tests/unit/register-ts.mjs \
 *     tests/unit/migrate-readonly.mjs
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

let checks = 0;
let failures = 0;
function check(name, ok, detail = "") {
  checks += 1;
  if (ok) return;
  failures += 1;
  console.log(`FAIL ${name}${detail ? ` — ${detail}` : ""}`);
}

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const files = ["src/api/migrate.ts", "src/api/migrate-source.ts"].map((path) => ({
  path,
  source: readFileSync(join(root, path), "utf8"),
}));

/** Everything a read of a GReader/adapter server is allowed to import. */
const ALLOWED = {
  "./freshrss": new Set(["getStreamContents", "isStarred", "listSubscriptions", "listTags", "STATE_STARRED"]),
  "./hardlyread": new Set([
    "getApiState",
    "getApiSubscriptions",
    "getState",
    "getPositions",
    "getPreferences",
    "isRouteMissing",
    "ApiError",
  ]),
  "./migrate": new Set([
    "captureArrangement",
    "captureStars",
    "captureStructure",
    "emptyCapture",
    "MIGRATION_STAMP_AT",
    "MIGRATION_TIERS",
    "MIGRATION_UNSUPPORTED",
    "planMigration",
    "describeMigration",
    "describeCopy",
    "sidebarIsEmpty",
  ]),
  "../lib/prefs-sync": new Set(["emptyPrefs"]),
  "../lib/positions": new Set(),
  "./local/sync": new Set([
    "emptySnapshot",
    "integrateSnapshot",
    "localSnapshot",
    "SYNC_VERSION",
    "MARK_RETENTION_SECONDS",
  ]),
};

/** Names that must never be imported by a copy, whatever the module. */
const FORBIDDEN =
  /^(editTag|subscribe|unsubscribe|moveFeed|getWriteToken|putPositions|savePositions|putPreferences|postPeople|requestWrite)$/;

/** Comments and string literals removed, so prose cannot look like a call. */
function code(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1")
    .replace(/"(?:[^"\\]|\\.)*"/g, '""')
    .replace(/'(?:[^'\\]|\\.)*'/g, "''")
    .replace(/`(?:[^`\\]|\\.)*`/g, "``");
}

for (const file of files) {
  const stripped = code(file.source);
  const imports = [...file.source.matchAll(/import\s+(type\s+)?\{([^}]*)\}\s*from\s*"([^"]+)"/g)];
  check(`${file.path} has imports to check`, imports.length > 0);

  for (const [, typeOnly, names, module] of imports) {
    if (typeOnly) continue; // erased by the compiler: it cannot call anything
    // An inline `type X` specifier is erased by the compiler, like `import type`:
    // it is a shape, not a call.
    const clean = names
      .split(",")
      .map((name) => name.trim())
      .filter((name) => name !== "" && !/^type\s/.test(name))
      .map((name) => name.split(/\s+as\s+/)[0].trim())
      .filter(Boolean);
    const allowed = ALLOWED[module];
    check(`${file.path}: ${module} is a known read module`, allowed !== undefined, module);
    if (allowed === undefined) continue;
    for (const name of clean) {
      check(`${file.path}: ${name} from ${module} is a read`, allowed.has(name), `${module}: ${name}`);
    }
    for (const name of clean) {
      check(`${file.path}: ${name} is not a write`, !FORBIDDEN.test(name), `${module}: ${name}`);
    }
  }

  const calls = [...stripped.matchAll(/\b([a-zA-Z_$][\w$]*)\s*\(/g)].map((match) => match[1]);
  check(
    `${file.path} calls no write function`,
    calls.every((name) => !FORBIDDEN.test(name)),
    calls.filter((name) => FORBIDDEN.test(name)).join(","),
  );

  const methods = [...file.source.matchAll(/method:\s*"([A-Z]+)"/g)].map((match) => match[1]);
  check(
    `${file.path} names no method at all, or only GET`,
    methods.every((method) => method === "GET"),
    methods.join(","),
  );
}

console.log(`${checks - failures}/${checks} checks passed`);
if (failures > 0) process.exit(1);
