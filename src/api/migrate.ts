/**
 * Copying a server's library onto this device.
 *
 * The reader has two ways to hold a library: a server that crawls for it, and
 * the local store that fetches for itself. Moving between them was a hand-made
 * archive, which carries feeds and nothing about how the reader had arranged
 * them. This module is the other direction of that door: a *capture*, taken from
 * the server's own reads, shaped exactly like the document an archive holds so
 * that the existing merge does the work.
 *
 * Three rules hold the whole thing together.
 *
 * **It reads, it never writes.** Every server call here is a GET. The file
 * imports nothing that can mutate a server, and `tests/unit/migrate-readonly.mjs`
 * holds that line statically, because a copy that changed the thing it copied
 * would be the one bug nobody could undo.
 *
 * **History does not travel.** Feeds, folders, the arrangement and the reading
 * list are small; 217,780 articles are not. A copy moves structure and state,
 * and the bodies arrive afterwards by fetching, like any other subscription.
 *
 * **A missing answer is not an empty one.** A server without the adapter has
 * said nothing about hidden categories, which is different from having hidden
 * none of them. Anything absent stays `null` all the way into the document, and
 * a `null` sidebar merges as "this device said nothing" rather than "hide
 * everything".
 *
 * The page is written in two layers on purpose: the planning half (`planMigration`)
 * is pure and testable against fixtures, and the source half (`migrate-source.ts`)
 * is the only part that knows a `Transport` exists.
 */
import type { Session, StreamItem, Subscription, Tag, Transport } from "./freshrss";
import type { ApiState, HiddenCategoriesState, FavoritesState, SidebarIndentState } from "./hardlyread";
import type { Positions } from "../lib/positions";
import type { SidebarDoc } from "../lib/sidebar-doc";
import type { PrefsDoc } from "../lib/prefs-sync";
import { emptyPrefs } from "../lib/prefs-sync";
import type { ApplyReport, SyncSnapshot, RecordStamp, SyncedMark } from "./local/sync";

/**
 * How much of the server a copy takes.
 *
 * `structure` is the library's shape: feeds, folders, the arrangement, the
 * preferences. `stars` adds the reading list, which costs one paginated walk.
 * `content` adds the first crawl afterwards — the part that makes the library
 * readable rather than merely organised, and the part that is desktop-only
 * (`refresh.ts`'s bounded pass, task 9 of the plan).
 *
 * Deliberately not a boolean: "copy everything" is the phrase that made the old
 * archive sound complete, and the one thing this can never copy is history.
 */
export const MIGRATION_TIERS = ["structure", "stars", "content"] as const;
export type MigrationTier = (typeof MIGRATION_TIERS)[number];

/**
 * Where a feed's host should point on this network.
 *
 * Keys are matched against a feed URL's origin, then its host:port, then its
 * host — the first match wins, so `pol-ler:8088` can be mapped without also
 * rewriting every other feed on `pol-ler`. A map is supplied by the reader, never
 * inferred, because guessing an address is how a library silently stops fetching.
 */
export type HostMap = Readonly<Record<string, string>>;

/** What a copy is told to do, and where it reads from. */
export interface MigrationOptions {
  /** The account being copied. It is not the focused profile, by construction. */
  session: Session;
  transport: Transport;
  tier: MigrationTier;
  hostMap: HostMap;
  /** Seconds; fixed by tests, absent in the app. */
  now?: number;
}

/**
 * What the server actually held, counted as the panel will say it.
 *
 * The numbers are the *source*, not the result: a star for an article this
 * device does not hold is counted here and reported as skipped by the merge.
 */
export interface MigrationSource {
  feeds: number;
  folders: number;
  /** Hidden categories, as the adapter knew them. 0 when there is no adapter. */
  hidden: number;
  /** Pinned (favourite) categories. */
  pins: number;
  stars: number;
  /** Pages the starred walk took; 1 even for an empty list. */
  starPages: number;
  /** The adapter's indent, or `null` when it never said. */
  indentPx: number | null;
  /** False when the server has no `/v1/*` routes: feeds and nothing else. */
  adapter: boolean;
  /**
   * Which list the feeds came from.
   *
   * GReader's own subscription list stops at priority -10, and Hidden Categories
   * puts a feed there while its category is hidden — so on the owner's server
   * GReader says 226 feeds and the adapter says 1,274. `adapter` here means the
   * copy saw the whole library, hidden rows included, and can reproduce the
   * arrangement instead of copying only what was on screen.
   */
  feedsFrom: "adapter" | "greader";
}

