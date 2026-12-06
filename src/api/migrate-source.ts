/**
 * The one half of a copy that talks to a network.
 *
 * Everything decision-shaped lives in `migrate.ts`; this file only reads. Four
 * GETs and one paginated walk, then the existing merge does the rest — the same
 * `integrateSnapshot` the folder sync uses, given a document from a stranger.
 *
 * Two absences are ordinary rather than failures. A server without the adapter
 * answers `404` to `/v1/*`, which means the account has no hidden categories and
 * no arrangement: the copy carries feeds and folders and says so in the preview.
 * And a failure to read stars does not fail the copy — the feeds and the
 * arrangement are what the reader asked for, and a star that did not arrive is a
 * line in the result rather than a rolled-back import.
 */
import {
  getStreamContents,
  isStarred,
  listSubscriptions,
  STATE_STARRED,
  type Session,
  type StreamItem,
  type Subscription,
  type Transport,
} from "./freshrss";
import { getApiSubscriptions, getApiState, getPositions, getPreferences } from "./hardlyread";
import {
  captureArrangement,
  captureStars,
  captureStructure,
  sidebarIsEmpty,
  MIGRATION_STAMP_AT,
  planMigration,
  type MigrationCapture,
  type MigrationOptions,
  type MigrationPlan,
  type MigrationSkipped,
  type ApiState,
  type Positions,
  type PrefsDoc,
} from "./migrate";
import {
  emptySnapshot,
  integrateSnapshot,
  localSnapshot,
  type ApplyReport,
  type SyncConflict,
  type SyncPrefs,
  type SyncSnapshot,
} from "./local/sync";
import type { SidebarDoc } from "../lib/sidebar-doc";
import type { RecordStamp } from "./local/sync";
import type { LocalStore } from "./local/store";

/** Where a copy has got to, for the progress line. */
export type MigrationPhase = "feeds" | "arrangement" | "stars" | "merge";

/** What a copy is run against: the reader's account, and this device's library. */
export interface MigrationRun extends MigrationOptions {
  store: LocalStore;
  prefs: SyncPrefs;
  /** What this device calls itself in the document it writes. */
  device: string;
  /** Pages of stars to walk at most, so a hostile server cannot spin. */
  maxStarPages?: number;
  onProgress?: (phase: MigrationPhase, done: number, total: number) => void;
}

/** What a copy came to, in the terms both the panel and the suite read. */
export interface MigrationResult {
  /** What was said before the write. */
  plan: MigrationPlan;
  /** What the server held. */
  capture: MigrationCapture;
  /** This device's document after the merge; the caller keeps it as its base. */
  snapshot: SyncSnapshot;
  conflicts: SyncConflict[];
  applied: ApplyReport;
  /** Sentences the run could not avoid, e.g. stars that failed to read. */
  problems: string[];
}

/** How many stars one page asks for; the same size the reader uses for streams. */
const STAR_PAGE_SIZE = 100;

/**
 * The starred stream, walked to the end.
 *
 * FreshRSS pages by `continuation` and stops by not returning one. The cap is not
 * a policy about how many stars a person may have — it is what keeps a server
 * that answers the same continuation forever from becoming an infinite loop.
 */
export async function readStars(
  transport: Transport,
  session: Session,
  options: { maxPages?: number } = {},
): Promise<{ items: StreamItem[]; pages: number; capped: boolean }> {
  const maxPages = Math.max(1, options.maxPages ?? 200);
  const items: StreamItem[] = [];
  let continuation: string | undefined;
  let pages = 0;

  while (pages < maxPages) {
    const page = await getStreamContents(transport, session, STATE_STARRED, {
      count: STAR_PAGE_SIZE,
      continuation,
    });
    pages += 1;
    items.push(...page.items);
    const next = page.continuation;
    if (!next || next === continuation) break;
    continuation = next;
  }

  return { items, pages, capped: pages >= maxPages };
}

/**
 * Reads the account into a document.
 *
 * The stamp is `MIGRATION_STAMP_AT` — see its note: a copy claims nothing, so it
 * fills what is missing and never outranks an edit the reader made here.
 */
