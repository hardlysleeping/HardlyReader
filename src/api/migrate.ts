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
import type { HiddenCategoriesState, FavoritesState, SidebarIndentState } from "./hardlyread";
import type { Positions } from "../lib/positions";
import type { PrefsDoc } from "../lib/prefs-sync";
import { emptyPrefs } from "../lib/prefs-sync";
import type { SyncSnapshot, RecordStamp, SyncedMark } from "./local/sync";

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
}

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
  marksLanded: number;
  marksSkipped: number;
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

/** One line for the panel: what the number of feeds means, in plain words. */
export function describeMigration(plan: MigrationPlan): string {
  const feeds = `${plan.feedsToAdd.length} feed${plan.feedsToAdd.length === 1 ? "" : "s"}`;
  const known = plan.feedsKnown > 0 ? `, ${plan.feedsKnown} already here` : "";
  const folders = `${plan.foldersToAdd.length} folder${plan.foldersToAdd.length === 1 ? "" : "s"}`;
  const stars = plan.marksLanded > 0 ? `, ${plan.marksLanded} stars` : "";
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
    },
    skipped: [],
  };
}

/* Re-exported for the modules that build a capture, so they import one file. */
export type { HiddenCategoriesState, FavoritesState, SidebarIndentState, Positions, PrefsDoc };
export type { SyncSnapshot, RecordStamp, SyncedMark, Subscription, Tag, StreamItem };