/** Something the copy could not carry, and why, with a count so it can be summed. */
export interface MigrationSkipped {
  reason: string;
  count: number;
}

/** The document, plus what it was built from. */
export interface MigrationCapture {
  snapshot: SyncSnapshot;
  source: MigrationSource;
  skipped: MigrationSkipped[];
  /** Addresses the host map moved, as the preview shows them. */
  rewrites: { from: string; to: string }[];
  /** Feeds whose host only resolves from the server, left as the server spells them. */
  unreachable: string[];
  /**
   * Reads that failed without failing the copy — a starred list the server would
   * not page, a walk that hit its page cap. Shown in the result, never swallowed.
   */
  problems: string[];
}

/**
 * The second a copy stamps its records with.
 *
 * One, not now. A copy is a stranger: it knows the server's *shape*, not when the
 * reader last touched anything here, and a record stamped at the current second
 * would outrank an edit the reader made five minutes ago and quietly undo it. At
 * second one it is later than nothing — which is all it needs to fill an empty
 * library — and earlier than every real edit, so running the copy twice changes
 * nothing the second time.
 *
 * Zero is not usable: `parseSyncedSidebar` drops a record with no stamp, and an
 * arrangement is exactly what a copy is here to carry.
 */
export const MIGRATION_STAMP_AT = 1;


/**
 * What a copy would do, before it does it.
 *
 * This is the preview, and it exists because the two things that go wrong with a
 * copy are both invisible until afterwards: feeds whose host only resolves on the
 * server's own network, and marks that have nothing to land on.
 */
export interface MigrationPlan {
  /** Feed URLs this learned about, in server order. */
  feedsToAdd: string[];
  /** How many of the source's feeds this library already holds, by URL. */
  feedsKnown: number;
  foldersToAdd: string[];
  /** Mapped address changes, as shown in the preview. */
  rewrites: { from: string; to: string }[];
  /**
   * Feeds whose host looks like it only resolves from the server (a single-label
   * hostname, or a private address), left as the server spells them unless the
   * reader supplied a map entry. Never guessed at.
   */
  unreachable: string[];
  /**
   * Stars in the capture. Where they land is decided by the merge, not here: a
   * star whose article this device has not fetched is counted as skipped by
   * `applySnapshot`, and inventing an estimate in the preview would be a promise
   * the apply has to break.
   */
  stars: number;
  /** Sentences the panel shows verbatim, in the order it shows them. */
  warnings: string[];
}

/**
 * The four things a copy cannot bring, in the words the panel uses.
 *
 * Kept as data rather than prose in the component so the same sentences appear
 * in the docs, the panel and the result line — and so a future milestone that
 * implements one of them has one constant to delete.
 */
export const MIGRATION_UNSUPPORTED: readonly string[] = [
  "Article history stays on the server. Bodies arrive as the feeds are fetched.",
  "Read marks for articles this device has not fetched have nothing to land on.",
  "CrossSite people, pol-ler scraper definitions and person-category rules have no local equivalent.",
  "Feed priorities the server enforces are not copied; only the hidden set is.",
];

/**
 * True when a device's arrangement says nothing.
 *
 * The engine's merge compares stamps, and a reader's own arrangement is always
 * stamped *now* — `sidebarDoc()` returns a document whether or not anything was
 * ever arranged. So a copy stamped second one can never win an argument with an
 * empty one, and the hidden set, the pins and the indent would be captured,
 * reported and then dropped. That is what this predicate is for: an arrangement
 * with nothing in it is not an opinion, and a copy may fill it.
 */
export function sidebarIsEmpty(doc: SidebarDoc | null): boolean {
  if (doc === null) return true;
  return (
    doc.hidden.length === 0 &&
    doc.pins.length === 0 &&
    doc.pinFeeds.length === 0 &&
    doc.indentPx === null &&
    doc.feedOrder.length === 0 &&
    doc.categoryOrder.length === 0
  );
}