export async function readCapture(run: MigrationRun): Promise<MigrationCapture> {
  const { transport, session, tier, hostMap, device, onProgress } = run;
  const stamp = { at: MIGRATION_STAMP_AT, rev: 0, by: device };
  const skipped: MigrationSkipped[] = [];
  const problems: string[] = [];

  onProgress?.("arrangement", 0, 1);
  let state: ApiState | null = null;
  let positions: Positions | null = null;
  let prefs: PrefsDoc | null = null;
  try {
    state = await getApiState(transport, session);
  } catch {
    // No adapter, an older adapter, or a dead route: all the same for a copy.
    state = null;
  }
  try {
    positions = await getPositions(transport, session);
  } catch {
    positions = null;
  }
  try {
    prefs = await getPreferences(transport, session);
  } catch {
    prefs = null;
  }
  const arrangement = captureArrangement({ state, positions, prefs, stamp });
  skipped.push(...arrangement.skipped);
  onProgress?.("arrangement", 1, 1);

  // The whole library, not the part GReader is willing to name. `subscription/list`
  // stops at priority -10, which is exactly where Hidden Categories puts a feed, so
  // it answers with the visible 226 of the owner's 1,274. The adapter's route is the
  // same list with nothing dropped; a server without one falls back to GReader.
  onProgress?.("feeds", 0, 1);
  let subs: Subscription[] = [];
  let feedsFrom: "adapter" | "greader" = "greader";
  if (state !== null) {
    try {
      subs = (await getApiSubscriptions(transport, session)).subscriptions;
      feedsFrom = "adapter";
    } catch {
      subs = await listSubscriptions(transport, session);
    }
  } else {
    subs = await listSubscriptions(transport, session);
  }
  const structure = captureStructure(subs, stamp, hostMap);
  skipped.push(...structure.skipped);
  onProgress?.("feeds", 1, 1);

  let marks: SyncSnapshot["marks"] = {};
  let stars = 0;
  let starPages = 0;
  if (tier !== "structure") {
    onProgress?.("stars", 0, 1);
    try {
      const walked = await readStars(transport, session, { maxPages: run.maxStarPages });
      marks = captureStars(walked.items, stamp, isStarred);
      stars = Object.keys(marks).length;
      starPages = walked.pages;
      if (walked.capped) {
        problems.push(
          `Only the first ${walked.pages} pages of stars were read; the rest stay on the server.`,
        );
      }
    } catch (error) {
      problems.push(`The starred list could not be read: ${messageOf(error)}`);
    }
    onProgress?.("stars", 1, 1);
  }

  const snapshot = emptySnapshot(device, stamp.at);
  snapshot.feeds = structure.feeds;
  snapshot.folders = structure.folders;
  snapshot.marks = marks;
  snapshot.sidebar = arrangement.sidebar;
  snapshot.prefs = arrangement.prefs;

  const adapter = state !== null;
  return {
    snapshot,
    source: {
      feeds: Object.keys(structure.feeds).length,
      folders: Object.keys(structure.folders).length,
      hidden: arrangementsHidden(arrangement.sidebar),
      pins: arrangement.sidebar?.pins.length ?? 0,
      stars,
      starPages,
      indentPx: arrangement.sidebar?.indentPx ?? null,
      adapter,
      feedsFrom,
    },
    skipped,
    rewrites: structure.rewrites,
    unreachable: structure.unreachable,
    problems,
  };
}

/** The hidden count, from whichever half of the sidebar answered. */
function arrangementsHidden(sidebar: SyncSnapshot["sidebar"]): number {
  return sidebar?.hidden.length ?? 0;
}

/**
 * The arrangement without the stamp it travelled with.
 *
 * The stamp belongs to the document, not to what the reader arranged: adopting it
 * would put this copy's second and name into the device's own state, where the
 * next build would carry it out as though the reader had written it.
 */
function arrangementOf(record: SyncSnapshot["sidebar"]): SidebarDoc {
  const doc = { ...(record as unknown as SidebarDoc & Partial<RecordStamp>) };
  delete doc.at;
  delete doc.rev;
  delete doc.by;
  return doc as SidebarDoc;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Reads the account and works out what the copy would change — writes nothing.
 *
 * The preview is the capture plus the plan, and the capture is what the confirm
 * press then applies: reading the server twice, once to plan and once to copy,
 * would double the requests and let the two answers disagree.
 */
export async function previewMigration(
  run: MigrationRun,
): Promise<{ plan: MigrationPlan; capture: MigrationCapture; local: SyncSnapshot }> {
  const capture = await readCapture(run);
  const local = await localSnapshot({
    store: run.store,
    device: run.device,
    base: null,
    prefs: run.prefs,
  });
  return { plan: planMigration(capture, local), capture, local };
}

/**
 * Merges a capture the preview already took into this device's library.
 *
 * `base` is null on purpose: a server is a stranger to a local library, exactly
 * like an archive is, and the three-way merge with no agreement is the rule that
 * already exists for that case.
 */
export async function applyCapture(run: MigrationRun, capture: MigrationCapture): Promise<MigrationResult> {
  const source = { store: run.store, device: run.device, base: null, prefs: run.prefs };
  const local = await localSnapshot(source);
  const plan = planMigration(capture, local);

  run.onProgress?.("merge", 0, 1);
  const merged = await integrateSnapshot(source, local, capture.snapshot);
  // The engine's merge orders records by their stamps, and a device's own
  // arrangement is always stamped now even when it holds nothing. So the copy
  // fills an arrangement that says nothing — once, here, at the one place that
  // knows the copy is an explicit act — and leaves one that says something.
  const localSidebar = run.prefs.sidebar?.local ?? null;
  if (capture.snapshot.sidebar !== null && sidebarIsEmpty(localSidebar)) {
    run.prefs.sidebar?.adopt(arrangementOf(capture.snapshot.sidebar));
  }
  run.onProgress?.("merge", 1, 1);

  return {
    plan,
    capture,
    snapshot: merged.snapshot,
    conflicts: merged.conflicts,
    applied: merged.applied,
    problems: capture.problems,
  };
}

/** One press, no preview: read the account and merge it in. */
export async function migrateFromServer(run: MigrationRun): Promise<MigrationResult> {
  return applyCapture(run, await readCapture(run));
}