/** One line for the panel: what the number of feeds means, in plain words. */
export function describeMigration(plan: MigrationPlan): string {
  const feeds = `${plan.feedsToAdd.length} feed${plan.feedsToAdd.length === 1 ? "" : "s"}`;
  const known = plan.feedsKnown > 0 ? `, ${plan.feedsKnown} already here` : "";
  const folders = `${plan.foldersToAdd.length} folder${plan.foldersToAdd.length === 1 ? "" : "s"}`;
  const stars = plan.stars > 0 ? `, ${plan.stars} star${plan.stars === 1 ? "" : "s"}` : "";
  const unreachable =
    plan.unreachable.length > 0
      ? ` — ${plan.unreachable.length} feed${plan.unreachable.length === 1 ? "" : "s"} need an address on this network`
      : "";
  return `${feeds}${known}, ${folders}${stars}${unreachable}`;
}

/** A capture with nothing in it, for a test fixture or a server that answered 404 everywhere. */
export function emptyCapture(device = "", writtenAt = 0): MigrationCapture {
  return {
    snapshot: {
      version: 0,
      device,
      writtenAt,
      feeds: {},
      folders: {},
      redirects: {},
      marks: {},
      prefs: emptyPrefs(),
      sidebar: null,
      place: null,
    },
    source: {
      feeds: 0,
      folders: 0,
      hidden: 0,
      pins: 0,
      stars: 0,
      starPages: 0,
      indentPx: null,
      adapter: false,
      feedsFrom: "greader",
    },
    skipped: [],
    rewrites: [],
    unreachable: [],
    problems: [],
  };
}

/* ---------------------------------------------------------------------------
 * Feeds and folders
 * ------------------------------------------------------------------------- */

/**
 * True when a hostname only means something from the server's own side.
 *
 * The case this exists for is `pol-ler`, which is a container name: FreshRSS
 * reaches it because the two containers share a Docker network, and nothing else
 * on earth resolves it. A copy that subscribed that URL would look successful and
 * never fetch again, so the planner lists these and refuses to pretend.
 *
 * A dotted name, a public address and an IPv6 address are all left alone — this
 * is a warning, not a validation. `localhost` counts as unreachable on purpose:
 * it is a loopback on whichever machine reads the URL, and the server's loopback
 * is not this device's.
 */
export function hostLooksLocal(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
  const host = parsed.hostname.toLowerCase();
  if (host === "localhost" || host === "localhost.localdomain") return true;
  if (host.startsWith("[") || host.includes(":")) return false;
  if (/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|127\.)/.test(host)) return true;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return false;
  return !host.includes(".");
}

/**
 * The address a feed should be subscribed at on this network, or `null`.
 *
 * Keys are tried as origin (`http://pol-ler:8088`), then `host:port`, then host,
 * so one entry can move every feed behind a service without touching the paths.
 * A target that carries a scheme replaces the whole origin; one without keeps the
 * feed's own scheme, which is what makes `{"pol-ler:8088": "100.79.162.94:8088"}`
 * work for both http and https sources.
 */
export function rewriteUrl(url: string, hostMap: HostMap): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  for (const key of [parsed.origin, parsed.host, parsed.hostname]) {
    const target = hostMap[key];
    if (!target || target.trim() === "") continue;
    if (target.includes("://")) {
      const base = target.replace(/\/+$/, "");
      return `${base}${parsed.pathname}${parsed.search}`;
    }
    parsed.host = target.trim();
    return parsed.toString();
  }
  return null;
}

/**
 * A feed's address, or null when the server did not name one.
 *
 * GReader puts the URL in the id (`feed/https://…`), and the adapter puts a
 * *number* there (`feed/50`) with the address in `url` — measured against a live
 * server, 2026-12-05. So the id is used when what follows `feed/` is an absolute
 * address, and `url` is the fallback. A row with neither is dropped rather than
 * subscribed as a bare id, which the store refuses anyway ("50" is not a web
 * address) and which would abort the whole copy halfway through.
 */
function feedUrlOf(sub: Subscription): string | null {
  const id = typeof sub.id === "string" ? sub.id.trim() : "";
  const fromId = id.startsWith("feed/") ? id.slice("feed/".length).trim() : "";
  if (isWebAddress(fromId)) return fromId;
  const fromUrl = typeof sub.url === "string" ? sub.url.trim() : "";
  if (isWebAddress(fromUrl)) return fromUrl;
  return null;
}

/** http(s) and absolute: what the local store will accept as a subscription. */
function isWebAddress(value: string): boolean {
  if (!/^https?:\/\//i.test(value)) return false;
  try {
    new URL(value);
    return true;
  } catch {
    return false;
  }
}

/** A feed's folder: the first non-empty category label, because the local model holds one. */
function folderOf(sub: Subscription): string | null {
  for (const category of sub.categories ?? []) {
    const label = typeof category?.label === "string" ? category.label.trim() : "";
    if (label !== "") return label;
  }
  return null;
}

/** The library's shape, plus what the addresses cost. */
export interface StructureCapture {
  feeds: SyncSnapshot["feeds"];
  folders: SyncSnapshot["folders"];
  rewrites: { from: string; to: string }[];
  /** Feed URLs as the server spells them whose host cannot resolve off its network. */
  unreachable: string[];
  /** Rows the server listed without an address this device could subscribe to. */
  skipped: MigrationSkipped[];
}

/**
 * Subscriptions and categories become the document's feeds and folders.
 *
 * A feed already subscribed at the rewritten address is not duplicated: the key
 * *is* the address, so the host map runs before the record is keyed. That is also
 * why the map is applied here rather than in the merge.
 */
export function captureStructure(
  subs: readonly Subscription[],
  stamp: RecordStamp,
  hostMap: HostMap = {},
): StructureCapture {
  const feeds: SyncSnapshot["feeds"] = {};
  const folders: SyncSnapshot["folders"] = {};
  const rewrites: { from: string; to: string }[] = [];
  const unreachable: string[] = [];
  const skipped: MigrationSkipped[] = [];
  let nameless = 0;

  for (const sub of subs) {
    const asServerHasIt = feedUrlOf(sub);
    if (asServerHasIt === null) {
      nameless += 1;
      continue;
    }
    const rewritten = rewriteUrl(asServerHasIt, hostMap);
    const url = rewritten ?? asServerHasIt;
    if (rewritten !== null && rewritten !== asServerHasIt) {
      rewrites.push({ from: asServerHasIt, to: rewritten });
    } else if (hostLooksLocal(asServerHasIt)) {
      unreachable.push(asServerHasIt);
    }
    if (feeds[url] !== undefined) continue;

    const folder = folderOf(sub);
    if (folder !== null && folders[folder] === undefined) {
      folders[folder] = { createdAt: stamp.at, removed: false, ...stamp };
    }
    const title = typeof sub.title === "string" ? sub.title.trim() : "";
    feeds[url] = {
      title: title === "" ? url : title,
      titleSource: title === "" ? "url" : "feed",
      folder,
      addedAt: stamp.at,
      removed: false,
      ...stamp,
    };
  }

  if (nameless > 0) {
    skipped.push({ reason: "subscriptions the server listed without a web address", count: nameless });
  }
  return { feeds, folders, rewrites, unreachable, skipped };
}

/* ---------------------------------------------------------------------------
 * The arrangement
 * ------------------------------------------------------------------------- */

/** Everything the adapter said, or `null` where it said nothing. */
export interface ArrangementInput {
  /** One `/v1/state` read: hidden, favourites, indent. */
  state: ApiState | null;
  positions: Positions | null;
  prefs: PrefsDoc | null;
  stamp: RecordStamp;
  /**
   * Maps one of the server's ids to the key this library uses for the same row.
   *
   * The two id spaces are not the same: positions carry the server's ids, and the
   * sidebar is keyed by whatever the local library calls the row. Rather than
   * guess, the caller supplies the mapping and an unmapped id is dropped and
   * counted — an order that silently points at nothing is worse than no order.
   */
  keyOf?: (serverId: string) => string | null;
}

/**
 * The sidebar and the preferences, or `null` where the server never answered.
 *
 * `sidebar` is null when there is neither an adapter nor positions: that is
 * "nothing was said", which merges as this device saying nothing. An *empty*
 * document would mean the reader had hidden nothing and pinned nothing, and
 * overwriting a real arrangement with it is the failure this guard prevents.
 */
export function captureArrangement(
  input: ArrangementInput,
): Pick<SyncSnapshot, "sidebar" | "prefs"> & { skipped: MigrationSkipped[] } {
  const { state, positions, prefs, stamp } = input;
  const keyOf = input.keyOf ?? ((id: string) => id);
  const skipped: MigrationSkipped[] = [];
  const sidebar = state === null && positions === null ? null : buildSidebar(input, keyOf, skipped);
  return { sidebar, prefs: prefs ?? emptyPrefs(), skipped };
}

/** The arrangement itself, from whichever half answered. */
function buildSidebar(
  input: ArrangementInput,
  keyOf: (serverId: string) => string | null,
  skipped: MigrationSkipped[],
): SyncSnapshot["sidebar"] {
  const { state, positions, stamp } = input;
  const hiddenNames: string[] = [];
  const hiddenKeys: string[] = [];
  const pinKeys: string[] = [];

  if (state !== null && state.hiddenCategories?.available) {
    const categories = state.hiddenCategories.categories ?? [];
    for (const category of categories) {
      if (category.hidden) hiddenNames.push(category.name);
    }
    for (const id of state.hiddenCategories.hiddenIds ?? []) {
      const named = categories.find((category) => category.id === id);
      if (named) hiddenKeys.push(named.name);
    }
  }
  if (state !== null && state.favorites?.available) {
    const categories = state.favorites.categories ?? [];
    for (const id of state.favorites.ids ?? []) {
      const named = categories.find((category) => category.id === id);
      if (named) pinKeys.push(named.name);
    }
  }

  let feedOrder: string[] = [];
  let categoryOrder: string[] = [];
  if (positions !== null) {
    const dropped = { feeds: 0, categories: 0 };
    feedOrder = [];
    for (const serverId of positions.feeds ?? []) {
      const key = keyOf(serverId);
      if (key === null) dropped.feeds += 1;
      else feedOrder.push(key);
    }
    categoryOrder = [];
    for (const serverId of positions.categories ?? []) {
      const key = keyOf(serverId);
      if (key === null) dropped.categories += 1;
      else categoryOrder.push(key);
    }
    if (dropped.feeds > 0) {
      skipped.push({ reason: "feed positions this library has no row for", count: dropped.feeds });
    }
    if (dropped.categories > 0) {
      skipped.push({ reason: "category positions this library has no row for", count: dropped.categories });
    }
  }

  return {
    hidden: hiddenKeys.length > 0 ? hiddenKeys : hiddenNames,
    hiddenView: state?.hiddenCategories?.available ? state.hiddenCategories.view : "hidden",
    pins: pinKeys,
    pinFeeds: [],
    pinView: state?.favorites?.available ? (state.favorites.view ?? "all") : "all",
    indentPx: state?.sidebarIndent?.available ? state.sidebarIndent.px : null,
    feedOrder,
    categoryOrder,
    ...stamp,
  };
}

/* ---------------------------------------------------------------------------
 * The reading list
 * ------------------------------------------------------------------------- */

/**
 * Starred articles become marks.
 *
 * Only the starred register is written: read is this device's own business and a
 * read mark for an article it has not fetched has nothing to land on. A star is
 * different in kind — it is a list the reader made, and the merge reports how many
 * of them found their article (`marksSkipped`).
 */
export function captureStars(
  items: readonly StreamItem[],
  stamp: RecordStamp,
  isStarred: (item: StreamItem) => boolean,
): SyncSnapshot["marks"] {
  const marks: SyncSnapshot["marks"] = {};
  for (const item of items) {
    const id = typeof item.id === "string" ? item.id.trim() : "";
    if (id === "" || !isStarred(item)) continue;
    const existing = marks[id];
    if (existing !== undefined) continue;
    marks[id] = {
      read: false,
      readAt: 0,
      starred: true,
      starredAt: stamp.at,
      rev: stamp.rev,
      by: stamp.by,
    };
  }
  return marks;
}

/* ---------------------------------------------------------------------------
 * The preview
 * ------------------------------------------------------------------------- */

/**
 * What this copy would change here, said before it changes anything.
 *
 * Two questions, and both are the kind that go wrong silently: which feeds are
 * new (so the count is not a lie about an empty library), and which addresses
 * cannot work from this device. Nothing here estimates stars — the merge is the
 * only thing that knows which of them have an article to land on.
 */
export function planMigration(capture: MigrationCapture, local: SyncSnapshot): MigrationPlan {
  const liveFeeds = new Set(
    Object.entries(local.feeds)
      .filter(([, record]) => !record.removed)
      .map(([url]) => url),
  );
  const liveFolders = new Set(
    Object.entries(local.folders)
      .filter(([, record]) => !record.removed)
      .map(([name]) => name),
  );

  const allFeeds = Object.keys(capture.snapshot.feeds);
  const feedsToAdd = allFeeds.filter((url) => !liveFeeds.has(url));
  const foldersToAdd = Object.keys(capture.snapshot.folders).filter((name) => !liveFolders.has(name));

  const warnings: string[] = [];
  if (capture.unreachable.length > 0) {
    warnings.push(
      `${capture.unreachable.length} feed${capture.unreachable.length === 1 ? "" : "s"} ` +
        "are subscribed at an address only the server can reach. They will subscribe here and never fetch " +
        "until an address on this network is set for them.",
    );
  }
  if (capture.rewrites.length > 0) {
    warnings.push(
      `${capture.rewrites.length} feed${capture.rewrites.length === 1 ? "" : "s"} will be subscribed at a ` +
        "different address, so they fetch from this device.",
    );
  }
  for (const skip of capture.skipped) {
    warnings.push(`${skip.count} ${skip.reason} will not be carried.`);
  }
  if (capture.source.stars > 0) {
    warnings.push(
      `${capture.source.stars} starred article${capture.source.stars === 1 ? "" : "s"} travel as stars. ` +
        "A star whose article is not on this device yet is skipped and counted, not invented.",
    );
  }
  if (capture.source.feedsFrom === "adapter") {
    warnings.push(
      "The feed list came from the Hardly Read adapter, so feeds inside hidden categories are " +
        "included and their categories travel as hidden.",
    );
  }
  if (!capture.source.adapter) {
    warnings.push(
      "This server has no HardlyReader adapter, so only feeds and folders travel: no hidden categories, " +
        "no pins, no indent, no preferences.",
    );
  }

  return {
    feedsToAdd,
    feedsKnown: allFeeds.length - feedsToAdd.length,
    foldersToAdd,
    rewrites: capture.rewrites,
    unreachable: capture.unreachable,
    stars: capture.source.stars,
    warnings,
  };
}

/**
 * One line for the result: what the merge wrote, and what it could not.
 *
 * Deliberately not `describeImport`: an archive's line answers an archive's
 * questions (manifest, counts of what the file held). A copy has to answer the
 * two the reader is about to notice — how many stars found their article, and how
 * many did not — and a line that omitted the second would read as a loss.
 */
export function describeCopy(applied: ApplyReport, conflicts: number): string {
  const parts: string[] = [];
  const feeds = applied.feedsAdded.length;
  const folders = applied.foldersAdded.length;
  if (feeds > 0) parts.push(`${feeds} feed${feeds === 1 ? "" : "s"} added`);
  if (folders > 0) parts.push(`${folders} folder${folders === 1 ? "" : "s"} added`);
  if (applied.marksApplied > 0) parts.push(`${applied.marksApplied} star${applied.marksApplied === 1 ? "" : "s"} kept`);
  if (feeds === 0 && folders === 0 && applied.marksApplied === 0) parts.push("nothing was new here");
  const skipped =
    applied.marksSkipped > 0
      ? ` ${applied.marksSkipped} star${applied.marksSkipped === 1 ? "" : "s"} had no article here to land on.`
      : "";
  const conflictsLine =
    conflicts > 0 ? ` ${conflicts} item${conflicts === 1 ? "" : "s"} kept this device's copy.` : "";
  return `${parts.join(", ")}.${skipped}${conflictsLine}`.replace(/\s+/g, " ");
}

/* Re-exported for the modules that build a capture, so they import one file. */
export type { ApiState, HiddenCategoriesState, FavoritesState, SidebarIndentState, Positions, PrefsDoc };
export type { SyncSnapshot, RecordStamp, SyncedMark, Subscription, Tag, StreamItem };
