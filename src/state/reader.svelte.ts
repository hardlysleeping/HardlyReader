import { SvelteMap } from "svelte/reactivity";

import { readSessions } from "../api/session";
import type { OpmlFeed } from "../lib/opml";
import { addFeedsMessage, parseFeedUrls, type AddFeedsResult } from "../lib/add-feeds";
import { subscribeFeeds, type FeedEntry } from "../lib/subscribe-feeds";
import { landingItem, step } from "../lib/reading-order";
import { stepIndex } from "../lib/list-view";
import { isNoopDrop, moveInOrder, moveNotice, sortByOrder } from "../lib/feed-order";
import { attemptOrder, cycleIndex } from "../lib/stream-cycle";
import { withState } from "../lib/marks";
import { OFFLINE_COPY, feedsToWarm, keptPage, parseKept, serializeKept } from "../lib/offline-copy";
import { StreamLoads, type StreamLoad } from "../lib/stream-loads";
import { StreamPerf, type StreamSource } from "../lib/stream-perf";
import { StreamScroll } from "../lib/stream-scroll";
import { dwellMs, shouldArmDwell, successorId } from "../lib/dwell";
import { SYNC_IDLE, createSyncTracker, type SyncReport, type SyncState } from "../lib/sync-progress";
import { EMPTY_PLACE, readPlace as readStoredPlace, writePlace as writeStoredPlace, type Place } from "../lib/place";
// Type-only, so it is erased before any suite compiles this file: the sidebar
// document's shape is named once, in `lib/sidebar-doc`, and this is the state
// that fills it in.
import type { PlaceDoc, SidebarDoc } from "../lib/sidebar-doc";
import { floods } from "./floods.svelte";
import { theme } from "./theme.svelte";

import {
  READING_LIST,
  STATE_READ,
  STATE_STARRED,
  editTag,
  getStreamContents,
  getUnreadCounts,
  isRead,
  isStarred,
  listSubscriptions,
  HttpError,
  listTags,
  moveFeed as moveFeedOnServer,
  subscribe,
  unsubscribe,
  type RequestTiming,
  type Session,
  type StreamContents,
  type StreamItem,
  type Subscription,
  type Tag,
} from "../api/freshrss";
import {
  LABEL_PREFIX,
  categoryIdForLabel,
  favoriteIdForLabel,
  isHiddenCategory,
  getApiState as getApiStateFromServer,
  getApiSubscriptions as apiSubscriptions,
  isRouteMissing,
  clampIndentPx,
  getState as getHiddenState,
  setCategoryFavorite as apiSetCategoryFavorite,
  ApiError,
  lockHidden as apiLockHidden,
  setCategoryHidden as apiSetCategoryHidden,
  setHiddenPasscode as apiSetHiddenPasscode,
  unlockHidden as apiUnlockHidden,
  setFavoritesView as apiSetFavoritesView,
  setIndent as apiSetIndent,
  setView as apiSetView,
  SIDEBAR_INDENT_FALLBACK_PX,
  SIDEBAR_INDENT_MAX_PX,
  unavailableFavorites,
  unavailableState,
  type FavoriteView,
  type FavoritesState,
  type HiddenCategoriesState,
  type HiddenView,
  reconcilePositions,
  savePositions,
  type PositionsLists,
  type SidebarIndentState,
} from "../api/hardlyread";
import { transport } from "../api/transport";
import type { QueuedMarks, ReaderBackend, WriteStatus } from "../api/backend";
import {
  profileSlug,
  scopeIdentity,
  serverBackend,
  syncProfile,
  type ReaderProfile,
} from "../api/profile";
import { AccountRegistry } from "../api/registry";
import { AccountAggregate, splitId, type AccountFailure } from "../api/aggregate";
import { countFeeds, groupFeedList, type FeedGroup } from "../lib/feed-groups";
import { feedsOfSource, isSourceStream } from "../lib/sources";
import { readingListOrder } from "../lib/reading-list";
import { readAccountValue, writeAccountValue, type AccountIdentity } from "../lib/account-key";
import {
  clearApiSnapshot,
  readApiSnapshot,
  writeApiSnapshot,
  type AddOnState,
} from "../lib/api-snapshot";
import { resolveIndent } from "../lib/indent";
import { checkCategoryName, feedMenu, categoryMenu, type MenuAction, type MenuModel, type MenuStage, type Point } from "../lib/contextmenu";
import { removal } from "./removal.svelte";
import { feedsOf, findRemoval, type RemovedEntry, type RemovedKind } from "../lib/removal";
import { ledger } from "../lib/extract-ledger";
import { choiceFromMode, modeFromChoice, type FullTextMode } from "../lib/full-text";
import {
  applyFavoritesWrite,
  nextFavoriteView as viewAfter,
  withCategoryFavorite,
  withFavoritesView,
  type FavoritesWriteOutcome,
} from "./favorites";
import {
  effectiveView,
  emptyHidden,
  enforcing,
  hiddenStore,
  isLocallyHidden,
  parseHidden,
  parseHiddenKeepingPasscode,
  resolveHidden,
  showsCategory,
  visibleGroups,
  withHidden,
  type HiddenAuthority,
  type LocalHidden,
} from "./hidden";
import {
  capabilitiesFromState,
  remember,
  resolveAuthority,
  upgradePitch as pitchFor,
  wholeReport,
  type Authority,
  type Capabilities,
  type CapabilityAnswer,
  type CapabilityReport,
  type Feature,
} from "../lib/capabilities";
import { filterByAuthor, filterItems } from "../lib/article-filter";
import { reading } from "./reading.svelte";
import { StreamCache, sameStreamPage } from "./stream-cache";
import {
  arrangeByPins,
  emptyPins,
  nextPinView,
  parsePins,
  withPinned,
  type LocalPins,
  type PinView,
} from "./pins";
import { pruneStreams, readCached, scopeKey, writeCached } from "./persist";
import { withCategoryHidden, withView, type HiddenWriteOutcome } from "./hidden-write";
import type { WriteOutcome } from "./write";

export const PAGE_SIZE = 50;
/** Cached streams stay usable for a minute; after that they revalidate on open. */
const STREAM_CACHE_TTL_MS = 60_000;
const STREAM_CACHE_MAX = 20;
/** How long a confirmation of a landed action stays on screen. */
const NOTICE_MS = 2800;
/** Speculative fetches never exceed this many concurrent requests. */
const PREFETCH_MAX_INFLIGHT = 2;
/** How many streams keep a scroll position, so going back lands where it was. */
const STREAM_SCROLL_MAX = 40;
/** A guess older than this is not worth waiting on when its feed is opened. */
const PREFETCH_USE_MS = 10_000;
/** A guess that has not answered by now is abandoned, so its slot is free. */
const PREFETCH_TIMEOUT_MS = 15_000;
/** Past this many feeds, categories start folded so the sidebar draws quickly. */
const LARGE_SIDEBAR_FEEDS = 150;

/**
 * The base of the one blob this device keeps for an account.
 *
 * Pins, the categories folded shut (the local hidden set), the indent chosen here
 * and the arrangement all share it, because they are written together on every
 * change: one key is one atomic write. It used to carry `serverUrl|email` in its
 * name, which put an address in a storage key; the account's copy is a hashed slug
 * now, and a pre-scoping blob is adopted once by the account it named.
 */
const PREFS_BASE = "hardlyreader.prefs.v1";

/** When each feed's last page was kept on this device, per account. */
const KEPT_BASE = "hardlyreader.offline-copy.v1";

interface DiskStream {
  items: StreamItem[];
  continuation?: string;
}

interface SidebarSnapshot {
  subscriptions: Subscription[];
  tags: Tag[];
  counts: { id: string; count: number }[];
  api?: {
    hiddenCategories: HiddenCategoriesState;
    favorites: FavoritesState;
    sidebarIndent: SidebarIndentState;
  };
}

/**
 * How old a remembered sidebar may be and still stand in for the server's rows.
 *
 * Seven days. It is a policy, not a tuning knob: the copy is only a prediction
 * of what to draw while the real list is in flight, so it is worth less the
 * older it is — a week is ample time for the server to add, delete or
 * recategorise feeds, and a row that has been wrong that long is worse than the
 * blank the catch-up paint fills a moment later. Past the cap the copy is
 * refused and the sidebar waits for the server, exactly as it did before this
 * existed.
 */
const SIDEBAR_REMEMBERED_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * The last sidebar the server really sent, kept in memory for one account.
 *
 * `hydrateSidebar` fills this once from the disk snapshot, and every successful
 * `loadSidebar` replaces it with the answer, so it is always either what the
 * server said or this device's recording of it. `key` is the account's own
 * storage scope: two logins never share a copy, and a copy whose scope no longer
 * matches the session is never drawn. `at` is when the rows were captured — the
 * disk blob's write time when they were read back, now when the server answered.
 *
 * In memory because the reveal path cannot wait: `readCached` is an IndexedDB
 * round trip, and the first paint after a reveal must not await anything.
 */
interface RememberedSidebar {
  key: string;
  subscriptions: Subscription[];
  counts: { id: string; count: number }[];
  at: number;
}

/** Abort surfaces as a DOMException; it is not an error worth showing. */
function aborted(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

export interface CategoryGroup {
  id: string;
  label: string;
  feeds: Subscription[];
}

/**
 * One account's sidebar, as that account's server answered it.
 *
 * The focused account's rows live in the reader's own state (`subscriptions`,
 * `counts`); this is the copy beside them, so Pane 1 can draw a second account's
 * categories without the window switching account to look at them.
 */
export interface AccountSidebar {
  slug: string;
  label: string;
  kind: "greader" | "local";
  categories: FeedGroup[];
  counts: Map<string, number>;
  /** Why this account's rows could not be read, when they could not. */
  error: string | null;
}

/** What the open menu is about. It decides which items the menu draws. */
type MenuTarget =
  | { kind: "category"; label: string }
  | { kind: "feed"; id: string; title: string };

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** A post's time in milliseconds, whichever field the feed filled in. */
function timestampOf(item: StreamItem): number {
  if (item.timestampUsec !== undefined) {
    const usec = Number(item.timestampUsec);
    if (Number.isFinite(usec)) return usec / 1000;
  }
  return (item.published ?? 0) * 1000;
}

/** Labels on an item that correspond to a category stream. */
function itemCategories(item: StreamItem): string[] {
  return (item.categories ?? []).filter((c) => c.startsWith("user/-/label/"));
}

/**
 * What to say when a lock call fails.
 *
 * `route_not_found` is not the user's problem to decode: it means the deployed
 * extension predates the app's lock route, and the server's own words for that
 * are "Unknown route." — which sounds like the app is broken rather than the
 * server being behind.
 */
export function lockFailure(error: unknown): string {
  if (error instanceof ApiError && error.code === "route_not_found") {
    return "This server's Hardly Read extension has no lock route yet — update the extension on the server.";
  }
  if (error instanceof ApiError) return error.message;
  return "Could not lock. Nothing was changed.";
}

/**
 * What a reader is made with.
 *
 * The account's reader is made with nothing and builds its own cache. A split
 * pane is made with `pane: true` and the account's cache, so two panes on one
 * feed cost one fetch and hold the same rows — and so the pane knows it is not
 * the one that owns the sidebar, the remembered place or the extension state.
 */
export interface ReaderDeps {
  /** The stream cache to share with the reader beside this one. */
  cache?: StreamCache;
  /** True for a reader drawn beside the account's own, in a split. */
  pane?: boolean;
}

export class ReaderState {
  /**
   * What a reader needs from whatever made it.
   *
   * The one in `src/state/reader.svelte.ts`'s export is the account's own; a
   * split pane makes a second one beside it, and the only things it must share
   * are the articles already fetched and the answer about one post's read or
   * starred state. Everything else it copies at birth (see `seedFrom`).
   */
  private readonly isPane: boolean;
  /**
   * Articles already fetched, keyed by stream.
   *
   * Switching category or feed used to wait for a round-trip every time, which is
   * what made the sidebar feel slow. A cached stream paints immediately and is
   * revalidated in the background, so the common case costs nothing.
   *
   * Handed in by `deps` for the readers beside this one in a split: two panes on
   * one feed are one fetch, and the rows they hold are the same rows.
   *
   * Filled by the constructor rather than here, so a pane can be handed the
   * account's own cache (see `ReaderDeps`).
   */
  private streamCache: StreamCache;
  /** Told when a pane's scroll moved, so the arrangement is written down. */
  onPanePlace: (() => void) | null = null;
  /** The readers showing the same posts, for a read or a star made in one of them. */
  private mirrors: ReaderState[] = [];

  constructor(deps: ReaderDeps = {}) {
    this.isPane = deps.pane === true;
    this.streamCache = deps.cache ?? new StreamCache(STREAM_CACHE_TTL_MS, STREAM_CACHE_MAX);
  }

  session = $state<Session | null>(null);

  /**
   * Who is reading, and the backend that answers them.
   *
   * `session` stays for the code that genuinely needs a server — the FreshRSS
   * extension routes, pairing, change-watch — and is `null` for a library on
   * this device. Every read and write of an article, a stream or a subscription
   * goes through `backend` instead, so the same store drives both.
   */
  profile = $state<ReaderProfile | null>(null);
  backend = $state<ReaderBackend | null>(null);

  /**
   * Every account this window knows, and the one it is reading.
   *
   * `profile` is a *pointer* into this set, not the set: one account is focused —
   * it is whose streams, preferences and panes are on screen — while the rest are
   * still signed in and still answerable by slug. The registry is the storage (it
   * never mutates a profile, and dropping an account drops its queued marks with
   * it); `accountList` is the same set as a rune, because Pane 1 draws it and a
   * plain `Map` would not repaint.
   *
   * Nothing else may write `accountList`: it is a mirror, and a second writer is
   * how the list and the registry start disagreeing about who is signed in.
   */
  private readonly accounts = new AccountRegistry();
  accountList = $state<ReaderProfile[]>([]);

  /**
   * The set, seen as one thing to read from, write to and refresh.
   *
   * Built once from the registry because it holds nothing of its own: every
   * question it answers it answers by asking a slug's backend, so a new instance
   * per call would be the same object with a different address.
   */
  private readonly aggregate = new AccountAggregate(this.accounts);

  /**
   * The accounts a fan-out refresh could not reach, and why.
   *
   * One entry per account, drawn beside the sync control: "3 of 4 fetched, this one
   * did not, here is what it said" is the only honest summary when several accounts
   * share a button. Cleared by the next fan-out that has nothing to report, so a
   * failure does not outlive its cause.
   */
  accountErrors = $state<AccountFailure[]>([]);

  /** The fan-out in flight: one at a time, however many callers ask. */
  private refreshingAll: Promise<void> | null = null;

  /**
   * True while a fan-out is running, for anything deciding whether to start another.
   *
   * The sync bar's `active` is not enough: the other accounts are being fetched
   * before the focused one's pass begins the bar, and a timer that read only the
   * bar would start a second fan-out inside the first.
   */
  get refreshingEveryAccount(): boolean {
    return this.refreshingAll !== null;
  }

  /**
   * Every account's rows, by slug — what Pane 1 draws under an account's band.
   *
   * The focused account's sidebar is already the reader's own state; this is the
   * copy beside it, so a second account's categories can be drawn without switching
   * the window to that account. Read-only by design: pins, hidden categories and
   * feed order are each account's own answers, and this window does not compose
   * them for an account it is not reading.
   */
  accountSidebars = $state<Record<string, AccountSidebar>>({});

  /** Which account bands Pane 1 has open. The focused account's tree is always drawn. */
  openAccountGroups = $state<string[]>([]);

  /**
   * The account sections of the merged column, in Pane 1's order.
   *
   * Empty whenever the column is one account's — every feed, every category, and
   * every stream in a window with a single account. The posts list draws a heading
   * over each section and nothing at all when this is empty.
   */
  mergedSections = $state<{ key: string; label: string; items: StreamItem[] }[]>([]);

  /**
   * Where the next page begins, per account.
   *
   * A merged column has no single `continuation` — each account pages at its own
   * pace — so "more" is one cursor per account, and an account that has run out is
   * absent from this map. Nothing here is cached: a merged page is never remembered
   * (see `rememberStream`), so the column is the only thing holding a position.
   */
  mergedCursors = $state<Record<string, string>>({});

  /**
   * True when an account is counted as one.
   *
   * **A server always is.** It was signed in on purpose; whether its tree has come
   * back yet, or whether it happens to hold no feeds, is not a reason to leave it out
   * of a column that is meant to hold what it answers — and a subscription list that
   * failed to load must not silently drop an account from the merge.
   *
   * **The library on this device is only an account when it holds a feed.** It is
   * always filed — it is where a first feed goes — so an empty one beside a single
   * server would otherwise be the second account that turns bands and headings on
   * for a reader who has one account (owner, 2026-11-03: *"only show/use account
   * rows if multiple accounts are being used"*). Its tree is read from the disk when
   * the accounts are filed (`primeLocalAccounts`), so "not read yet" means empty here
   * rather than "behind a request that has not come back".
   */
  accountHoldsFeeds(profile: ReaderProfile): boolean {
    if (profile.kind !== "local") return true;
    const slug = profileSlug(profile);
    if (this.isFocused(slug)) return this.subscriptions.length > 0;
    const copy = this.accountSidebars[slug];
    if (copy === undefined) return false;
    return copy.categories.length > 0;
  }

  /**
   * Reads every account on this device that is not the one being read.
   *
   * Their trees are on the disk, so the answer is immediate and costs nothing — and
   * without it an empty library cannot be told from one with feeds in it, which is
   * exactly what decides whether Pane 1 draws account bands at all.
   */
  primeLocalAccounts(): void {
    for (const profile of this.accountList) {
      if (profile.kind !== "local") continue;
      if (this.isFocused(profileSlug(profile))) continue;
      if (this.accountSidebars[profileSlug(profile)] !== undefined) continue;
      void this.loadAccountSidebar(profileSlug(profile));
    }
  }

  /**
   * The accounts that get a band in Pane 1, in that order. Empty when there is
   * nothing to tell apart.
   *
   * Bands exist so a row can be attributed, and a window with one real account has
   * nothing to attribute. A library **on this device** is always filed — it is where
   * a first feed goes — but an empty one is not an account anybody switches to, so a
   * single FreshRSS account beside it is one account here, not two: that is the app it
   * has always been, with no headings over anything.
   */
  get bandedAccounts(): ReaderProfile[] {
    const holding = this.accountList.filter((profile) => this.accountHoldsFeeds(profile));
    return holding.length > 1 ? holding : [];
  }

  /** One account needs no bands: there is nothing to tell apart. */
  get hasAccountGroups(): boolean {
    return this.bandedAccounts.length > 0;
  }

  /**
   * True when an account's band is folded out.
   *
   * With one account there is no band and the tree is simply drawn, which is also
   * what a window that has only ever had one account expects to see. The account
   * being read is seeded open by `fileAccount`, so arriving at a second account does
   * not hide the one thing on screen.
   */
  isAccountGroupOpen(slug: string): boolean {
    if (!this.hasAccountGroups) return true;
    return this.openAccountGroups.includes(slug);
  }

  /** True when this slug's rows are the ones the reading UI is bound to. */
  isFocused(slug: string): boolean {
    return this.profile !== null && profileSlug(this.profile) === slug;
  }

  /**
   * Reads one account's categories and counts.
   *
   * The focused account is answered from the reader's own state — a second request
   * for rows already in memory is a request paid to learn nothing. Every other
   * account gets two reads and a stored copy; a failure is stored as that account's
   * `error`, never raised into `this.error`, because one account's server being down
   * is not the sidebar's failure.
   */
  async loadAccountSidebar(slug: string, options: { force?: boolean } = {}): Promise<boolean> {
    const profile = this.accounts.get(slug);
    if (profile === null) return false;
    // Already answered and nothing has asked for a fresh answer: a band that is
    // opened, closed and opened again costs one read, not three. A sync passes
    // `force`, because the pass that just ran is exactly what made the copy stale.
    if (options.force !== true && !this.isFocused(slug) && this.accountSidebars[slug] !== undefined) {
      return true;
    }

    if (this.isFocused(slug)) {
      const categories = this.allCategories.map((group) => ({ ...group }));
      this.accountSidebars = {
        ...this.accountSidebars,
        [slug]: {
          slug,
          label: profile.label,
          kind: profile.kind,
          categories,
          counts: new Map(this.counts),
          error: null,
        },
      };
      return true;
    }

    const backend = this.accounts.backend(slug);
    if (backend === null) return false;
    try {
      const [feeds, counts] = await Promise.all([backend.subscriptions(), backend.unreadCounts()]);
      this.accountSidebars = {
        ...this.accountSidebars,
        [slug]: {
          slug,
          label: profile.label,
          kind: profile.kind,
          categories: groupFeedList(feeds),
          counts: new Map(counts.map((entry) => [entry.id, entry.count])),
          error: null,
        },
      };
      return true;
    } catch (error) {
      this.accountSidebars = {
        ...this.accountSidebars,
        [slug]: {
          slug,
          label: profile.label,
          kind: profile.kind,
          categories: [],
          counts: new Map(),
          error: message(error),
        },
      };
      return false;
    }
  }

  /** Opens or closes one account's band, reading its rows the first time it opens. */
  async toggleAccountGroup(slug: string): Promise<void> {
    if (this.openAccountGroups.includes(slug)) {
      this.openAccountGroups = this.openAccountGroups.filter((open) => open !== slug);
      return;
    }
    this.openAccountGroups = [...this.openAccountGroups, slug];
    if (this.accountSidebars[slug] === undefined) await this.loadAccountSidebar(slug);
  }

  /**
   * Opens a stream that belongs to another account.
   *
   * Switching first and opening second: the stream id is that account's, and asking
   * it of the account on screen would either 404 or, worse, find a different feed
   * with the same id. A failed switch opens nothing.
   */
  async openInAccount(slug: string, streamId: string, title: string): Promise<boolean> {
    if (!this.isFocused(slug) && !(await this.focus(slug))) return false;
    await this.openStream(streamId, title);
    return true;
  }

  /** How many feeds an account draws, for the band's own count. */
  /**
   * How many feeds an account holds, or `null` while that is not known yet.
   *
   * A band that has never been opened has not read its account, and a `0` there
   * would be a count the window made up: "not read" and "empty" are different
   * answers, so the row says nothing until it knows.
   */
  feedCountIn(slug: string): number | null {
    const sidebar = this.accountSidebars[slug];
    if (sidebar !== undefined) return countFeeds(sidebar.categories);
    return this.isFocused(slug) ? this.subscriptions.length : null;
  }

  /**
   * The accounts a merged view reads: everything not explicitly turned off.
   *
   * A getter rather than a second rune: it reads `accountList`, so it is reactive
   * without a copy that could drift. Turning an account off is a display decision —
   * it stays signed in, keeps its keys and still answers by slug.
   */
  get mergedAccounts(): ReaderProfile[] {
    // An account that holds nothing is not part of a merged view, however it is
    // flagged: the library on this device is always filed, and an empty one beside a
    // single server would otherwise be the second account that turns merging on —
    // drawing one account's posts under a heading as if they were several.
    return this.accountList.filter(
      (profile) => profile.enabled !== false && this.accountHoldsFeeds(profile),
    );
  }

  /** Writes the registry into the rune. The only writer. */
  private publishAccounts(): void {
    this.accountList = this.accounts.all();
  }

  /**
   * Files an account and decides, once, whether it joins the merged views.
   *
   * A library **on this device** is the exception: beside a sync service it starts
   * out not merged. It is not a lesser account — it is the one that owns nothing but
   * this device, so merging it by default would put local sample feeds, imports and
   * anything a phone wrote offline into the middle of a server's reading list
   * without anybody asking. It stays signed in, stays in Pane 1 and answers by slug;
   * turning it on is one press.
   *
   * Both orders count, which is why this looks at the whole set rather than at what
   * arrived: starting local and adding a server later is the same situation seen from
   * the other end, and an account that was never given an `enabled` is one nobody has
   * decided about yet. An explicit `enabled` is never overruled.
   */
  private fileAccount(profile: ReaderProfile): void {
    const others = this.accounts.all().filter((known) => known.slug !== profile.slug);
    const arrivingIsServer = profile.kind !== "local";
    const anotherServer = others.some((known) => known.kind !== "local");
    // A library that has never been decided about: no explicit `enabled` anywhere.
    const undecidedLocal = others.find((known) => known.kind === "local" && known.enabled === undefined);

    // A server arriving beside a library that never chose: the library steps out of
    // the merged view, which is the state it would have been in had the server come
    // first. Same rule, same result, whichever order the two arrive in.
    if ((arrivingIsServer || anotherServer) && undecidedLocal !== undefined) {
      this.accounts.add({ ...undecidedLocal, enabled: false });
    }

    const settled =
      profile.kind === "local" && profile.enabled === undefined && anotherServer
        ? { ...profile, enabled: false }
        : profile;
    this.accounts.add(settled);
    // The account arriving is the one about to be read, and it opens on its own:
    // arriving at a second account must not hide the one thing on screen. Accounts
    // restored from disk come through `adoptAccounts` instead and stay folded,
    // because a second tree appearing unfolded is a list that grew under the thumb.
    if (!this.openAccountGroups.includes(settled.slug)) {
      this.openAccountGroups = [...this.openAccountGroups, settled.slug];
    }
    this.publishAccounts();
    this.primeLocalAccounts();
  }

  /**
   * Fills the set from somewhere else — a restore from disk, or a pane copying the
   * account it was opened from.
   */
  adoptAccounts(list: readonly ReaderProfile[]): void {
    for (const profile of list) this.accounts.add(profile);
    this.publishAccounts();
    this.primeLocalAccounts();
  }

  /**
   * Switches to an account already signed in.
   *
   * A no-op when it is the one being read: `start()` re-hydrates everything, and
   * pressing the account you are already in should not cost a round trip.
   */
  async focus(slug: string): Promise<boolean> {
    const profile = this.accounts.get(slug);
    if (profile === null) return false;
    if (this.profile !== null && profileSlug(this.profile) === slug) return true;
    await this.start(profile);
    return true;
  }

  /**
   * Turns an account on or off for the merged views.
   *
   * Writes a new object rather than editing the profile in place: `profile` may be
   * the very account being switched off for merging, and a mode that silently
   * changed the object the reading UI is bound to is a change nobody was told about.
   */
  enableAccount(slug: string, enabled: boolean): boolean {
    const profile = this.accounts.get(slug);
    if (profile === null) return false;
    this.accounts.add({ ...profile, enabled });
    this.publishAccounts();
    return true;
  }

  /**
   * Signs an account out of this window.
   *
   * Refuses the account being read: the reading UI is bound to its backend and its
   * streams, and dropping it here would leave the app drawing a library nobody is
   * signed in to. Switching first is one call (`focus`), and it is the caller's.
   */
  removeAccount(slug: string): boolean {
    if (this.profile !== null && profileSlug(this.profile) === slug) return false;
    if (!this.accounts.remove(slug)) return false;
    this.publishAccounts();
    return true;
  }

  /**
   * Whose device keys these are: the signed-in account's, or the device's own.
   *
   * The session is the fallback rather than the rule: a caller that set only a
   * session (the account switcher's tests do) is still reading one account, and
   * its identity is already in there.
   */
  private get scope(): AccountIdentity | null {
    return scopeIdentity(this.profile) ?? this.session;
  }

  /**
   * Who this reader is reading as, for a store that keeps its own document.
   *
   * The split writes an arrangement per account and has to name the account the
   * same way everything else on the device does — by slug, never by the address
   * in the key.
   */
  get identity(): AccountIdentity | null {
    return this.scope;
  }

  /**
   * The library that answers reads and writes.
   *
   * A method rather than a null check at every call site: there are thirteen of
   * them, and a store with no backend is a bug in the caller (it opened a
   * profile and did not start the reader), not a state the reading UI has to
   * draw. Throwing here names that bug instead of silently doing nothing.
   */
  /**
   * Whether there is anywhere to read from yet.
   *
   * Either a backend, or a session a backend can be built from — a caller that
   * set only a session is still signed in, and the operations below work for it.
   */
  private get canRead(): boolean {
    return this.backend !== null || this.session !== null;
  }

  private source(): ReaderBackend {
    const backend = this.backend;
    if (backend !== null) return backend;
    // A session without a profile is still a signed-in account: the backend it
    // always implied is built here, once, and kept.
    const session = this.session;
    if (session === null) throw new Error("No library is open");
    const built = serverBackend(session);
    this.backend = built;
    return built;
  }

  /**
   * Paints the queued marks onto a page the backend did not send.
   *
   * A page restored from disk at launch, or the one still on screen when a read
   * fails, is older than the queue: it was written before the reader marked any of
   * its posts. Painting it as it stands would draw a post the reader marked read on
   * a train as unread, while the queue still holds that decision and will send it.
   *
   * Only the queued marks are applied — the page is not otherwise touched, and an
   * item whose mark is already drawn is left alone. A backend with no queue (a
   * library on this device, which writes every mark straight to its store) has no
   * `pendingMarks` and nothing to paint.
   *
   * `forStream` is the only guard, and the stream is the right one: a slow disk read
   * must not stamp one stream's marks onto another that has since been opened. It is
   * deliberately **not** the load token — a fetch that failed has already settled its
   * load, and the failed fetch is exactly the case where the restored page stays on
   * screen and needs the marks most.
   */
  private async overlayQueuedMarks(forStream: string): Promise<void> {
    let backend: ReaderBackend;
    try {
      backend = this.source();
    } catch {
      return;
    }
    if (backend.pendingMarks === undefined) return;
    let queued: QueuedMarks;
    try {
      queued = await backend.pendingMarks();
    } catch {
      return;
    }
    if (queued.read.size === 0 && queued.starred.size === 0) return;
    if (this.activeStream !== forStream) return;
    for (const item of this.items) {
      const read = queued.read.get(item.id);
      const starred = queued.starred.get(item.id);
      if (read === undefined && starred === undefined) continue;
      const before = item.categories ?? [];
      const after = withState(withState(before, STATE_READ, read), STATE_STARRED, starred);
      if (after.length === before.length && after.every((state, at) => state === before[at])) continue;
      item.categories = after;
    }
  }

  /**
   * What the queue holds, for the readout beside the sync control.
   *
   * Two numbers and an outcome, all measured: `pending` is the queue's own size and
   * `last` is how the last send ended. Nothing here asks the browser whether it has
   * a network — that is a different question from whether the server answered, and
   * the second is the one the reader is asking.
   */
  writes = $state<WriteStatus>({ pending: 0, last: null });

  /** Re-reads the status after anything that could have changed it. */
  private async readWriteStatus(): Promise<void> {
    let backend: ReaderBackend;
    try {
      backend = this.source();
    } catch {
      this.writes = { pending: 0, last: null };
      return;
    }
    if (backend.writeStatus === undefined) {
      this.writes = { pending: 0, last: null };
      return;
    }
    try {
      this.writes = await backend.writeStatus();
    } catch {
      /* a status that cannot be read is not a status worth drawing */
    }
  }

  /**
   * Sends read and star marks that were queued while the account could not reach
   * its server.
   *
   * Called when the network comes back and at the start of a pull, which are the
   * two moments the reason for queueing has gone. The sidebar is re-read only when
   * something actually landed: a reconnect with an empty queue is not worth four
   * requests, and a reconnect that sent marks changed the unread counts the sidebar
   * prints.
   *
   * A library on this device has no queue — its marks are written to its own store
   * as they are made — so `flush` is absent and this does nothing, rather than
   * pretending to send.
   */
  async flushWrites(force = false): Promise<number> {
    let backend: ReaderBackend;
    try {
      backend = this.source();
    } catch {
      return 0;
    }
    if (backend.flush === undefined) return 0;
    let sent = 0;
    try {
      sent = await backend.flush(force);
    } catch (error) {
      this.error = message(error);
      return 0;
    }
    await this.readWriteStatus();
    if (sent > 0) void this.loadSidebar();
    return sent;
  }

  /**
   * Keeps the last few posts of every feed on this device, so a launch with no
   * network still has something to open.
   *
   * The queue (`api/offline`) rescues the decisions a reader makes offline; this
   * rescues the reading. A feed never opened in this session has nothing in the
   * stream cache, so tapping it on a train is a spinner and then an error — which
   * reads as the app being broken rather than as the network being absent.
   *
   * It writes into the **same** cache the reader already paints from
   * (`rememberStream` → `stream:<id>` on disk), never a second one: two caches
   * would disagree about what a feed holds within a week. A feed that already has
   * a copy younger than `OFFLINE_COPY.staleMs` is not asked for again, and one pass
   * touches at most `OFFLINE_COPY.maxFeeds` feeds — the arithmetic is in
   * `lib/offline-copy.ts`, which is where it can be tested without a server.
   *
   * Nothing here reports progress or shows a count. It is background work with a
   * visible result (a feed that opens offline), and a readout for it would be one
   * more thing on screen that is not the reader's list.
   */
  async warmOfflineCopy(): Promise<number> {
    if (!this.keepOfflineCopy || !this.canRead) return 0;
    // One pass at a time. Two callers can ask at once — the setting being turned on
    // and a sync finishing — and without this the same feeds are fetched twice, which
    // is exactly the traffic this feature claims not to spend.
    if (this.warming !== null) return this.warming;
    this.warming = this.runWarm();
    try {
      return await this.warming;
    } finally {
      this.warming = null;
    }
  }

  /** The pass itself; `warmOfflineCopy` owns the guard and the clearing of it. */
  private async runWarm(): Promise<number> {
    const scope = this.scope;
    const storage = typeof localStorage === "undefined" ? undefined : localStorage;
    if (scope === null || storage === undefined) return 0;
    const now = Date.now();
    let kept: Map<string, number>;
    try {
      kept = parseKept(readAccountValue(storage, KEPT_BASE, scope), now);
    } catch {
      kept = new Map();
    }
    const feeds = this.subscriptions.map((feed) => feed.id).filter((id) => id.startsWith("feed/"));
    const plan = feedsToWarm(feeds, kept, now);
    let warmed = 0;
    let failed = 0;
    for (const feedId of plan) {
      // One at a time on purpose: this runs behind the reader's own work, and a
      // burst of twenty streams at once is what makes a small server slow for the
      // person actually reading it.
      if (!this.keepOfflineCopy) break;
      // Two failures in a row is a network that is not there, not a feed that is
      // broken: the rest of the pass would be twenty more of the same. A lone
      // failure is skipped and the pass carries on — the next sync is its retry.
      if (failed >= 2) break;
      try {
        const page = await this.source().stream(feedId, { count: OFFLINE_COPY.perFeed });
        const keptPageFor = keptPage(page.items, page.continuation);
        await this.keepStreamOnDisk(feedId, keptPageFor.items, keptPageFor.continuation);
        kept.set(feedId, Date.now());
        warmed += 1;
        failed = 0;
      } catch {
        failed += 1;
      }
    }
    if (warmed > 0) {
      try {
        writeAccountValue(storage, KEPT_BASE, scope, serializeKept(kept));
      } catch {
        /* storage full or blocked: the copy is still on screen, it just re-fetches */
      }
    }
    return warmed;
  }

  /**
   * Whether the reader pays for HardlySyncing.
   *
   * A plain boolean, and the shell is what fills it (`App.svelte`, from the one
   * capability that store owns). The reader is told the answer instead of asking
   * a store, so no reading path imports a receipt, a product id or a network —
   * and every suite can drive both answers without one. It is the ladder's only
   * use for it: an extra the backend cannot store goes to the cloud when this is
   * true and stays on this device when it is not.
   */
  paid = $state(false);

  /**
   * What this backend can store, as belief rather than as an attempt.
   *
   * `believed` is the backend's declaration folded with every answer that was an
   * *answer* (`remember` drops `unknown` on the floor, which is what keeps a
   * restarting server from handing its features to the cloud). `observed` is the
   * last check's own report, so a screen may say "could not check" while the
   * authority stays exactly where it was.
   */
  private believed = $state<Partial<Capabilities>>({});
  private observed = $state<CapabilityReport | undefined>(undefined);

  /** What the backend in hand declares, before any answer has moved it. */
  get capabilities(): Partial<Capabilities> {
    return { ...this.measuredHere(), ...(this.backend?.capabilities ?? {}), ...this.believed };
  }

  /**
   * What the blocks in hand say right now.
   *
   * The three blocks an adapter reports for itself, and each one's `available`
   * flag *is* the measurement for the feature it belongs to: a state that arrived
   * from a snapshot, a lock or a reply carries it, and the ladder has to agree with
   * the block the sidebar is drawn from or the two would disagree about who owns
   * the same label. The indent's flag stands in for `preferences`: the indent is a
   * field of the preferences document, served by the same adapter version, so a
   * server that answers with an indent block has the routes that carry it.
   *
   * Read here rather than only folded when a read lands, so a state painted from
   * the cache at launch counts exactly like a fresh answer.
   *
   * The two orders are not guessed at here: their route is `/v1/positions`, and
   * `positionsRoute` is what learns whether it is there.
   */
  private measuredHere(): Partial<Capabilities> {
    const caps: Partial<Capabilities> = {};
    if (this.hiddenCategories.available) caps.hiddenCategories = true;
    if (this.favorites.available) caps.pinnedCategories = true;
    if (this.sidebarIndent.available) caps.preferences = true;
    return caps;
  }

  /**
   * Who owns one feature, right now — the one question every extra asks.
   *
   * Hidden categories, the pins, the indent, the two orders and the place all ask
   * this, and none of them branches on whether a session exists: a session is not
   * a statement about where a feature lives, the backend's capability is.
   */
  featureAuthority(feature: Feature): Authority {
    return resolveAuthority(feature, {
      capabilities: this.capabilities,
      paid: this.paid,
      observed: this.observed,
    });
  }

  /** Whether the backend itself is the authority for one feature. */
  private atBackend(feature: Feature): boolean {
    return this.featureAuthority(feature) === "backend";
  }

  /** Whether a server sits behind this backend — the pitch's own question. */
  private get onAServer(): boolean {
    const profile = this.profile;
    if (profile !== null) return profile.kind === "greader";
    return this.session !== null;
  }

  /**
   * What the paid tier would actually add here.
   *
   * `nothing` for a server that already carries every extra, `mirror` for a
   * library on this device, `extras` for a service that has nowhere to put them.
   * The sync section is the only caller, and it is where the words live.
   */
  get upgradePitch(): "nothing" | "mirror" | "extras" {
    return pitchFor({
      capabilities: this.capabilities,
      paid: this.paid,
      observed: this.observed,
      server: this.onAServer,
    });
  }

  /**
   * Folds one capability answer into what we believe, and keeps its report.
   *
   * Never decides anything: `remember` ignores `unknown`, so the answer to a
   * server that is restarting leaves every feature where it was. Called by the
   * state read — `/v1/state` is the measurement — and available to anything else
   * that gets an answer.
   */
  noteCapabilityAnswer(answer: CapabilityAnswer): void {
    this.believed = remember(this.capabilities, answer.report);
    this.observed = answer.report;
  }

  subscriptions = $state<Subscription[]>([]);
  tags = $state<Tag[]>([]);
  counts = new SvelteMap<string, number>();

  items = $state<StreamItem[]>([]);

  /**
   * The posts the list and continuous reading walk through.
   *
   * Everything that presents or navigates posts reads this, not `items`, or the
   * filter and the ↑/↓ traversal would disagree — you would advance into a post
   * the list is not showing.
   */
  get listItems(): StreamItem[] {
    const base = filterByAuthor(filterItems(this.items, reading.articleFilter), this.authorFilter);
    const ordered =
      this.activeStream !== READING_LIST
        ? base
        : readingListOrder(base.filter((item) => this.readingListShows(item)));
    return reading.reverseOrder ? [...ordered].reverse() : ordered;
  }

  /**
   * The merged column's sections, with the reading list's own rule applied.
   *
   * The list view draws account sections rather than `listItems` when more than
   * one account is merged, so the same visibility and ordering has to reach
   * them or the two views would answer differently about the same list.
   */
  get listSections(): { key: string; label: string; items: StreamItem[] }[] {
    const sections =
      this.activeStream !== READING_LIST
        ? this.mergedSections
        : this.mergedSections
            .map((section) => ({
              ...section,
              items: readingListOrder(section.items.filter((item) => this.readingListShows(item))),
            }))
            // An account whose every feed is hidden out of the sidebar is not a part
            // of this list; a heading with nothing under it would say it was.
            .filter(
              (section, index) =>
                section.items.length > 0 || this.mergedSections[index].items.length === 0,
            );
    if (!reading.reverseOrder) return sections;
    return sections.map((section) => ({ ...section, items: [...section.items].reverse() }));
  }

  /**
   * Whether the reading list may carry this post.
   *
   * The list is every post on the account; the sidebar is what the reader says
   * they are looking at. A category hidden, a pin view that leaves its feeds
   * out, a feed that is no longer subscribed — the posts are still in the
   * stream, and showing them under a tree that says those feeds are not there
   * is the list contradicting itself. So a post is kept only when its feed is
   * one the sidebar is drawing.
   *
   * Two guards, both about not being cleverer than the data:
   *
   * - Nothing is filtered until the sidebar's own rows have been read. The
   *   subscription list arrives after the first page, and filtering against an
   *   empty set would blank the list for as long as that takes.
   * - A row from another account is that account's, not this one's. A merged
   *   column carries one slug in the composed id, and that account's sidebar
   *   (already read for the merge) is the authority on what it is showing. It
   *   has no hidden/pin state here — that state belongs to the focused
   *   account — so its feeds are taken as shown rather than guessed at.
   *
   * A post that names no feed at all is kept: a stream that cannot be placed is
   * not a stream that was hidden.
   */
  private readingListShows(item: StreamItem): boolean {
    if (this.subscriptions.length === 0) return true;
    const feedId = item.origin?.streamId;
    if (feedId === undefined || feedId === "") return true;
    if (this.categories.some((group) => group.feeds.some((feed) => feed.id === feedId))) return true;
    const slug = splitId(item.id)?.slug;
    if (slug === undefined) return false;
    const other = this.accountSidebars[slug];
    if (other === undefined) return false;
    return other.categories.some((group) => group.feeds.some((feed) => feed.id === feedId));
  }

  /**
   * The author the posts are narrowed to, or null.
   *
   * A filter, not a mode: it narrows the posts already loaded — no request and
   * no re-sort — and it is applied to the list and to ↑/↓ alike through
   * `listItems`. Cleared by the control that set it (the author row's own way
   * back, the field's ×, or turning the toggle off), and never persisted: a
   * narrowed list that came back after a restart would read as a feed that had
   * lost its posts.
   */
  authorFilter = $state<string | null>(null);

  setAuthorFilter(name: string | null): void {
    const trimmed = name === null ? "" : name.trim();
    const next = trimmed === "" ? null : trimmed;
    if (this.authorFilter === next) return;
    this.authorFilter = next;
  }
  continuation = $state<string | undefined>(undefined);
  activeStream = $state(READING_LIST);
  activeTitle = $state("Reading list");
  selectedId = $state<string | null>(null);
  /** The post closed last, so a left swipe can re-enter it rather than the top. */
  private lastClosedId: string | null = null;

  loadingList = $state(false);
  loadingMore = $state(false);
  busyItems = new SvelteMap<string, boolean>();
  error = $state<string | null>(null);

  /**
   * An action that landed, said once and then gone.
   *
   * The error banner is the failure half of the same idea; this is the half that
   * confirms a change the account now agrees with. It is a separate field so a
   * notice can never overwrite an error, and it clears itself — a confirmation
   * that needs dismissing is a second job for the reader.
   */
  notice = $state<string | null>(null);
  private noticeTimer: ReturnType<typeof setTimeout> | null = null;

  /**
   * Hidden Categories state from the HardlyRead v1 API.
   *
   * Starts as "not available" and stays that way when the extension is absent,
   * which is what every ordinary FreshRSS install looks like.
   */
  hiddenCategories = $state<HiddenCategoriesState>(unavailableState());
  /** Why the state could not be read. Kept apart from `error`: no extension is
   * a normal install, not a failure worth a banner. */
  hiddenError = $state<string | null>(null);

  /**
   * Whether the state route answered "no such route", rather than not answering.
   *
   * A server without the adapter is an ordinary FreshRSS, not a fault: the app
   * stops expecting hidden categories from it, and Settings can say so in one
   * word. Cleared by the first read that lands, so a server that gains the
   * extension while the app is open is picked up on the next read.
   */
  private stateRouteMissing = $state(false);

  /**
   * True once the stored snapshot was drawn at launch.
   *
   * It decides whether the older copy inside the sidebar cache may be applied:
   * two caches of the same thing, and the one already on screen is the newer.
   */
  private apiSnapshotPainted = false;

  /** True while a hide/show/view write is in flight. */
  hiddenBusy = $state(false);

  /**
   * Writes are queued instead of dropped.
   *
   * A hide in Strict mode rewrites the priority of every feed in the category,
   * which on a large account takes seconds. The old code refused any second
   * intent while the first was in flight, so the click that would bring the
   * categories back was silently discarded and the reply for the first click
   * repainted the older state — the categories stayed hidden until the user
   * clicked again after the write finished. Now every intent is drawn at once
   * and sent in order, and a token per target makes the newest intent own the
   * screen: a stale reply is discarded rather than drawn.
   */
  private hiddenViewToken = 0;
  private readonly hiddenIdTokens = new Map<number, number>();
  private hiddenChain: Promise<unknown> = Promise.resolve();
  /** Bumped on every intent, so a pending catch-up can tell it is stale. */
  private hiddenWriteGen = 0;
  /**
   * Hidden writes asked for but not answered yet.
   *
   * A read that runs beside them is a snapshot of the state *before* them, so
   * drawing it makes the control jump a moment after the press. Nothing is read
   * over a write: the reply, and the catch-up after it drains, are the truth.
   */
  private hiddenPending = 0;
  private hiddenCatchUp: ReturnType<typeof setTimeout> | null = null;

  /**
   * The last sidebar the server sent, for the reveals that need rows its
   * current list omits. One account's copy at a time: cleared with the account,
   * and checked against the session's own key before it is ever drawn.
   */
  private rememberedSidebar: RememberedSidebar | null = null;

  /**
   * Whether the adapter can report the whole sidebar, hidden rows included.
   *
   * `unknown` asks once; `404` means the adapter predates the route, so it is
   * never asked again this session and GReader's own list is all there is.
   */
  private sidebarRoute: "unknown" | "available" | "missing" = "unknown";

  /** Bumped per `loadSidebar`, so an older full read cannot replace a newer one. */
  private sidebarReadGen = 0;

  /** Last lock/unlock message, so a wrong passcode is visible rather than silent. */
  lockNotice = $state<string | null>(null);

  /** Pinned Categories state, from the same `/v1/state` read. */
  favorites = $state<FavoritesState>(unavailableFavorites());
  /** True while a favorite/view write is in flight. */
  favoritesBusy = $state(false);

  /** The newest view pressed while a favorites write was still out. */
  private favoritesQueuedView: FavoriteView | null = null;

  /**
   * Pins kept on this device: every feed pin, and category pins when the
   * server has no Pinned Categories to hold them.
   */
  localPins = $state<LocalPins>(emptyPins());

  /**
   * Hidden categories kept on this device: the whole feature on a server with
   * no Hidden Categories extension, and nothing at all on one that has it.
   *
   * Same shape of thing as `localPins`, stored the same way — in this account's
   * prefs blob, so two logins on one device never share a hidden set — and for
   * the same reason: only the storage differs. It is never written while the
   * extension answers, because the extension is then the store, and a copy here
   * would be a second truth nothing reads (see `hiddenScope`).
   */
  localHidden = $state<LocalHidden>(emptyHidden());

  /**
   * The order the user dragged the feeds into, as a flat list of stream ids.
   *
   * The render source, and per account on this device: the sidebar draws from
   * it before any network exists. FreshRSS itself has no order for feeds inside
   * a category, so the account's copy lives in the adapter's `/v1/positions`
   * document, which follows the drag rather than leading it. Empty until the
   * first drag, which is why the sidebar still reads alphabetically for anyone
   * who never drags anything.
   */
  feedOrder = $state<string[]>([]);

  /**
   * Category ids in the order the user dragged them, top to bottom.
   *
   * Same arrangement as the feeds: FreshRSS has no position for a folder, so
   * the order is this device's to draw and the account's to remember. The pin
   * band still runs first — `arrangeByPins` applies it before the order — so
   * mirroring the list to the server cannot lift a pinned category out of the
   * band. Empty until the first drag: an empty list is not "no order", it is
   * "the alphabet", which is what the sidebar shows.
   */
  categoryOrder = $state<string[]>([]);

  /**
   * The stamp of the arrangement this device holds, in ms; 0 until the first
   * drag. It is what the account's copy is compared against, so it is stored
   * with the order it belongs to rather than recomputed at launch.
   */
  private positionsStamp = 0;

  /**
   * Whether this adapter has `/v1/positions` at all.
   *
   * `missing` is learned once — from the start-time read or from a write that
   * came back 404 — and then no drag sends a request that is known to fail. It
   * resets when the session does, so a server upgraded while the app is closed
   * is picked up on the next launch.
   */
  private positionsRoute: "unknown" | "available" | "missing" = "unknown";

  /**
   * Writes go out in the order the drags happened.
   *
   * Two quick drags fired in parallel can arrive reversed, and the older stamp
   * would then be refused while the newer one is already stored — a 409 the
   * user did nothing to deserve. A chain costs nothing: the sidebar is drawn
   * before any of it starts.
   */
  private positionsChain: Promise<void> = Promise.resolve();

  /** Counts drags, so a refused write can rule out the ones queued behind it. */
  private positionsGeneration = 0;
  /** Every generation up to this one was built from an order that lost. */
  private positionsVoided = 0;

  /**
   * Settles when the start-time read of the account's arrangement has been
   * merged. Nothing on screen waits for it — the sidebar is already drawn from
   * the local copy — but it is awaitable, which is what makes "read once at
   * start" a behaviour a test can observe instead of a hope.
   */
  positionsLanded: Promise<void> = Promise.resolve();

  /** The sidebar band (hidden / lock / pin) folded away, per account. */

  /**
   * Indent chosen in this app. Kept beside the server value instead of over it:
   * the extension's number is the default, a local change wins until cleared.
   */
  localIndentPx = $state<number | null>(null);
  /** Categories folded shut, per account, so a big sidebar stays short. */
  /**
   * In one column, the feed whose posts are unfolded under it.
   *
   * It lives here rather than in the sidebar because the reader replaces the
   * sidebar in that layout: coming back out of an article must land on the feed
   * you were reading, not on a list that has folded itself again.
   */
  expandedFeedId = $state<string | null>(null);

  collapsedCategories = $state<Record<string, boolean>>({});

  /**
   * Sidebar feed indentation. Always holds a usable number: the fallback when
   * the extension is absent, the clamped server value when it is not.
   */
  sidebarIndent = $state<SidebarIndentState>({
    available: false,
    px: SIDEBAR_INDENT_FALLBACK_PX,
    max: SIDEBAR_INDENT_MAX_PX,
  });

  /** Why the last indent write failed, in the server's words. */
  indentError = $state<string | null>(null);

  /** True while a subscribe or unsubscribe is in flight. */
  feedBusy = $state(false);
  /** How far a bulk add has got, so the form can say "Adding 3/12…". */
  feedProgress = $state<{ done: number; total: number } | null>(null);
  /** Why the last add-feed attempt failed, in the server's words. */
  addFeedError = $state<string | null>(null);

  /**
   * The open row menu, anchored at a viewport point.
   *
   * It lives here rather than in the sidebar because a `position: fixed` menu
   * inside the sidebar would be positioned against that element on narrow
   * layouts, where the sidebar is a transformed drawer. The shell renders it.
   */
  menu = $state<{ x: number; y: number; target: MenuTarget; stage: MenuStage } | null>(null);

  /** The items to draw for the open menu, or null when none is open. */
  get menuModel(): MenuModel | null {
    const menu = this.menu;
    if (menu === null) return null;
    if (menu.target.kind === "category") {
      // The category's walk: `choose`, then `unfile`/`feeds`. A feed's `confirm`
      // is not a stage this menu has, so anything else is the ordinary menu.
      const stage =
        menu.stage === "choose" || menu.stage === "unfile" || menu.stage === "feeds"
          ? menu.stage
          : "none";
      return categoryMenu(
        this.hiddenScope,
        menu.target.label,
        this.isCategoryPinned(menu.target.label),
        this.hiddenAuthority,
        this.pinsOnDevice,
        stage,
        this.categoryFeedCount(menu.target.label),
      );
    }
    return feedMenu(
      menu.target.title,
      menu.stage === "confirm",
      this.isFeedPinned(menu.target.id),
      this.feedExtract(menu.target.id),
      this.feedTruncated(menu.target.id),
      menu.stage === "confirm" || menu.stage === "move" || menu.stage === "name"
        ? menu.stage
        : "none",
      this.moveTargets(menu.target.id),
    );
  }

  /** The view the authority is actually applying. */
  get hiddenView(): HiddenView {
    return effectiveView(this.hiddenScope);
  }

  /**
   * Whether there is a hidden set to speak of at all.
   *
   * Not "did the extension answer": the device that keeps the set keeps it whether or not there is
   * a server behind it, and the eye, the lock and the count are about the set, not about who holds
   * it. `hiddenAuthority` says who holds it.
   */
  get hiddenAvailable(): boolean {
    return this.hiddenAuthority === "local" || this.hiddenCategories.available;
  }

  /**
   * Who decides what is hidden: the extension when the ladder says so, else the
   * device that keeps the same set. Never both — see `hiddenScope`.
   *
   * The ladder is asked first and its answer is not second-guessed; the one
   * extra fact is whether there is a server at all, because a library on this
   * device declares itself the backend for every feature. `hiddenStore` holds
   * that rule, so no caller re-derives it from `available` or a product name.
   */
  get hiddenAuthority(): HiddenAuthority {
    return hiddenStore(this.featureAuthority("hiddenCategories"), this.onAServer);
  }

  /** The last resolved block, and the things it was built from. */
  private hiddenScopeMemo: {
    server: HiddenCategoriesState;
    local: LocalHidden;
    authority: Authority;
    onServer: boolean;
    value: HiddenCategoriesState;
  } | null = null;

  /**
   * The block the sidebar, the count and the band are filtered by.
   *
   * One resolution, two sources, no merge: the extension's own state when the
   * ladder says the backend keeps hidden categories, this device's labels when it
   * does not (`resolveHidden` is the rule, `featureAuthority` is the question).
   * Memoised because it is read once per row while the sidebar draws, and the
   * local block is built rather than stored — a new object per read would
   * invalidate the sidebar's own memo on every paint and sort the whole tree
   * again, which is exactly what `categories` exists to avoid.
   */
  get hiddenScope(): HiddenCategoriesState {
    const server = this.hiddenCategories;
    const local = this.localHidden;
    const authority = this.featureAuthority("hiddenCategories");
    const onAServer = this.onAServer;
    const memo = this.hiddenScopeMemo;
    if (
      memo !== null &&
      memo.server === server &&
      memo.local === local &&
      memo.authority === authority &&
      memo.onServer === onAServer
    ) {
      return memo.value;
    }
    const value = resolveHidden(server, local, authority, onAServer);
    this.hiddenScopeMemo = { server, local, authority, onServer: onAServer, value };
    return value;
  }

  get favoritesAvailable(): boolean {
    return this.favorites.available;
  }

  /** The favorites view the server has stored. */
  get favoriteView(): FavoriteView {
    return this.favorites.view;
  }

  /** What one click on the header's favorites control would ask for. */
  get nextFavoriteView(): FavoriteView {
    return viewAfter(this.favorites.view);
  }

  /** The numeric FreshRSS id behind a GReader label, or null if unknown. */
  categoryId(labelOrStreamId: string): number | null {
    return categoryIdForLabel(this.hiddenCategories, labelOrStreamId);
  }

  /**
   * The numeric id to favorite, from whichever block knows it.
   *
   * The favorites block is authoritative, but a server can report the hidden
   * block and not every category in the favorites one; both describe the same
   * category table, so a miss in one is worth a look in the other.
   */
  favoriteId(labelOrStreamId: string): number | null {
    return (
      favoriteIdForLabel(this.favorites, labelOrStreamId) ??
      categoryIdForLabel(this.hiddenCategories, labelOrStreamId)
    );
  }

  /** True when the server reports this category as a favorite. */
  isFavorite(labelOrStreamId: string): boolean {
    if (!this.favorites.available) return false;
    const id = this.favoriteId(labelOrStreamId);
    return id !== null && this.favorites.ids.includes(id);
  }

  /** Whether this category is hidden, per whichever authority decides. */
  isCategoryHidden(label: string): boolean {
    return isHiddenCategory(this.hiddenScope, label);
  }

  /**
   * Whether a category carries the mark — the one mark a category has.
   *
   * One fact, one word: a category is pinned. Where it is stored is the ladder's
   * answer: `pinnedCategories` at the backend means Pinned Categories keeps it
   * (the extension's `favorite`, its wire name), and anything else means this
   * device's own set does — which is also what a library on this device does,
   * since that backend *is* this device. The extension's own field is still
   * called `favorite`; that is the wire name, not a second meaning.
   */
  isCategoryPinned(label: string): boolean {
    return this.pinsAtBackend ? this.isFavorite(label) : this.localPins.categories.includes(label);
  }

  /**
   * Whether the backend holds the pins, rather than this device.
   *
   * Both halves are required and they are different questions: the ladder says
   * where a pin is *supposed* to live, and `favorites.available` says the block
   * that holds it is actually there. A backend that answers `backend` while its
   * pin block is absent is a server mid-way through a read, and the device's copy
   * is what the reader is looking at.
   */
  private get pinsAtBackend(): boolean {
    return this.atBackend("pinnedCategories") && this.favorites.available;
  }

  /**
   * Whether the marks are kept on this device rather than in the extension.
   *
   * The band and the row menu both have to say where a pin is going, and the
   * answer is the same one `isCategoryPinned` uses — asked once, here, so the
   * two surfaces cannot disagree about it.
   */
  get pinsOnDevice(): boolean {
    return !this.pinsAtBackend;
  }

  isFeedPinned(streamId: string): boolean {
    return this.localPins.feeds.includes(streamId);
  }

  /**
   * Bumped when a feed's full-text answer changes, so an open pane re-reads the
   * feed it is showing.
   *
   * The answers themselves live in the extractor's ledger, which is not a runes
   * store — it is written by the menu and read by two components. A counter is
   * the whole of the join: `feedExtract()` and `feedTruncated()` read it, so a
   * `$derived` or `$effect` that asks them is invalidated by a change, and
   * choosing "Full webpage" for a feed lands on the article already on screen.
   */
  feedExtractVersion = $state(0);

  /**
   * Where this feed's text comes from, as the reader last answered — `auto`
   * unless they said otherwise. Per account and per device, because a feed id is
   * only meaningful to the login that has it.
   */
  feedExtract(streamId: string | null | undefined): FullTextMode {
    void this.feedExtractVersion;
    if (!streamId) return modeFromChoice(null);
    return modeFromChoice(ledger.feedChoice(streamId));
  }

  /** Whether Auto has already caught this feed cutting its posts short. */
  feedTruncated(streamId: string | null | undefined): boolean {
    void this.feedExtractVersion;
    return streamId ? ledger.truncated(streamId) : false;
  }

  /** One answer for one feed. Auto is stored as the absence of an answer. */
  setFeedExtract(streamId: string, mode: FullTextMode): void {
    ledger.rememberFeed(streamId, choiceFromMode(mode));
    this.feedExtractVersion += 1;
  }

  /**
   * Auto's own read of a feed, written once.
   *
   * Deliberately silent: this is a fact about the feed, not a change to what is
   * on screen — the post that produced it is already being fetched. Bumping the
   * counter here would re-run the pane's effect on the fetch it just started.
   */
  noteFeedTruncated(streamId: string | null | undefined): void {
    if (!streamId || ledger.truncated(streamId)) return;
    ledger.noteTruncated(streamId);
  }

  /**
   * Which rows the sidebar is showing: all, pinned only, or pinned hidden. This
   * reads the extension's view when it exists — that is a filter over pins, not
   * the storage for a pin, which stays local.
   */
  get pinView(): PinView {
    return this.pinsAtBackend ? this.favorites.view : this.localPins.view;
  }

  /** How many categories carry the mark, for the status strip. */
  get pinnedCount(): number {
    return this.allCategories.filter((group) => this.isCategoryPinned(group.label)).length +
      this.localPins.feeds.length;
  }

  /** How many categories the authority hides. Never drawn while locked. */
  get hiddenCount(): number {
    return this.hiddenScope.hiddenIds.length;
  }

  /**
   * Whether the curtain is being enforced right now — the strip's badge.
   *
   * Asked of the resolved block, so it is true for the extension's curtain and
   * for this device's filter alike, and the badge then names the one that is
   * doing the enforcing (`lib/band`). Locked counts as hidden content in every
   * sense, but the badge is not drawn then: a lock that still said ENFORCED
   * would be a lock that says something.
   */
  get hiddenEnforced(): boolean {
    return enforcing(this.hiddenScope);
  }

  get hiddenHasPasscode(): boolean {
    // The device's own code lives in `LocalHidden.passcode` and is deliberately not in any synced
    // document; the extension's lives on the server. Neither is "the other one is empty".
    if (this.hiddenAuthority === "local") return this.localHidden.passcode !== "";
    return this.hiddenCategories.available && this.hiddenCategories.hasPasscode;
  }

  /**
   * How many digits the passcode has, when this device knows.
   *
   * The device's own code is in `LocalHidden.passcode`, so its length is right
   * here. The extension's code lives on the server and the app never sees it —
   * `null` says so, and the pad draws its full six rather than inventing a
   * length. The pad is a keypad, and a keypad with the wrong number of dots is
   * telling the reader something false about their own code.
   */
  get hiddenPasscodeLength(): number | null {
    if (this.hiddenAuthority === "local") {
      return this.localHidden.passcode === "" ? null : this.localHidden.passcode.length;
    }
    return null;
  }

  get hiddenLocked(): boolean {
    // A curtain with no code behind it is not a curtain: `locked` alone can be left over from a
    // cleared passcode, so it only counts when there is something to type.
    if (this.hiddenAuthority === "local") {
      return this.localHidden.locked && this.localHidden.passcode !== "";
    }
    return this.hiddenCategories.available && this.hiddenCategories.locked;
  }

  /**
   * What the server's extension is, as far as this window can tell.
   *
   * Three answers for one row in Settings, and they are three different things
   * to a reader: `connected` means order, hidden categories and pins travel
   * between devices; `absent` means this server has no adapter and they stay
   * here; `unknown` means the question has not been answered — a read that has
   * not landed yet, or one that failed for a reason that says nothing about the
   * server.
   *
   * Read, never asked. Every block this depends on is already in hand from the
   * launch read, the change watch and each sync, so the row costs no request.
   */
  get addOn(): AddOnState {
    if (this.hiddenCategories.available) return "connected";
    // Both routes are served by the same extension, so a 404 from either is a
    // server without the other. `stateRouteMissing` is also what a server that
    // is not FreshRSS answers before any route is tried at all.
    if (this.stateRouteMissing || this.positionsRoute === "missing") return "absent";
    return "unknown";
  }

  /**
   * Marks or unmarks a category.
   *
   * One state, written where it can be seen: through Pinned Categories when
   * it is installed, so the FreshRSS website shows the same thing, and on this
   * device when it is not.
   */
  async setCategoryPinned(label: string, pinned: boolean): Promise<void> {
    if (this.pinsAtBackend) {
      await this.setCategoryFavorite(label, pinned);
      return;
    }
    this.updateLocalPins({ categories: withPinned(this.localPins.categories, label, pinned) });
  }

  /**
   * Applies indentation to every feed row, and stores it where the extension
   * keeps it.
   *
   * Dragging a slider produces a value per pixel, so the draw is immediate and
   * the write is debounced: one request per pause, not sixty per drag. The
   * extension owns the setting, so the website's own slider picks up the same
   * number, and this one picks up changes made there on the next read of
   * `/v1/state`.
   *
   * Without the extension there is nowhere to store it, so it stays a local
   * preference — the indent still works on a server that has no extensions.
   */
  setSidebarIndentPx(px: number, flush = false): void {
    const clamped = clampIndentPx(px, this.sidebarIndent.max);
    if (this.sidebarIndent.px !== clamped) {
      this.sidebarIndent = { ...this.sidebarIndent, px: clamped };
      // Kept on every move, not only when the server is out of the picture: a
      // drag that never reaches the server — a request that fails, an app
      // closed inside the debounce — must not leave the setting nowhere.
      this.localIndentPx = clamped;
    }

    if (!this.indentAtBackend || this.indentLocalOnly) {
      this.savePrefs();
      return;
    }

    // One write per pause, and one straight away when the pointer is let go:
    // the debounce is for the sixty values in between, not for the last one.
    this.indentUnsent = clamped;
    if (flush) this.flushIndentWrite(clamped);
    else this.scheduleIndentWrite(clamped);
    if (flush) this.savePrefs();
  }

  /**
   * The indent this device set that the server has not accepted yet.
   *
   * Persisted, so a write that never landed — the app closed inside the
   * debounce, a 500, a dropped connection — does not vanish on the next launch:
   * the number is still the reader's, and it is written again as soon as the
   * server answers a state read.
   */
  private indentUnsent: number | null = null;

  /**
   * Set when the server has no write route: the indent stays on this device.
   *
   * Remembered, because forgetting it is what made the number disappear: the
   * server went on reporting its own old value, which then won on every load.
   */
  private indentLocalOnly = false;

  /**
   * True when the indent is this device's alone: no backend store to keep it, or
   * one whose write route refused. The slider stays usable either way — the
   * indent is a reading preference, not a property of the server.
   */
  get indentDeviceOnly(): boolean {
    return this.indentLocalOnly || !this.indentAtBackend;
  }

  /**
   * Whether the backend holds the indent, rather than this device.
   *
   * The ladder's answer for `preferences`, and the extension's own `available`
   * flag as the second half: the sidebar indent is one field of the preferences
   * the adapter keeps, so a server that answers `backend` while reporting no
   * indent block is a server whose read has not landed yet.
   */
  private get indentAtBackend(): boolean {
    return this.atBackend("preferences") && this.sidebarIndent.available;
  }

  private indentTimer: ReturnType<typeof setTimeout> | null = null;

  private scheduleIndentWrite(px: number): void {
    if (this.indentTimer !== null) clearTimeout(this.indentTimer);
    const wanted = px;
    this.indentTimer = setTimeout(() => {
      this.indentTimer = null;
      void this.writeIndent(wanted);
    }, 250);
  }

  /**
   * Try the value the server never accepted, now that it is answering again.
   *
   * Called after a state read rather than on a timer: those happen at launch,
   * on every sync and on a change from the website, which is often enough for a
   * setting that is written once per drag.
   */
  private retryUnsentIndent(serverPx: number): void {
    const unsent = this.indentUnsent;
    if (unsent === null || this.indentWriting) return;
    if (!this.indentAtBackend || this.indentLocalOnly) return;
    // The write did land and only its answer was lost: nothing left to do.
    if (unsent === serverPx) {
      this.indentUnsent = null;
      this.savePrefs();
      return;
    }
    void this.writeIndent(unsent);
  }

  /** A write is in flight; a retry waits for it rather than racing it. */
  private indentWriting = false;

  /** Write now, and cancel the pending one so it cannot follow with older text. */
  private flushIndentWrite(px: number): void {
    if (this.indentTimer !== null) {
      clearTimeout(this.indentTimer);
      this.indentTimer = null;
    }
    void this.writeIndent(px);
  }

  private async writeIndent(px: number): Promise<void> {
    const session = this.session;
    if (session === null || this.indentWriting) return;
    this.indentWriting = true;
    try {
      const result = await apiSetIndent(transport, session, px);
      // The server clamps; adopt what it stored rather than what was asked for,
      // but never stomp a newer drag that happened while this was in flight.
      if (this.indentUnsent === px) this.indentUnsent = null;
      if (this.sidebarIndent.px === px) {
        this.sidebarIndent = result.sidebarIndent;
      }
      this.localIndentPx = this.sidebarIndent.px;
      this.indentError = null;
      this.savePrefs();
    } catch (error) {
      // A server whose adapter predates the write route answers 404/409. The
      // indent still has to work, so it degrades to this device rather than
      // freezing the slider — and says so instead of looking broken.
      if (error instanceof ApiError && (error.status === 404 || error.status === 409)) {
        // Stop trying to store it remotely, but keep the control usable.
        this.indentLocalOnly = true;
        this.indentUnsent = null;
        this.localIndentPx = this.sidebarIndent.px;
        this.savePrefs();
        this.indentError = "This server cannot store the indent yet — keeping it on this device.";
        return;
      }
      this.indentError = error instanceof Error ? error.message : String(error);
    } finally {
      this.indentWriting = false;
      this.savePrefs();
    }
  }

  setFeedPinned(streamId: string, pinned: boolean): void {
    this.updateLocalPins({ feeds: withPinned(this.localPins.feeds, streamId, pinned) });
  }

  /** One click on the band's favourites control: the next view in the cycle. */
  async cyclePinView(): Promise<void> {
    const next = nextPinView(this.pinView);
    if (this.pinsAtBackend) {
      await this.setFavoritesView(next);
      return;
    }
    this.updateLocalPins({ view: next });
  }

  setExpandedFeed(id: string | null): void {
    this.expandedFeedId = id;
    this.savePlace();
  }

  toggleCategory(id: string): void {
    const collapsing = !this.isCategoryCollapsed(id);
    this.collapsedCategories = { ...this.collapsedCategories, [id]: collapsing };
    this.savePrefs();
    // Unfolding puts this category's feeds on screen, and the first couple are
    // what the pointer reaches next: fetch them while it is still moving. The
    // cap lives in `prefetchStream`, so a second unfold waits rather than
    // stacking requests.
    if (collapsing) return;
    const feeds = this.categories.find((group) => group.id === id)?.feeds ?? [];
    for (const feed of feeds.slice(0, PREFETCH_MAX_INFLIGHT)) this.prefetchStream(feed.id);
  }

  /**
   * Large sidebars start folded: drawing thousands of feed rows is what made a
   * big account slow to show. Small ones start open, as before.
   */
  isCategoryCollapsed(id: string): boolean {
    const stored = this.collapsedCategories[id];
    return stored ?? this.subscriptions.length > LARGE_SIDEBAR_FEEDS;
  }

  /**
   * The server's indent, unless the backend is not the one that keeps it.
   *
   * A local override only exists for servers without Sidebar Feed Indent. When
   * the ladder says the backend holds it, the backend is the one store: honouring
   * a stale local number would show one indent in the app and another on the
   * website.
   */
  private withLocalIndent(state: SidebarIndentState): SidebarIndentState {
    // `localOnly` is also true while the last write is still unwritten or
    // failed: what the reader set is what it sees, until the server has it.
    return resolveIndent(
      state,
      this.localIndentPx,
      this.indentLocalOnly ||
        this.indentUnsent !== null ||
        this.indentError !== null ||
        !this.indentAtBackend,
    );
  }

  private updateLocalPins(change: Partial<LocalPins>): void {
    this.localPins = { ...this.localPins, ...change };
    this.savePrefs();
  }

  private updateLocalHidden(change: Partial<LocalHidden>): void {
    this.localHidden = { ...this.localHidden, ...change };
    this.savePrefs();
  }

  private loadPrefs(): void {
    const scope = this.scope;
    if (scope === null || typeof localStorage === "undefined") return;
    try {
      // The pre-scoping key named the account outright, so the account that finds
      // it is the account it belongs to — no claiming needed, and the old blob is
      // left in place for a downgrade.
      const legacyKey = `hardlyreader:prefs:${scope.serverUrl}|${scope.email}`;
      const raw = JSON.parse(
        readAccountValue(localStorage, PREFS_BASE, scope, legacyKey) ?? "null",
      ) as Record<string, unknown> | null;
      this.localPins = parsePins(raw?.pins);
      // Hidden categories live in the same blob as the pins, for the same
      // reason: one account, one key, and the extension absent is a normal
      // install rather than a reason to forget what the user set.
      this.localHidden = parseHidden(raw?.hidden);
      const order = raw?.order;
      this.feedOrder = Array.isArray(order)
        ? order.filter((entry): entry is string => typeof entry === "string")
        : [];
      const categoryOrder = raw?.categoryOrder;
      this.categoryOrder = Array.isArray(categoryOrder)
        ? categoryOrder.filter((entry): entry is string => typeof entry === "string")
        : [];
      const indent = raw?.indentPx;
      this.localIndentPx =
        typeof indent === "number" && Number.isFinite(indent) ? clampIndentPx(indent) : null;
      this.indentLocalOnly = raw?.indentLocal === true;
      const unsent = raw?.indentUnsent;
      this.indentUnsent =
        typeof unsent === "number" && Number.isFinite(unsent) ? clampIndentPx(unsent) : null;
      if (this.localIndentPx !== null) {
        this.sidebarIndent = { ...this.sidebarIndent, px: this.localIndentPx };
      }
      const collapsed = raw?.collapsed;
      this.collapsedCategories =
        typeof collapsed === "object" && collapsed !== null ? (collapsed as Record<string, boolean>) : {};
      const positionsAt = raw?.positionsAt;
      this.positionsStamp =
        typeof positionsAt === "number" && Number.isFinite(positionsAt) && positionsAt > 0
          ? Math.round(positionsAt)
          : 0;
    } catch {
      this.localPins = emptyPins();
      this.localHidden = emptyHidden();
      this.feedOrder = [];
      this.categoryOrder = [];
      this.positionsStamp = 0;
    }
    // Last, because it draws on what the lines above just read: the indent it
    // resolves and the pins it leaves alone are this account's, not defaults.
    this.loadApiSnapshot();
  }

  /**
   * The extension state this account last saw, drawn before the first frame.
   *
   * Synchronous on purpose. The live read is already on its way — it rides in
   * `loadSidebar`'s parallel work — but it answers a few hundred milliseconds
   * after the window is drawing, and until then the sidebar would show every
   * category, including the ones the extension hides and the ones a lock exists
   * to cover. So the last state a read gave this account is painted here, and
   * the live read is free to replace it.
   *
   * A cached `locked` is therefore the lock's own answer for the first frames of
   * a launch. It is not sticky against a live read — that is the server proving
   * otherwise — only against a read that failed: see `loadApiState`, which keeps
   * a drawn lock rather than falling back to "no extension" when the network
   * blinks.
   */
  private loadApiSnapshot(): void {
    const session = this.session;
    if (session === null || typeof localStorage === "undefined") return;
    const snapshot = readApiSnapshot(localStorage, session);
    if (snapshot === null) return;
    this.apiSnapshotPainted = true;
    this.hiddenCategories = snapshot.hiddenCategories;
    this.favorites = snapshot.favorites;
    this.sidebarIndent = this.withLocalIndent(snapshot.sidebarIndent);
  }

  /**
   * Stores what the server just said, where the next launch reads it first.
   *
   * Written from the state read and from the three lock replies, not from every
   * write: the hidden block is the part that must not be guessed at, and a lock
   * set a second before quitting is exactly the one the next launch has to
   * already know about. Pins and the indent travel with it because they came
   * from the same read.
   */
  private saveApiSnapshot(): void {
    const session = this.session;
    if (session === null) return;
    const state = {
      hiddenCategories: this.hiddenCategories,
      favorites: this.favorites,
      sidebarIndent: this.sidebarIndent,
    };
    if (typeof localStorage === "undefined") return;
    writeApiSnapshot(localStorage, session, state);
  }

  /**
   * Forgets the snapshot, for a server that has answered "no such route".
   *
   * A server that lost the extension would otherwise be drawn from a cache of
   * the last time it had one, forever. Only a definite "no route" clears it: a
   * dropped connection says nothing about the adapter, and the next launch is
   * allowed to draw what it has.
   */
  private clearStoredApiSnapshot(): void {
    const session = this.session;
    if (session === null || typeof localStorage === "undefined") return;
    clearApiSnapshot(localStorage, session);
  }

  /**
   * The sidebar as a document that can travel.
   *
   * The same values `savePrefs` writes, in the shape `lib/sidebar-doc` names,
   * because there must not be two spellings of the reader's arrangement. This is
   * what a local profile hands to device sync — the answer to "who owns this
   * state" being the device, and the snapshot being how that device reaches the
   * next one.
   *
   * A FreshRSS profile never asks: the extension owns hidden, pins and the
   * indent there, and `hiddenScope` refuses this device's copy for exactly that
   * reason.
   */
  sidebarDoc(): SidebarDoc {
    return {
      hidden: [...this.localHidden.categories],
      hiddenView: this.localHidden.view,
      pins: [...this.localPins.categories],
      pinFeeds: [...this.localPins.feeds],
      pinView: this.localPins.view,
      indentPx: this.localIndentPx,
      feedOrder: [...this.feedOrder],
      categoryOrder: [...this.categoryOrder],
    };
  }

  /**
   * Takes the other device's arrangement as this device's own.
   *
   * Written into the stores the sidebar already draws from and then stored, so
   * the next launch reads it before any network call and a reveal costs nothing.
   * Parsed through the same helpers a stored blob goes through: a document from
   * another build is not a reason to trust a value this build would not have
   * written itself.
   */
  adoptSidebar(doc: SidebarDoc): void {
    // The passcode is this device's own and is deliberately absent from the document, so adopting
    // another device's arrangement must not clear it (or unlock a curtain it was holding).
    this.localHidden = parseHiddenKeepingPasscode(
      { categories: doc.hidden, view: doc.hiddenView },
      this.localHidden,
    );
    this.localPins = {
      categories: [...doc.pins],
      feeds: [...doc.pinFeeds],
      view: doc.pinView,
    };
    this.feedOrder = [...doc.feedOrder];
    this.categoryOrder = [...doc.categoryOrder];
    this.localIndentPx = doc.indentPx === null ? null : clampIndentPx(doc.indentPx);
    if (this.localIndentPx !== null) {
      this.sidebarIndent = { ...this.sidebarIndent, px: this.localIndentPx };
    }
    this.savePrefs();
  }

  /**
   * Where this device was, as a document that can travel.
   *
   * The place already stored for this account — the feed, the post and the two
   * scroll offsets a launch resumes from — rather than the live view: a sync must
   * not depend on which pane happens to be open while it runs.
   */
  placeDoc(): PlaceDoc {
    return { ...this.readPlace() };
  }

  /**
   * Whether a document from another device may set this device's place.
   *
   * The place has one store — this device (`lib/place`), per account — because no
   * backend has a route for where the reader was: the adapter carries the arrangement
   * and the preferences, not a place. `FRESHRSS_EXTENSION_CAPABILITIES` says exactly
   * that (`readingPosition` inherits `false`), so the ladder answers `local` on a
   * server-backed profile (and `backend` for a local library, whose store this is), and
   * `cloud` only when the reader pays — a provider carrying the same device-side store,
   * never a second copy of the truth.
   *
   * The question is still asked of the resolver rather than assumed from "there is a
   * session": an adapter that gains a place route declares it in `ADAPTER_ROUTES`, and
   * this device then stops overwriting the server's answer without a second rule being
   * written here.
   */
  private get placeIsThisDevices(): boolean {
    return !(this.onAServer && this.atBackend("readingPosition"));
  }

  /**
   * Keeps where the other device was, for this device's next launch.
   *
   * Stored, not applied: a phone that opens on the post the desktop left is what
   * the place is for, and teleporting the window a reader is already using would
   * be the app moving under them. `lib/place` already treats a stale place as a
   * hint — a feed that has since gone falls back to the Reading list.
   */
  adoptPlace(doc: PlaceDoc): void {
    if (!this.placeIsThisDevices) return;
    if (typeof localStorage === "undefined") return;
    writeStoredPlace(localStorage, this.scope, { ...doc });
  }

  private savePrefs(): void {
    const scope = this.scope;
    if (scope === null || typeof localStorage === "undefined") return;
    try {
      writeAccountValue(
        localStorage,
        PREFS_BASE,
        scope,
        JSON.stringify({
          pins: this.localPins,
          hidden: this.localHidden,
          collapsed: this.collapsedCategories,
          indentPx: this.localIndentPx,
          indentLocal: this.indentLocalOnly,
          indentUnsent: this.indentUnsent,
          order: this.feedOrder,
          categoryOrder: this.categoryOrder,
          positionsAt: this.positionsStamp,
        }),
      );
    } catch {
      /* storage full or blocked: preferences just do not persist */
    }
  }

  /* -------------------------------------------------------------------------
   * The arrangement, on the account
   *
   * Local storage stays the render source: what the sidebar draws is what the
   * `categoryOrder`/`feedOrder` arrays say, and a drag changes them and nothing
   * else until the drag is done. The account's `GET`/`PUT /v1/positions` makes
   * a second device agree, which is a different job from drawing the sidebar.
   * Read once at start, written once after a drag — no polling, no per-device
   * clocks, and a server that predates the route costs one 404 and no more.
   * ------------------------------------------------------------------------- */

  /**
   * The two lists this device would send: its own order, cut down to the ids
   * the account actually has.
   *
   * Nothing else travels, and nothing invented: an id that is not in the
   * sidebar is not in the document, because the arrangement is a fact about
   * what the user can see and drag. `null` means there is nothing honest to
   * send — the sidebar has not loaded, so an empty list would say the account
   * has no categories rather than that we have not looked yet.
   */
  private drawnPositions(): PositionsLists | null {
    if (this.subscriptions.length === 0) return null;
    const categoryIds = new Set(this.allCategories.map((group) => group.id));
    const feedIds = new Set(this.subscriptions.map((feed) => feed.id));
    const categories = this.categoryOrder.filter((id) => categoryIds.has(id));
    const feeds = this.feedOrder.filter((id) => feedIds.has(id));
    if (categories.length === 0 && feeds.length === 0) return null;
    return { categories, feeds };
  }

  /**
   * Takes a copy from the account as this device's own: drawn, and stored in
   * the prefs the next start reads before any network call.
   *
   * The shape is spelled out rather than imported: `Positions` lives in
   * `lib/positions`, and a new relative import in this module has to be taught
   * to four suites that transpile it (`reader-state`, `favorites`,
   * `hidden-write`, `menu-render`). It arrives through `../api/hardlyread`,
   * which is already rewritten, and structurally it is the same type.
   */
  private adoptPositions(positions: { updatedAt: number; categories: string[]; feeds: string[] }): void {
    this.categoryOrder = [...positions.categories];
    this.feedOrder = [...positions.feeds];
    this.positionsStamp = positions.updatedAt;
    this.savePrefs();
  }

  /**
   * Whether the cloud is the authority for the arrangement.
   *
   * The one thing that stops a write: a reader whose extras travel through
   * HardlySyncing must not also push the order at the backend, or two writers
   * would own one arrangement and the loser would be whichever device nobody was
   * looking at. Whether there is a route to write to at all is the wire's own
   * question — `positionsRoute` is learned from the first read or the first `404`
   * — so both facts are asked, and neither is guessed from a session.
   */
  private get orderOwnedByCloud(): boolean {
    return (
      this.featureAuthority("feedOrder") === "cloud" ||
      this.featureAuthority("categoryOrder") === "cloud"
    );
  }

  /**
   * Reads the account's arrangement once and keeps the newer copy.
   *
   * Behind the first paint on purpose: preferences are loaded and the sidebar
   * is drawn from them, so nothing here is allowed to delay a frame. `404` is
   * an adapter that predates the route — the local order stands and nothing is
   * said, because nothing is wrong. Any other failure is equally quiet: the
   * local arrangement is on screen and it is still true.
   *
   * A read, not a claim: the route is how the server's copy is discovered, and a
   * server with no arrangement store answers `404` and teaches `positionsRoute`
   * that it has none. What it adopts is the account's own order, which is the
   * only copy a second device could have written.
   *
   * No write follows this read. If the local copy wins it is already newer than
   * what the server holds, and the next drag sends it up with a newer stamp
   * still — so there is no need to talk to the server twice at launch.
   */
  private async adoptPositionsFromAccount(): Promise<void> {
    const session = this.session;
    if (session === null) return;
    const read = await reconcilePositions(transport, session, {
      updatedAt: this.positionsStamp,
      categories: [...this.categoryOrder],
      feeds: [...this.feedOrder],
    });
    // Signed out, or another account, while the read was in flight.
    if (this.session !== session) return;
    if (read.kind === "missing") {
      this.positionsRoute = "missing";
      return;
    }
    if (read.kind === "failed") return;
    this.positionsRoute = "available";
    if (read.kind === "remote") this.adoptPositions(read.positions);
  }

  /**
   * Sends the arrangement, after the drag has already been drawn and saved.
   *
   * Never before, and never instead of: the arrays are the render source, so a
   * drag costs a repaint and nothing else. Queued rather than fired in
   * parallel, so two drags in a row reach the server in the order they
   * happened and the newest stamp is the last word.
   *
   * Ask the ladder first: sending the arrangement to a backend that cannot hold
   * one is a request that can only fail, and — for a reader whose extras the
   * cloud carries — a second writer for an order the cloud is authoritative for.
   */
  private sendPositions(): void {
    const session = this.session;
    if (session === null || this.positionsRoute === "missing" || this.orderOwnedByCloud) return;
    const lists = this.drawnPositions();
    if (lists === null) return;
    const generation = (this.positionsGeneration += 1);
    this.positionsChain = this.positionsChain.then(() => this.writePositions(session, lists, generation));
  }

  private async writePositions(session: Session, lists: PositionsLists, generation: number): Promise<void> {
    if (this.session !== session || this.positionsRoute === "missing") return;
    // A refusal has already ruled against the order this write was built from:
    // sending it now would be the fight the 409 asked us not to have.
    if (generation <= this.positionsVoided) return;
    // What this write is stamped against.
    const previous = this.positionsStamp;
    let write: Awaited<ReturnType<typeof savePositions>>;
    try {
      write = await savePositions(transport, session, lists, previous);
    } catch {
      // Network, auth, a 500: the local order is what the user is looking at
      // and it stays. The next drag sends a newer stamp and carries this one
      // with it, so nothing is retried here.
      return;
    }
    if (this.session !== session) return;
    if (write.kind === "missing") {
      this.positionsRoute = "missing";
      return;
    }
    this.positionsRoute = "available";
    if (write.kind === "stored") {
      this.positionsStamp = Math.max(this.positionsStamp, write.positions.updatedAt);
      this.savePrefs();
      return;
    }

    // Refused: another device arranged this later. Not a fight and not a retry
    // — read the copy that won, adopt it, and drop every drag still queued
    // behind this one: they were built from an order that has just lost, and
    // sending them would take the arrangement back by force. The next drag,
    // after this one is on screen, is the next chance to disagree.
    this.positionsVoided = Math.max(this.positionsVoided, this.positionsGeneration);
    const read = await reconcilePositions(transport, session, { updatedAt: previous, categories: [], feeds: [] });
    if (this.session !== session) return;
    if (read.kind === "remote") this.adoptPositions(read.positions);
  }

  /**
   * Opens the menu for a category row.
   *
   * The hidden state is re-read here rather than trusted: hide/show is the item
   * people reach for from this menu, and a stale `available: false` from a failed
   * state call at sign-in would silently remove it. The read is cheap and the
   * menu is already open by the time it lands.
   */
  openCategoryMenu(label: string, point: Point): void {
    this.menu = { x: point.x, y: point.y, target: { kind: "category", label }, stage: "none" };
    // Only when the server's state is missing: re-reading a state that is already there would put
    // a request behind every right-click. The question is about the *server*, not about whether a
    // set exists — a library that keeps its own set still wants to notice the day the extension
    // appears, because then the set moves to the server and this device stops owning it.
    if (this.session !== null && !this.hiddenCategories.available && !this.hiddenBusy) {
      void this.loadHiddenState();
    }
  }

  /** Opens the menu for a feed row: removal, and the confirmation of it. */
  openFeedMenu(feed: { id: string; title: string }, point: Point): void {
    this.menu = {
      x: point.x,
      y: point.y,
      target: { kind: "feed", id: feed.id, title: feed.title },
      stage: "none",
    };
  }

  closeCategoryMenu(): void {
    this.menu = null;
  }

  /**
   * Runs one menu item.
   *
   * Anything that writes closes the menu first, so the row's new state is
   * visible without anything on top of it — the change is optimistic either
   * way. Asking to remove a feed does not write: it swaps the menu into its
   * confirmation step, which is the point of a confirmation step.
   */
  async applyMenuAction(action: MenuAction): Promise<WriteOutcome<HiddenCategoriesState | FavoritesState> | null> {
    const menu = this.menu;
    if (menu === null) return null;
    const target = menu.target;
    // Where the menu was: the flood leaves from the point that was clicked, not
    // from the middle of the screen.
    const origin = { x: menu.x, y: menu.y };

    switch (action.type) {
      case "confirm-remove":
        this.menu = { ...menu, stage: "confirm" };
        return null;
      case "cancel-remove":
        // Back out of a confirmation. A category's second step returns to the
        // choice it was made from rather than closing: the reader changing their
        // mind about *which* removal wants the other option, not the menu gone.
        this.menu =
          menu.stage === "unfile" || menu.stage === "feeds" ? { ...menu, stage: "choose" } : null;
        return null;
      case "open-move":
        if (target.kind !== "feed") {
          this.menu = null;
          return null;
        }
        this.menu = { ...menu, stage: "move" };
        return null;
      case "open-new-category":
        if (target.kind !== "feed") {
          this.menu = null;
          return null;
        }
        this.menu = { ...menu, stage: "name" };
        return null;
      case "cancel-move":
        // The move's two steps are one question; backing out of either returns
        // to the feed menu rather than closing it.
        this.menu = { ...menu, stage: "none" };
        return null;
      case "move-to": {
        this.menu = null;
        if (target.kind !== "feed") return null;
        await this.moveFeedTo(target.id, action.to);
        return null;
      }
      case "new-category": {
        if (target.kind !== "feed") {
          this.menu = null;
          return null;
        }
        const asked = checkCategoryName(
          action.name,
          this.allCategories.map((group) => group.label),
        );
        // The form checks this before it submits; a name that got past it is a
        // bug, not a choice, so nothing is written and the menu stays open on
        // the form with the reason in the app's own error line.
        if (asked.problem !== null) {
          this.error = asked.problem;
          return null;
        }
        this.menu = null;
        await this.moveFeedTo(target.id, asked.name);
        return null;
      }
      case "remove-feed": {
        this.menu = null;
        if (target.kind !== "feed") return null;
        await this.removeFeed(target.id);
        return null;
      }
      case "remove-category":
        if (target.kind !== "category") {
          this.menu = null;
          return null;
        }
        this.menu = { ...menu, stage: "choose" };
        return null;
      case "category-unfile":
        this.menu = { ...menu, stage: "unfile" };
        return null;
      case "category-remove-feeds":
        this.menu = { ...menu, stage: "feeds" };
        return null;
      case "confirm-category-unfile":
      case "confirm-category-remove-feeds": {
        this.menu = null;
        if (target.kind !== "category") return null;
        const fate = action.type === "confirm-category-unfile" ? "unfile" : "remove";
        await this.removeCategory(target.label, fate);
        return null;
      }
      case "hidden":
        this.menu = null;
        if (target.kind !== "category") return null;
        floods.emit(action.hidden ? "hidden" : "revealed", origin);
        return this.setCategoryHidden(target.label, action.hidden);
      case "pin":
        this.menu = null;
        floods.emit(action.pinned ? "pin" : "unpin", origin);
        if (target.kind === "category") {
          await this.setCategoryPinned(target.label, action.pinned);
          return null;
        }
        this.setFeedPinned(target.id, action.pinned);
        return null;
      case "full-text":
        this.menu = null;
        if (target.kind !== "feed") return null;
        // Nothing leaves this device and nothing can fail: the answer is read by
        // both surfaces out of the ledger, so the pane redraws from the same
        // fact the menu will show next time it opens.
        this.setFeedExtract(target.id, action.mode);
        return null;
      case "icon":
        // The chooser is UI, and it is opened by whoever drew the menu: this
        // store's job ends with the menu it just closed. Answered rather than
        // ignored so the switch stays exhaustive over `MenuAction`.
        this.menu = null;
        return null;
      case "refresh": {
        this.menu = null;
        // The row's own stream: a feed is itself, a category is the label every
        // feed under it carries.
        const stream =
          target.kind === "feed"
            ? target.id
            : this.categories.find((group) => group.label === target.label)?.id;
        if (stream === undefined) return null;
        await this.refreshRow(stream, target.kind === "category");
        return null;
      }
    }
  }

  /**
   * Refresh one row: a feed, or a category and the feeds under it.
   *
   * The honest half is the server's. A GReader endpoint has no "crawl this feed
   * now" call — FreshRSS says as much in its own tracker — so on an account this
   * asks for that stream's newest page and the counts beside it, and posts
   * appear once the server has crawled them. A library on this device does have
   * a fetch, and then this really does go and read the feed, which is the same
   * difference `refresh()` already has.
   *
   * The open list is reloaded only when the row is what is on screen — the feed
   * itself, or a category one of whose feeds is the open stream. Doing it for
   * every row would throw away the reader's place in a stream they were not
   * asking about.
   */
  async refreshRow(stream: string, category: boolean): Promise<void> {
    if (!this.canRead) return;
    this.sync = this.syncTracker.begin();
    try {
      const fetcher = this.source().fetchNew;
      if (fetcher !== undefined) await fetcher.call(this.source(), { wake: "manual" });
      await this.flushWrites(true);
      const open = this.activeStream;
      const onScreen =
        open === stream ||
        (category &&
          (this.categories.find((group) => group.id === stream)?.feeds ?? []).some(
            (feed) => feed.id === open,
          ));
      await Promise.all([
        this.loadSidebar(this.syncReport),
        ...(onScreen ? [this.reloadStream({ force: true, report: this.syncReport })] : []),
      ]);
    } finally {
      this.sync = this.syncTracker.finish();
    }
  }

  /**
   * Locks the curtain, locally first.
   *
   * The lock is a single flag: setting it here makes the sidebar drop the
   * hidden categories and every hint about them immediately, then the server
   * is told. If the server refuses (no passcode) the flag rolls back and the
   * reason is shown, rather than the UI lying until the next refresh.
   */
  async lockHidden(): Promise<void> {
    const session = this.session;
    if (!this.hiddenAvailable || this.hiddenBusy) return;

    // A library with no extension keeps the passcode on this device, so the curtain is a local
    // flag: no request to make, and nothing to roll back.
    if (hiddenStore(this.featureAuthority("hiddenCategories"), this.onAServer) === "local") {
      if (this.localHidden.passcode === "") {
        this.lockNotice = "Set a passcode first.";
        return;
      }
      this.updateLocalHidden({ locked: true });
      this.lockNotice = null;
      return;
    }

    if (session === null) return;

    const previous = this.hiddenCategories;
    this.hiddenBusy = true;
    this.lockNotice = null;
    this.hiddenCategories = { ...previous, locked: true };
    try {
      const result = await apiLockHidden(transport, session);
      this.hiddenCategories = result.hiddenCategories;
      this.lockNotice = null;
      // Cached now, not at the next read: an app locked a second before quitting
      // must be locked on the first frame of the next launch, not after it.
      this.saveApiSnapshot();
      // Locking hides categories server-side too, so the feed list can change.
      this.hiddenWriteGen += 1;
      this.scheduleHiddenCatchUp();
    } catch (error) {
      this.hiddenCategories = previous;
      this.lockNotice = lockFailure(error);
      // A server that does not know the route is a server whose extension is
      // behind the app. Re-reading its state is how the panel stops offering a
      // passcode it already has, without needing an app restart.
      if (error instanceof ApiError) void this.loadHiddenState();
    } finally {
      this.hiddenBusy = false;
    }
  }

  /**
   * Unlocks with a passcode. Deliberately not optimistic: unlocking without
   * checking the code would be a cosmetic lock.
   */
  async unlockHidden(passcode: string): Promise<boolean> {
    const session = this.session;
    if (!this.hiddenAvailable || this.hiddenBusy) return false;

    if (hiddenStore(this.featureAuthority("hiddenCategories"), this.onAServer) === "local") {
      if (this.localHidden.passcode === "") return false;
      if (passcode.trim() !== this.localHidden.passcode) {
        this.lockNotice = "Wrong passcode.";
        return false;
      }
      this.updateLocalHidden({ locked: false });
      this.lockNotice = null;
      return true;
    }

    if (session === null) return false;

    this.hiddenBusy = true;
    this.lockNotice = null;
    try {
      const result = await apiUnlockHidden(transport, session, passcode);
      this.hiddenCategories = result.hiddenCategories;
      // An unlock is the one answer allowed to lift the curtain, so the snapshot
      // that holds it down is rewritten from it.
      this.saveApiSnapshot();
      // No light from here: the band pulses green in place (SidebarBand), which
      // is the app answering rather than the window celebrating.
      return true;
    } catch (error) {
      if (error instanceof ApiError) {
        // A wrong code still reports authoritative state; take it.
        if (error.state !== null) {
          this.hiddenCategories = error.state;
        }
        this.lockNotice = error.code === "wrong_passcode" ? "Wrong passcode." : lockFailure(error);
        if (error.code === "route_not_found") void this.loadHiddenState();
      } else {
        this.lockNotice = "Could not unlock. Check your connection.";
      }
      return false;
    } finally {
      this.hiddenBusy = false;
    }
  }

  /** Sets or clears the passcode. Empty input disables locking entirely. */
  async setHiddenPasscode(passcode: string): Promise<boolean> {
    const session = this.session;
    if (!this.hiddenAvailable || this.hiddenBusy) return false;

    if (hiddenStore(this.featureAuthority("hiddenCategories"), this.onAServer) === "local") {
      const digits = passcode.replace(/\D/g, "").slice(0, 12);
      // Clearing the code lifts the curtain: a lock with no code is a lock with no way in.
      this.updateLocalHidden({ passcode: digits, locked: digits === "" ? false : this.localHidden.locked });
      this.lockNotice = null;
      return true;
    }

    if (session === null) return false;

    this.hiddenBusy = true;
    this.lockNotice = null;
    try {
      const result = await apiSetHiddenPasscode(transport, session, passcode);
      this.hiddenCategories = result.hiddenCategories;
      // Setting or clearing the passcode is a lock fact: clearing it unlocks, so
      // the snapshot has to follow or the next launch would draw the old one.
      this.saveApiSnapshot();
      return true;
    } catch (error) {
      this.lockNotice = error instanceof ApiError ? error.message : "Could not save the passcode.";
      return false;
    } finally {
      this.hiddenBusy = false;
    }
  }

  /**
   * Hides or shows one category: drawn now, stored in one place.
   *
   * With the extension, that place is the server (drawn optimistically, sent in
   * order). Without it, that place is this device: the label goes into the
   * local set, the prefs blob keeps it, and nothing is sent — there is no route
   * to send to, and no failure to report. The rows themselves are never removed
   * from `subscriptions`, so a reveal needs no repair work the way a Strict-mode
   * reveal does: the same list is simply filtered through the new set.
   *
   * The authority is asked **first**, because "is there a session" is not the
   * same question: a library on this device has no session and still hides, and
   * a paid profile has one and may not be the store. A press is never refused
   * for want of a server — only a press the server is the store for needs one.
   */
  async setCategoryHidden(label: string, hidden: boolean): Promise<HiddenWriteOutcome | null> {
    if (this.hiddenAuthority === "local") {
      // Already in that state: the extension's own path refuses the same way, so
      // a second press costs nothing and, in particular, no storage write.
      if (isLocallyHidden(this.localHidden, label) === hidden) return null;
      this.updateLocalHidden({ categories: withHidden(this.localHidden.categories, label, hidden) });
      return null;
    }

    const session = this.session;
    if (session === null) return null;

    const id = this.categoryId(label);
    if (id === null) return null;

    const previous = this.hiddenCategories;
    const optimistic = withCategoryHidden(previous, id, hidden);
    if (optimistic === previous) return null;
    this.hiddenCategories = optimistic;
    // A reveal puts back the rows the server's list omits, before anything is
    // awaited. A hide needs nothing: the hidden state now filters the row out.
    if (!hidden) this.revealRows(optimistic);

    const token = (this.hiddenIdTokens.get(id) ?? 0) + 1;
    this.hiddenIdTokens.set(id, token);
    this.hiddenWriteGen += 1;

    return this.enqueueHidden(async () => {
      try {
        const result = await apiSetCategoryHidden(transport, session, id, hidden);
        // A newer intent for this category owns the screen; its own reply will
        // settle it, so this one is only good for the error text.
        if (token === this.hiddenIdTokens.get(id)) this.commitHidden(result.hiddenCategories);
        return { kind: "applied", changed: result.changed, state: result.hiddenCategories };
      } catch (error) {
        return this.failHidden(error, token === this.hiddenIdTokens.get(id), previous);
      }
    });
  }

  /** Switches the hidden-categories view: drawn now, stored in one place. */
  async setHiddenView(view: HiddenView): Promise<HiddenWriteOutcome | null> {
    // The extension absent (or a library on this device): the view is this
    // device's to keep. There is nothing to queue and nothing to reconcile, so
    // the eye answers on the press — with no session, on any server.
    if (this.hiddenAuthority === "local") {
      this.updateLocalHidden({ view });
      return null;
    }

    const session = this.session;
    if (session === null) return null;

    if (!this.hiddenCategories.available || this.hiddenCategories.locked) return null;

    // Nothing to say: the view in hand already is the one being asked for, and
    // nothing is queued behind it. Re-sending it would be a second write to the
    // extension's store for a value it already holds — the exact traffic that
    // used to overlap with another client's write.
    if (this.hiddenCategories.view === view && this.hiddenPending === 0) return null;

    const previous = this.hiddenCategories;
    this.hiddenCategories = withView(previous, view);
    // `revealed` draws every category and `only` draws just the hidden ones;
    // either way the list in hand can be missing rows Strict omitted, so they
    // are filled from the last list the server sent before the write is queued.
    if (view !== "hidden") this.revealRows(this.hiddenCategories);
    const token = ++this.hiddenViewToken;
    this.hiddenWriteGen += 1;

    return this.enqueueHidden(async () => {
      try {
        const result = await apiSetView(transport, session, view);
        if (token === this.hiddenViewToken) this.commitHidden(result.hiddenCategories);
        return { kind: "applied", changed: result.changed, state: result.hiddenCategories };
      } catch (error) {
        return this.failHidden(error, token === this.hiddenViewToken, previous);
      }
    });
  }

  /** Runs hidden writes one at a time, in the order they were asked for. */
  private enqueueHidden<T>(task: () => Promise<T>): Promise<T> {
    this.hiddenPending += 1;
    const settled = (): void => {
      this.hiddenPending = Math.max(0, this.hiddenPending - 1);
      this.scheduleHiddenCatchUp();
    };
    const run = this.hiddenChain.then(task, task);
    this.hiddenChain = run.then(settled, settled);
    return run;
  }

  /**
   * Reloads the sidebar once the hidden writes have drained.
   *
   * In Strict mode the extension hides a category by dropping the priority of
   * every feed in it, and the GReader subscription list then stops reporting
   * those feeds. The local rows we drew optimistically are all we have until
   * the server's list is read again, so a "Show" would leave the category with
   * no feeds under it — looking like the unhide had not worked. Light mode only
   * sets the view, so nothing needs re-reading there.
   *
   * Debounced, and skipped if another intent arrived meanwhile: the reply for
   * the newer intent is authoritative and reloading on top of it would fight
   * the optimistic draw.
   */
  private scheduleHiddenCatchUp(): void {
    if (!this.hiddenAvailable || this.hiddenCategories.mode !== "strict") return;
    if (this.hiddenCatchUp !== null) clearTimeout(this.hiddenCatchUp);
    const generation = this.hiddenWriteGen;
    this.hiddenCatchUp = setTimeout(() => {
      this.hiddenCatchUp = null;
      if (generation !== this.hiddenWriteGen) {
        this.scheduleHiddenCatchUp();
        return;
      }
      void this.loadSidebar();
    }, 250);
  }

  /**
   * Draws a state the server just returned.
   *
   * A reply that predates a lock is not allowed to undo it: `locked` is sticky
   * until an explicit unlock answers.
   */
  private commitHidden(state: HiddenCategoriesState): void {
    this.hiddenCategories =
      this.hiddenCategories.locked && !state.locked ? { ...state, locked: true } : state;
  }

  /**
   * The failure half of a hidden write.
   *
   * When a newer intent has already replaced this one, the optimistic state for
   * that newer intent is what the user is looking at, so nothing is drawn — the
   * newer write is still queued and will settle it. Otherwise a failure that
   * carries state reconciles to it, and a stateless failure restores the state
   * from before this write.
   */
  private failHidden(
    error: unknown,
    current: boolean,
    previous: HiddenCategoriesState,
  ): HiddenWriteOutcome {
    if (!current) {
      return { kind: "failed", message: "", state: this.hiddenCategories };
    }

    if (error instanceof ApiError) {
      if (error.state !== null) {
        this.commitHidden(error.state);
        return {
          kind: "reconciled",
          status: error.status,
          code: error.code,
          message: error.message,
          state: error.state,
        };
      }
      this.hiddenCategories = previous;
      this.error = error.message;
      return { kind: "failed", message: error.message, state: previous };
    }

    const message = error instanceof Error ? error.message : String(error);
    this.hiddenCategories = previous;
    this.error = message;
    return { kind: "failed", message, state: previous };
  }

  /**
   * Favorites or unfavorites one category: optimistically, then against the
   * server.
   *
   * `changed: false` is a success — the server was already in that state — so
   * it is drawn exactly like a change and reported to nobody.
   */
  async setCategoryFavorite(label: string, favorite: boolean): Promise<FavoritesWriteOutcome | null> {
    const session = this.session;
    const id = this.favoriteId(label);
    if (session === null || id === null || !this.favoritesAvailable || this.favoritesBusy) return null;

    this.favoritesBusy = true;
    try {
      const outcome = await applyFavoritesWrite(
        this.favorites,
        withCategoryFavorite(this.favorites, id, favorite),
        (next) => {
          this.favorites = next;
        },
        () => apiSetCategoryFavorite(transport, session, id, favorite),
      );
      this.settleFavorites(outcome);
      return outcome;
    } finally {
      this.favoritesBusy = false;
    }
  }

  /**
   * Switches the favorites view: drawn now, sent when the wire is free.
   *
   * A press is never swallowed. One write at a time keeps the wire simple, but
   * the screen changes on the press, and a press that arrives while the last
   * write is still out is remembered and sent when it settles — so clicking
   * through the cycle quickly cannot leave the label and the list disagreeing
   * with what was asked for.
   */
  async setFavoritesView(view: FavoriteView): Promise<FavoritesWriteOutcome | null> {
    const session = this.session;
    if (session === null || !this.favoritesAvailable) return null;

    if (this.favoritesBusy) {
      this.favorites = withFavoritesView(this.favorites, view);
      this.favoritesQueuedView = view;
      return null;
    }

    this.favoritesBusy = true;
    try {
      const outcome = await applyFavoritesWrite(
        this.favorites,
        withFavoritesView(this.favorites, view),
        (next) => {
          this.favorites = next;
        },
        () => apiSetFavoritesView(transport, session, view),
      );
      this.settleFavorites(outcome);
      return outcome;
    } finally {
      this.favoritesBusy = false;
      const queued = this.favoritesQueuedView;
      this.favoritesQueuedView = null;
      if (queued !== null && queued !== this.favorites.view) void this.setFavoritesView(queued);
    }
  }

  /** One click on the header control: the next view in the cycle. */
  async cycleFavoritesView(): Promise<FavoritesWriteOutcome | null> {
    return this.setFavoritesView(viewAfter(this.favorites.view));
  }

  get selected(): StreamItem | null {
    return this.items.find((item) => item.id === this.selectedId) ?? null;
  }

  /**
   * Every category the server reported, unfiltered. Hidden ones are still in
   * here: GReader cannot tell "hidden" from "deleted", so the extension state
   * is the only way to know, and `categories` applies it.
   */
  /** The last build, with the state it was built from, so a read is not a rebuild. */
  private allCategoriesMemo: {
    subscriptions: Subscription[];
    feedOrder: string[];
    records: RemovedEntry[];
    value: CategoryGroup[];
  } | null = null;

  /**
   * Every feed the sidebar draws, minus the removed ones.
   *
   * The removal is applied here rather than in the component so that one answer
   * serves every surface: the rows, the counts, the empty state and the drag
   * seeding all read this. A removed feed is skipped outright, and a category
   * whose every feed is gone stops existing because no feed carries it — which
   * is also what makes a category-level removal disappear without a second rule.
   */
  get allCategories(): CategoryGroup[] {
    const memo = this.allCategoriesMemo;
    const records = removal.records;
    if (
      memo !== null &&
      memo.subscriptions === this.subscriptions &&
      memo.feedOrder === this.feedOrder &&
      memo.records === records
    ) {
      return memo.value;
    }
    const hiddenFeeds = removal.feedIds;
    const hiddenLabels = removal.categoryLabels;
    const groups = new Map<string, CategoryGroup>();
    for (const feed of this.subscriptions) {
      if (hiddenFeeds.has(feed.id)) continue;
      const cats = feed.categories?.length
        ? feed.categories
        : [{ id: "user/-/label/Uncategorized", label: "Uncategorized" }];
      for (const category of cats) {
        if (hiddenLabels.has(category.label)) continue;
        const group = groups.get(category.id) ?? {
          id: category.id,
          label: category.label,
          feeds: [],
        };
        if (!group.feeds.some((entry) => entry.id === feed.id)) {
          group.feeds.push(feed);
        }
        groups.set(category.id, group);
      }
    }
    const value = [...groups.values()]
      .map((group) => ({
        ...group,
        // Name order is the base — FreshRSS returns feeds in its own order and
        // never by hand. A drag adds an arrangement on top of that base, and
        // anything the user has not dragged keeps its alphabet.
        feeds: sortByOrder(
          [...group.feeds].sort((a, b) => a.title.localeCompare(b.title)),
          this.feedOrder,
        ),
      }))
      .sort((a, b) => a.label.localeCompare(b.label));
    this.allCategoriesMemo = {
      subscriptions: this.subscriptions,
      feedOrder: this.feedOrder,
      records,
      value,
    };
    return value;
  }

  /** The last arranged sidebar, and the state it was arranged from. */
  private categoriesMemo: {
    base: CategoryGroup[];
    hidden: HiddenCategoriesState;
    view: PinView;
    pins: LocalPins;
    favorites: FavoritesState;
    feedOrder: string[];
    categoryOrder: string[];
    value: CategoryGroup[];
  } | null = null;

  /**
   * The sidebar's categories, with the hidden-categories view applied.
   *
   * The filter reads `hiddenScope`, not the extension's block: with the
   * extension absent that is this device's set, and the two are never merged.
   * Memoised on purpose: a getter is read once per row while the sidebar draws,
   * and rebuilding here is a full sort of every feed in every category. At a
   * real account's size that turned one paint into minutes of blocked main
   * thread — the window looked frozen because it was, inside this function.
   */
  get categories(): CategoryGroup[] {
    const base = this.allCategories;
    const memo = this.categoriesMemo;
    const scope = this.hiddenScope;
    if (
      memo !== null &&
      memo.base === base &&
      memo.hidden === scope &&
      memo.view === this.pinView &&
      memo.pins === this.localPins &&
      memo.favorites === this.favorites &&
      memo.feedOrder === this.feedOrder &&
      memo.categoryOrder === this.categoryOrder
    ) {
      return memo.value;
    }
    const value = arrangeByPins(
      visibleGroups(base, scope),
      this.pinView,
      (label) => this.isCategoryPinned(label),
      (id) => this.isFeedPinned(id),
      this.feedOrder,
      this.categoryOrder,
    );
    this.categoriesMemo = {
      base,
      hidden: this.hiddenCategories,
      view: this.pinView,
      pins: this.localPins,
      favorites: this.favorites,
      feedOrder: this.feedOrder,
      categoryOrder: this.categoryOrder,
      value,
    };
    return value;
  }

  /**
   * A stream's unread count, with the removed feeds taken out.
   *
   * The server answers per feed and per label, and its label and Reading-list
   * numbers are sums over the feeds inside them. A row that has left the sidebar
   * must leave those sums too, or "removed" reads as "still counting". The feed's
   * own count is still in the map — nothing was sent, so nothing was forgotten —
   * which is exactly what lets a restore put the number back.
   *
   * A removed *category* subtracts nothing: its feeds are still subscribed and
   * still counted, they have only been unfiled, so the label's own number is
   * already the server's answer for what is left in it.
   */
  countFor(id: string): number {
    if (isSourceStream(id)) {
      const feeds = feedsOfSource(this.categories.flatMap((category) => category.feeds), id);
      return feeds.reduce((sum, feed) => sum + this.countFor(feed.id), 0);
    }
    const base = this.counts.get(id) ?? 0;
    const records = removal.records;
    if (records.length === 0 || this.counts.size === 0) return base;
    const hidden = removal.feedIds;
    if (hidden.size === 0) return base;
    if (hidden.has(id)) return 0;
    const list = id === READING_LIST;
    const label = id.startsWith(LABEL_PREFIX) ? id.slice(LABEL_PREFIX.length) : null;
    if (!list && label === null) return base;
    let quiet = 0;
    for (const entry of records) {
      if (entry.kind === "feed") {
        if (!list && (entry.folder ?? "Uncategorized") !== label) continue;
        quiet += this.counts.get(entry.id) ?? 0;
      } else if (list) {
        // A removed category takes its feeds out of the list's total too: their
        // posts are filtered from the list, so the badge must agree. Its own
        // label row is gone, so there is no label badge left to correct.
        for (const feedId of feedsOf(entry)) quiet += this.counts.get(feedId) ?? 0;
      }
    }
    return Math.max(0, base - quiet);
  }

  /**
   * The count, if the server gave one.
   *
   * `unread-count` answers per label and per feed, and omits the starred stream
   * entirely — so `countFor` there reports a zero nobody said. A row that would
   * print that zero prints nothing instead; a zero is a claim.
   */
  countIfKnown(id: string): number | null {
    return this.counts.get(id) ?? null;
  }

  /** FreshRSS reports unread totals per stream id in one call. */
  private setCounts(entries: { id: string; count: number }[]): void {
    for (const entry of entries) {
      this.counts.set(entry.id, entry.count);
    }
  }

  /**
   * Everything one account's session put on screen, cleared before another one
   * starts.
   *
   * `start` is re-entered when the account changes, not only when the app
   * launches: the reader is one object for the whole run, so a feed list, a post,
   * a count or a hidden-category set left over from the account that was in use
   * would be painted under the new account's name until its own requests landed —
   * and a count map only ever gains entries, so the old numbers would sit beside
   * the new ones for the rest of the run. Preferences, the open stream and the
   * scroll position are not cleared here: they are read back below, from the new
   * account's own keys.
   */
  private resetForAccount(): void {
    this.subscriptions = [];
    this.mergedSections = [];
    this.mergedCursors = {};
    this.tags = [];
    this.items = [];
    this.counts.clear();
    this.busyItems.clear();
    this.selectedId = null;
    this.continuation = undefined;
    this.activeStream = READING_LIST;
    this.activeTitle = "Reading list";
    this.authorFilter = null;
    this.expandedFeedId = null;
    this.menu = null;
    this.hiddenCategories = unavailableState();
    this.hiddenError = null;
    this.favorites = unavailableFavorites();
    this.lockNotice = null;
    // The remembered rows belong to the account whose server sent them.
    this.rememberedSidebar = null;
    // The state route and the snapshot were one server's answer; the next
    // account is asked about on its own — and so is what its backend can store,
    // which is a fact about that server and not about this one.
    this.stateRouteMissing = false;
    this.believed = {};
    this.observed = undefined;
    this.apiSnapshotPainted = false;
    // The routes below were learned from one server; the next account has its own.
    this.positionsRoute = "unknown";
    this.lastSyncAt = 0;
    this.articleScrollRestore = null;
    this.listScrollRestore = null;
    this.liveScroll.article = 0;
    this.liveScroll.list = 0;
    // Requests signed with the previous token have no business landing after
    // the switch, and neither do guesses about the previous account's feeds.
    this.loads.abandonAll();
    this.prefetches.clear();
    this.streamScroll.clear();
  }

  /**
   * Starts reading, from a profile or from a session.
   *
   * A bare `Session` is still accepted because a signed-in account *is* a
   * profile with one more field: `syncProfile` supplies the GReader backend the
   * session always implied, so a caller holding only a session — the account
   * switcher, a test — does not have to build the profile itself.
   */
  async start(input: ReaderProfile | Session): Promise<void> {
    const profile: ReaderProfile = "kind" in input ? input : syncProfile(input);
    // Every account this device has signed in, in the order they were added, before
    // the one being resumed is filed — so Pane 1 keeps that order across launches
    // instead of putting whichever account was last read at the top. Without this a
    // launch knows exactly one account, and with nothing to put a band on, the bands
    // would be a feature that only exists until the app is restarted. Nothing here
    // reads them: a band fetches its tree when it is opened.
    this.adoptAccounts(readSessions().map((session) => syncProfile(session)));
    // Filed before anything reads it: a launch that fails mid-hydration still has an
    // account in Pane 1, and the next launch finds it where it left it.
    this.fileAccount(profile);
    this.resetForAccount();
    this.profile = profile;
    // The copy this slug had was drawn from the *previous* account's reader state;
    // asking again rebuilds it from this one's.
    if (this.accountSidebars[profile.slug] !== undefined) {
      const kept = { ...this.accountSidebars };
      delete kept[profile.slug];
      this.accountSidebars = kept;
    }
    this.backend = profile.backend;
    this.session = profile.session;
    this.error = null;
    this.loadPrefs();
    // The account's removals, before the sidebar paints: a row that is waiting in
    // Recently removed must not flash in the tree as the account switches.
    removal.setScope(this.scope);
    // The account's copy is read once, behind the first paint: the prefs above
    // are already what the sidebar draws, so this must not be awaited here.
    this.positionsLanded = this.adoptPositionsFromAccount().catch(() => {});
    const place = this.readPlace();
    // Paint what we had last time before asking the network for anything.
    await this.hydrateSidebar();
    const stream = place.streamId ?? READING_LIST;
    const title = place.streamId === null ? "Reading list" : place.streamTitle;
    // `loadSidebar` carries three feed reads and the extension state, and they
    // ride beside the open stream: the state read is the live answer to the
    // snapshot painted above, so it must land in the same round as the sidebar
    // rather than after it.
    const [sidebarLanded] = await Promise.all([this.loadSidebar(), this.openStream(stream, title)]);
    // A launch load is a sync: it fetches the sidebar and the open stream. Only
    // when both landed — a failed launch leaves this at zero, which is how auto
    // sync knows to retry at once instead of waiting out an interval.
    if (sidebarLanded && this.error === null) this.lastSyncAt = Date.now();
    // A removal whose window ran out while the app was closed sends now. After the
    // sidebar, not before: what the reader sees first is their library, and a
    // feed quietly leaving the server is not something to wait on.
    if (sidebarLanded) void this.sweepRemovals();
    // A library on this device has no crawler behind it, so this is the crawl.
    // Started after the stored articles are drawn rather than before: what the
    // reader already had is worth seeing without waiting for the network.
    if (this.backend?.fetchNew !== undefined) void this.fetchNewInto("launch");
    if (place.streamId !== null && this.error !== null) {
      // The feed has been deleted or renamed since: land somewhere real rather
      // than leaving a dead stream and an error on screen at sign-in.
      this.error = null;
      await this.openStream(READING_LIST, "Reading list");
      this.savePlace();
      return;
    }
    this.expandedFeedId = place.expandedFeedId;
    // The post is only reopened from what the first page holds; an older one is
    // not worth a request of its own, and the feed is open either way.
    const open = place.articleId === null ? undefined : this.items.find((item) => item.id === place.articleId);
    if (open !== undefined) {
      this.select(open);
      // Resume on the line that was being read, not at the top of the post.
      this.liveScroll.article = place.articleScroll;
      this.articleScrollRestore = place.articleScroll > 0 ? place.articleScroll : null;
    }
    this.liveScroll.list = place.listScroll;
    this.listScrollRestore = place.listScroll > 0 ? place.listScroll : null;
    this.savePlace();
  }

  /** Where this account was last time, or nowhere. */
  private readPlace(): Place {
    if (typeof localStorage === "undefined") return { ...EMPTY_PLACE };
    return readStoredPlace(localStorage, this.scope);
  }

  /**
   * Called whenever the feed, post or unfolded feed changes. Storage that is
   * full or blocked just means the app opens on the Reading list, so failures
   * are silent by design.
   */
  private savePlace(): void {
    // A pane is not the account's place: the arrangement it belongs to is its
    // own document, written through `onPanePlace` by whoever owns the split.
    if (this.isPane) {
      this.onPanePlace?.();
      return;
    }
    if (typeof localStorage === "undefined") return;
    writeStoredPlace(localStorage, this.scope, {
      streamId: this.activeStream,
      streamTitle: this.activeTitle,
      articleId: this.selectedId,
      expandedFeedId: this.expandedFeedId,
      articleScroll: this.liveScroll.article,
      listScroll: this.liveScroll.list,
    });
  }

  private diskKey(name: string): string | null {
    const scope = this.scope;
    return scope === null ? null : scopeKey(scope, name);
  }

  private async hydrateSidebar(): Promise<void> {
    const key = this.diskKey("sidebar");
    if (key === null) return;
    const cached = await readCached<SidebarSnapshot>(key);
    if (cached === undefined) return;
    // The read is async and the session can change while it is out: rows read
    // for one account are not another account's to remember.
    if (this.diskKey("sidebar") !== key) return;
    // Kept whether or not it is painted below — the network may have won this
    // race, and a reveal later in the session still needs these rows.
    this.rememberedSidebar = {
      key,
      subscriptions: cached.value.subscriptions,
      counts: cached.value.counts,
      at: cached.at,
    };
    if (this.subscriptions.length > 0) return;
    const snapshot = cached.value;
    this.subscriptions = snapshot.subscriptions;
    this.tags = snapshot.tags;
    this.setCounts(snapshot.counts);
    // Only when no launch snapshot was drawn: that one was read before the first
    // frame and is at least as fresh as this blob, and drawing an older one over
    // it would be the flicker it exists to remove.
    if (snapshot.api !== undefined && !this.apiSnapshotPainted) {
      this.hiddenCategories = snapshot.api.hiddenCategories;
      this.favorites = snapshot.api.favorites;
      this.sidebarIndent = this.withLocalIndent(snapshot.api.sidebarIndent);
    }
  }

  private persistSidebar(counts: { id: string; count: number }[], complete: boolean): void {
    const key = this.diskKey("sidebar");
    if (key === null) return;
    // Under Strict the answer omits every feed in a hidden category, and a
    // launch paints this blob before any read: persisting only the answer
    // teaches the next launch that those rows do not exist, so its first reveal
    // has nothing to draw and waits for the catch-up — the exact wait this
    // cache exists to remove. The remembered copy is the union, so when the
    // read was not complete, the union is what gets written.
    const remembered = this.rememberedSidebar;
    const carry = !complete && remembered !== null && remembered.key === key;
    this.persistCopy(
      key,
      carry ? remembered.subscriptions : this.subscriptions,
      carry ? remembered.counts : counts,
    );
  }

  /** The blob itself: one sidebar, one account, one moment. */
  private persistCopy(
    key: string,
    subscriptions: Subscription[],
    counts: { id: string; count: number }[],
  ): void {
    void writeCached<SidebarSnapshot>(key, {
      subscriptions,
      tags: this.tags,
      counts,
      api: {
        hiddenCategories: this.hiddenCategories,
        favorites: this.favorites,
        sidebarIndent: this.sidebarIndent,
      },
    });
  }

  /**
   * Keeps what the server just sent, for the next reveal.
   *
   * A complete read is remembered exactly as it came — never `this.subscriptions`,
   * which a reveal may already have padded with remembered rows. A feed deleted
   * elsewhere must not be remembered back into existence by a later merge.
   *
   * An enforced read is not complete: Strict answers without the feeds in hidden
   * categories, so remembering only that answer would empty the copy the next
   * reveal draws from. For that one, the rows this answer omits are carried over
   * from the previous copy (same account, still inside the age cap), and the
   * answer wins by id wherever both have the row.
   */
  private rememberSidebar(
    key: string | null,
    subscriptions: Subscription[],
    counts: { id: string; count: number }[],
    complete: boolean,
    states: HiddenCategoriesState[],
  ): void {
    // The read took four requests: an account that started meanwhile is not the
    // one these rows belong to, so they are let go rather than mis-filed.
    if (key === null || this.diskKey("sidebar") !== key) return;
    if (!complete) {
      const carried = this.carriedRows(subscriptions, counts, states);
      if (carried !== null) {
        this.rememberedSidebar = { key, ...carried, at: Date.now() };
        return;
      }
    }
    this.rememberedSidebar = { key, subscriptions, counts, at: Date.now() };
  }

  /**
   * The answer plus the rows the previous copy holds and this one lacks.
   *
   * Only ever widens, and only with rows the enforcement could have removed:
   * one of the row's categories has to be hidden in a state the read was served
   * under. A row missing for any other reason was deleted elsewhere, and
   * carrying it would put a dead feed back in front of the reader. A previous
   * copy for another account, or one past the age cap, contributes nothing —
   * stale rows are not worth trusting, and a fresh timestamp on them would make
   * them look trustworthy.
   */
  private carriedRows(
    subscriptions: Subscription[],
    counts: { id: string; count: number }[],
    states: HiddenCategoriesState[],
  ): { subscriptions: Subscription[]; counts: { id: string; count: number }[] } | null {
    const previous = this.rememberedSidebar;
    const key = this.diskKey("sidebar");
    if (previous === null || key === null || previous.key !== key) return null;
    if (!(Date.now() - previous.at <= SIDEBAR_REMEMBERED_MAX_AGE_MS)) return null;
    const couldBeOmitted = (feed: Subscription): boolean =>
      (feed.categories ?? []).some((category) =>
        states.some((state) => isHiddenCategory(state, category.label)),
      );

    const present = new Set(subscriptions.map((feed) => feed.id));
    const extra = previous.subscriptions.filter((feed) => !present.has(feed.id) && couldBeOmitted(feed));
    if (extra.length === 0) return null;
    const carriedIds = new Set(extra.map((feed) => feed.id));
    const extraCounts = previous.counts.filter((entry) => carriedIds.has(entry.id));
    return {
      subscriptions: [...subscriptions, ...extra],
      counts: [...counts, ...extraCounts],
    };
  }

  /**
   * Draws the rows a reveal needs, from the last sidebar the server sent.
   *
   * Strict mode hides a category by dropping every feed in it to priority -10,
   * and GReader then leaves those feeds out of `subscription/list` altogether:
   * after a reveal the app holds the flag and no rows, so the sidebar stayed
   * empty until the catch-up reload landed — a 250 ms debounce plus four
   * requests. This fills exactly that hole, synchronously, before any await.
   *
   * The rule, in one line: add the remembered rows whose category the new state
   * draws and the live list does not already have, and nothing else. A row that
   * is present wins by id, so the server's own title, categories and position
   * are never overwritten; a count is taken only for a row that was added, never
   * over a live one. Nothing is ever removed, from the list or from the copy —
   * the copy is a prediction about what to draw, never authority over what is
   * hidden, because the hidden state itself is what decides what is shown. The
   * catch-up `loadSidebar` then replaces the whole list when the server answers,
   * which is what drops a feed deleted elsewhere.
   *
   * Draws nothing at all while locked: a curtain that lets remembered rows
   * through is not a curtain. A passcode is what lifts the lock, so `locked` is
   * the whole condition — an account that has set one and unlocked it is not
   * locked, and its reveals are as instant as anyone's.
   *
   * Only the extension's reveal needs this: its Strict mode drops feeds from the
   * list, where the device's own set (`resolveHidden`) never removed a row to
   * begin with — so a local reveal is simply the filter, one frame later.
   */
  private revealRows(state: HiddenCategoriesState): void {
    const remembered = this.rememberedSidebar;
    const key = this.diskKey("sidebar");
    if (remembered === null || key === null || remembered.key !== key) return;
    if (!state.available || state.locked) return;
    // `!(age <= cap)` rather than `age > cap`: a copy with no usable capture
    // time is one nobody can vouch for, and NaN compares false both ways.
    if (!(Date.now() - remembered.at <= SIDEBAR_REMEMBERED_MAX_AGE_MS)) return;

    const present = new Set(this.subscriptions.map((feed) => feed.id));
    const added: Subscription[] = [];
    for (const feed of remembered.subscriptions) {
      if (present.has(feed.id)) continue;
      const categories = feed.categories ?? [];
      if (!categories.some((category) => showsCategory(state, category.label))) continue;
      present.add(feed.id);
      added.push(feed);
    }
    if (added.length === 0) return;

    this.subscriptions = [...this.subscriptions, ...added];
    const rememberedCounts = new Map(remembered.counts.map((entry) => [entry.id, entry.count]));
    for (const feed of added) {
      if (this.counts.has(feed.id)) continue;
      const count = rememberedCounts.get(feed.id);
      if (count !== undefined) this.counts.set(feed.id, count);
    }
  }

  stop(): void {
    this.session = null;
    this.streamHistory = [];
    this.subscriptions = [];
    this.tags = [];
    this.counts.clear();
    this.items = [];
    this.selectedId = null;
    this.continuation = undefined;
    this.hiddenCategories = unavailableState();
    this.hiddenError = null;
    this.hiddenBusy = false;
    // The rows one account's server sent are not the next one's.
    this.rememberedSidebar = null;
    // Nor is a route discovered on one server's adapter one the next has.
    this.sidebarRoute = "unknown";
    this.sidebarReadGen = 0;
    // Nor are the copies Pane 1 drew under the other accounts' bands.
    this.accountSidebars = {};
    this.openAccountGroups = [];
    this.mergedSections = [];
    this.mergedCursors = {};
    this.stateRouteMissing = false;
    this.apiSnapshotPainted = false;
    this.favorites = unavailableFavorites();
    this.favoritesBusy = false;
    this.sidebarIndent = { available: false, px: SIDEBAR_INDENT_FALLBACK_PX, max: SIDEBAR_INDENT_MAX_PX };
    this.feedBusy = false;
    this.addFeedError = null;
    this.menu = null;
    this.localPins = emptyPins();
    this.localHidden = emptyHidden();
    this.feedOrder = [];
    this.categoryOrder = [];
    this.positionsStamp = 0;
    this.positionsRoute = "unknown";
    this.positionsChain = Promise.resolve();
    this.positionsGeneration = 0;
    this.positionsVoided = 0;
    this.positionsLanded = Promise.resolve();
    this.collapsedCategories = {};
  }

  async loadSidebar(report?: SyncReport): Promise<boolean> {
    // A pane reads the account's sidebar, it does not fetch one: four panes
    // asking for the same three feed reads is three requests paid four times,
    // and the rows are the account's, not one pane's.
    if (this.isPane) return false;
    if (!this.canRead) return false;
    // Every read owns the copy it lands: a full read started earlier must not
    // replace a newer one, which would bring back a feed deleted in between.
    const sidebarReadGen = (this.sidebarReadGen += 1);
    const backend = this.source();
    // Captured before the four reads: the answer is only this account's.
    const sidebarKey = this.diskKey("sidebar");
    // Was the request made while Strict was hiding rows? The state read in the
    // same batch can land a different view than the one the other reads were
    // served under, so either side being enforced makes the feed list partial.
    const stateBefore = this.hiddenCategories;
    const enforcedAtStart = enforcing(stateBefore);
    const fetchStep = <T>(id: "feeds" | "tags" | "counts", fetchOne: () => Promise<T>): Promise<T> => {
      report?.start(id);
      return fetchOne().then(
        (value) => {
          report?.land(id);
          return value;
        },
        (error: unknown) => {
          report?.fail(id);
          throw error;
        },
      );
    };

    const [feeds, tags, counts] = await Promise.allSettled([
      fetchStep("feeds", () => backend.subscriptions()),
      fetchStep("tags", () => backend.tags()),
      fetchStep("counts", () => backend.unreadCounts()),
      // Reports itself: a missing extension is not an error, a failed read is a
      // step that did not land.
      this.loadApiState(report),
    ]);

    const failed = [feeds, tags, counts].find(
      (result): result is PromiseRejectedResult => result.status === "rejected",
    );
    if (failed !== undefined) {
      this.error = message(failed.reason);
      return false;
    }
    if (feeds.status !== "fulfilled" || tags.status !== "fulfilled" || counts.status !== "fulfilled") {
      return false;
    }
    this.subscriptions = feeds.value;
    this.tags = tags.value;
    this.setCounts(counts.value);
    // An enforced answer is partial by design — it has no rows for the hidden
    // categories — and it must not overwrite the copy a reveal draws from.
    const complete = !enforcedAtStart && !enforcing(this.hiddenCategories);
    // The answer, exactly as it came: this is what a later reveal may draw from
    // while the next read is out.
    this.rememberSidebar(sidebarKey, feeds.value, counts.value, complete, [
      stateBefore,
      this.hiddenCategories,
    ]);
    this.persistSidebar(counts.value, complete);
    // The enforced answer has no rows for the hidden categories, and the copy a
    // reveal draws from needs them: one request fills it, so the next reveal is
    // a filter rather than a catch-up.
    if (!complete) void this.warmFullSidebar(sidebarReadGen);
    // The feeds are known now, which is the one thing a copy pass needs to decide
    // which of them are worth keeping. It runs here as well as after a sync because a
    // launch with no sync would otherwise never keep anything: the first sync of the
    // day is not the first moment the reader may lose the network.
    void this.warmOfflineCopy();
    // The queue's size can have changed while this was out (a flush, a press), and
    // the readout beside sync draws the queue.
    void this.readWriteStatus();
    return true;
  }

  /**
   * Fills the reveal copy from the adapter's full sidebar.
   *
   * GReader answers `subscription/list` without the feeds a hidden category is
   * enforcing, so the answer `loadSidebar` just kept is partial by design. The
   * rows still exist on the server — the adapter's `/v1/subscriptions` reports
   * them — and one read here is what makes the next reveal a filter instead of
   * a 250 ms catch-up. Nothing on screen changes: the live list and the counts
   * beside it stay the enforced answer; only the remembered copy, the one a
   * reveal draws from, is replaced.
   *
   * An adapter old enough to predate the route answers `404` and is not asked
   * again this session — GReader's list is then all there is, which is what the
   * app had before. Any other failure is the network: the copy in hand stands,
   * and the next read asks again.
   */
  private async warmFullSidebar(generation: number): Promise<void> {
    const session = this.session;
    if (this.sidebarRoute === "missing" || session === null) return;
    const key = this.diskKey("sidebar");
    if (key === null) return;
    try {
      const full = await apiSubscriptions(transport, session);
      // An answer with no rows is not a sidebar: a server that reports one is
      // either empty or confused, and replacing a usable copy with it would
      // throw away exactly the rows the next reveal needs. Leave the route
      // unknown and ask again on the next read.
      if (full.subscriptions.length === 0) return;
      this.sidebarRoute = "available";
      // A newer read owns the copy: this answer is older than it, and an older
      // full list is exactly how a feed deleted in between would come back.
      if (generation !== this.sidebarReadGen || this.diskKey("sidebar") !== key) return;
      this.rememberedSidebar = { key, subscriptions: full.subscriptions, counts: full.counts, at: Date.now() };
      this.persistCopy(key, full.subscriptions, full.counts);
    } catch (error) {
      if (isRouteMissing(error)) this.sidebarRoute = "missing";
    }
  }

  /**
   * Reads every extension block: hidden categories, favorites, sidebar indent.
   *
   * One request, because the extension builds all three from the same user
   * configuration and three calls could each see a different snapshot.
   *
   * Deliberately does not touch `error`: a missing extension, a 409 or a 401
   * here must not take over the sidebar, and the GReader calls already report
   * a dead token. It does report the step to the sync readout, though: a fetch
   * that came back as an error is not a step that landed, whatever the reason.
   */
  async loadApiState(report?: SyncReport): Promise<void> {
    if (!this.session) return;
    const generation = this.hiddenWriteGen;
    report?.start("extension");
    try {
      const state = await getApiStateFromServer(transport, this.session);
      // The hidden block is only drawn from a read that no write overtook: a
      // snapshot taken beside a queued one is the state before it, and drawing
      // it is what makes the control change on its own a moment after a press.
      if (this.hiddenWritesSettled(generation)) this.hiddenCategories = state.hiddenCategories;
      this.favorites = state.favorites;
      this.sidebarIndent = this.withLocalIndent(state.sidebarIndent);
      this.hiddenError = null;
      // The route answered, so the server has the adapter after all — a server
      // that gained it while the app was open is picked up here.
      this.stateRouteMissing = false;
      // And one read is the capability measurement too: `apiVersion` says which
      // extended routes exist, the two block flags say which of their extensions
      // are on, and folding it here costs no second request
      // (`capabilitiesFromState`). `probeCapabilities` asks the same question on
      // its own for a caller that has no state read to fold.
      this.noteCapabilityAnswer({ report: capabilitiesFromState(state), outcome: "answer" });
      this.retryUnsentIndent(state.sidebarIndent.px);
      // The next launch paints this instead of guessing, and a lock set a second
      // before quitting is part of what it paints.
      this.saveApiSnapshot();
      report?.land("extension");
    } catch (error) {
      // A server without the route is the one failure that *is* news about the
      // state: there is nothing on it to draw, so what was drawn goes too.
      const gone = this.markStateRoute(error);
      // What the failure says about the backend, which is not the same question:
      // a `404` is a definite "this server cannot store the extras", and anything
      // else — a 5xx, a proxy page, a timeout — says nothing, so it is `unknown`
      // and `remember` leaves every feature where it was.
      this.noteCapabilityAnswer({
        report: wholeReport(gone ? "unsupported" : "unknown"),
        outcome: gone ? "missing" : "unreachable",
      });
      // A failed read is not news about the state: when a write is still out,
      // what is drawn stays drawn, and only a read with nothing in flight may
      // report the extension gone.
      if (this.hiddenWritesSettled(generation) && gone) {
        // Only a 404 says the route is not there. A 5xx, a proxy page or a
        // timeout says nothing at all: blanking the state for one of those
        // silently unlocks the curtain and puts hidden categories back on
        // screen, and the device's own empty set then answers for a server that
        // does remember. Keep what the server last said and report the error.
        this.hiddenCategories = unavailableState();
        this.favorites = unavailableFavorites();
        this.sidebarIndent = { available: false, px: SIDEBAR_INDENT_FALLBACK_PX, max: SIDEBAR_INDENT_MAX_PX };
      }
      this.hiddenError = message(error);
      report?.fail("extension");
    }
  }

  /**
   * Records what a failed state read says about the server itself.
   *
   * `route_not_found` — or a plain 404 — is the adapter answering that it has no
   * such route, which is also what a server that is not FreshRSS answers before
   * a request leaves at all. That is a server without the extension, and its
   * cached snapshot is deleted: drawn from a cache, it would keep claiming an
   * extension that is not there for as long as this device keeps the key.
   *
   * True when that is what the answer was, so the caller can stop drawing the
   * state as well as stop expecting it.
   */
  private markStateRoute(error: unknown): boolean {
    const missing = error instanceof ApiError && (error.code === "route_not_found" || error.status === 404);
    if (!missing) return false;
    this.stateRouteMissing = true;
    this.clearStoredApiSnapshot();
    return true;
  }

  /**
   * Whether a read may draw the hidden block: no write queued or in flight, and
   * none asked for since the read started.
   */
  private hiddenWritesSettled(generation: number): boolean {
    return this.hiddenPending === 0 && !this.hiddenBusy && generation === this.hiddenWriteGen;
  }

  /**
   * Reads hidden-categories state alone, for callers that only want that.
   *
   * Kept separate from `loadApiState` because a hidden-categories refresh must
   * not silently overwrite favorites the user just changed.
   */
  async loadHiddenState(): Promise<void> {
    if (!this.session) return;
    const generation = this.hiddenWriteGen;
    try {
      const state = await getHiddenState(transport, this.session);
      if (this.hiddenWritesSettled(generation)) this.hiddenCategories = state;
      this.hiddenError = null;
      this.stateRouteMissing = false;
      this.saveApiSnapshot();
    } catch (error) {
      // Same rule as the fuller read: a lock that is drawn is not lifted by a
      // read that failed, unless the failure is the route itself being gone.
      const gone = this.markStateRoute(error);
      if (this.hiddenWritesSettled(generation) && (gone || !this.hiddenCategories.locked)) {
        this.hiddenCategories = unavailableState();
      }
      this.hiddenError = message(error);
    }
  }

  /**
   * Subscribes to a feed URL, then re-reads the subscription list.
   *
   * No title is sent: FreshRSS takes the feed's own, and inventing one here
   * would leave the sidebar showing a name the server never agreed to. The
   * server's own error text is kept for the form to show — `HttpError` already
   * carries it.
   */
  async addFeed(url: string): Promise<boolean> {
    const result = await this.addFeeds(url);
    return result.added.length > 0;
  }

  /**
   * Subscribes to every URL in a pasted block, one per line.
   *
   * Sequential rather than parallel on purpose: FreshRSS handles a burst of
   * subscribes badly, and the sidebar is reloaded once at the end instead of
   * once per feed. A failure does not stop the run — the point of pasting a list
   * is to get as many of them in as possible, and the ones that failed are
   * reported with the server's own words so they can be fixed and retried
   * without re-entering the rest.
   */
  async addFeeds(input: string): Promise<AddFeedsResult> {
    if (!this.canRead || this.feedBusy) return { added: [], failed: [] };

    const urls = parseFeedUrls(input);
    if (urls.length === 0) {
      this.addFeedError = "Enter a feed URL first.";
      return { added: [], failed: [] };
    }

    return this.subscribeEach(urls.map((url) => ({ url })));
  }

  /**
   * Subscribes to the feeds in an OPML file, keeping their folders.
   *
   * Same rules as pasting a list — sequential, one sidebar reload, failures
   * reported and the rest carried on with — because it is the same burst of
   * requests; only the source differs. The folder travels as the GReader label
   * on the subscribe itself, so a feed is never briefly uncategorised.
   */
  async importOpml(feeds: readonly OpmlFeed[]): Promise<AddFeedsResult> {
    if (!this.canRead || this.feedBusy) return { added: [], failed: [] };
    if (feeds.length === 0) {
      this.addFeedError = "That file has no feeds in it.";
      return { added: [], failed: [] };
    }
    return this.subscribeEach(feeds);
  }

  /**
   * Subscribes a list the reader chose, rather than one they typed.
   *
   * Discover's rows arrive as entries — url, optional folder — which is exactly what an OPML
   * import carries, so they take the same loop: sequential, one sidebar reload, failures
   * reported with the server's words. The difference is only where the list came from, and
   * that is the caller's business.
   */
  async subscribeChosen(entries: readonly FeedEntry[]): Promise<AddFeedsResult> {
    if (!this.canRead || this.feedBusy || entries.length === 0) return { added: [], failed: [] };
    return this.subscribeEach(entries);
  }

  /**
   * The loop both entry points share.
   *
   * The subscribing itself is `lib/subscribe-feeds` — the same function the
   * phone's share sheet runs, so a feed added from Safari and a feed pasted into
   * this form go through one implementation. What stays here is this screen's
   * own follow-up: the progress count, the sidebar reload, and the open stream,
   * which was drawn before the new articles existed.
   */
  private async subscribeEach(entries: readonly FeedEntry[]): Promise<AddFeedsResult> {
    this.feedBusy = true;
    this.addFeedError = null;
    this.feedProgress = { done: 0, total: entries.length };
    try {
      const result = await subscribeFeeds(this.source(), entries, (done, total) => {
        this.feedProgress = { done, total };
      });
      if (result.added.length > 0) {
        await this.loadSidebar();
        await this.reloadStream({ force: true });
      }
      this.addFeedError = addFeedsMessage(result);
      return result;
    } finally {
      this.feedBusy = false;
      this.feedProgress = null;
    }
  }

  /** Drops a stale add-feed error, e.g. when the form is reopened or closed. */
  clearAddFeedError(): void {
    this.addFeedError = null;
  }

  /**
   * Removes a feed from the sidebar, without unsubscribing it.
   *
   * Removal is **hiding now, unsubscribing later**: the record takes the row out
   * of every surface, and nothing is sent, so the subscription — and with it the
   * feed's posts and read state — survives the thirty days. Restore simply drops
   * the record. See `lib/removal` for why the alternative was refused.
   *
   * If the removed feed was the open stream, the reading list takes its place:
   * leaving the app pointed at a row the sidebar no longer draws would only
   * produce an error banner on the next reload.
   */
  async removeFeed(streamId: string): Promise<boolean> {
    if (!this.canRead) return false;
    const feed = this.subscriptions.find((candidate) => candidate.id === streamId);
    if (feed === undefined) return false;
    const folder = feed.categories?.find((entry) => entry.id.startsWith(LABEL_PREFIX))?.label;
    const record: RemovedEntry = {
      kind: "feed",
      id: streamId,
      title: feed.title,
      removedAt: Date.now(),
    };
    if (feed.url) record.url = feed.url;
    if (feed.iconUrl) record.iconUrl = feed.iconUrl;
    if (folder !== undefined) record.folder = folder;
    removal.add(record);
    this.flashNotice(`${feed.title} moved to Recently removed.`);
    if (this.activeStream === streamId) await this.openStream(READING_LIST, "Reading list");
    return true;
  }

  /**
   * Removes a category: the row leaves the sidebar, and the choice made in the
   * menu decides what happens to its feeds when the window runs out.
   *
   * Nothing is written on the server now. The category's feeds are still
   * subscribed and still carrying the label; they are hidden because the label
   * is, and at the end of the window the sweep either unfiles them (they reappear
   * under Uncategorized) or unsubscribes them. Restore in the meantime drops the
   * record, and the feeds come back exactly where they were.
   */
  async removeCategory(label: string, fate: "unfile" | "remove"): Promise<boolean> {
    if (!this.canRead) return false;
    const group = this.allCategories.find((candidate) => candidate.label === label);
    if (group === undefined || group.feeds.length === 0) return false;
    const feeds = group.feeds.map((feed) => feed.id);
    removal.add({
      kind: "category",
      id: label,
      title: label,
      feeds: feeds.join(" "),
      fate,
      removedAt: Date.now(),
    });
    this.flashNotice(`${label} moved to Recently removed.`);
    const open = this.activeStream;
    if (open === group.id || feeds.includes(open)) {
      await this.openStream(READING_LIST, "Reading list");
    }
    return true;
  }

  /** How many feeds a category still holds, for the removal's own wording. */
  private categoryFeedCount(label: string): number {
    return this.allCategories.find((group) => group.label === label)?.feeds.length ?? 0;
  }

  /**
   * Puts a removed row back.
   *
   * The record is the only place the removal lived, so dropping it is the whole
   * restore: the feed is still subscribed, the category's feeds still carry the
   * label, and the sidebar draws them again on the next read. No request, no
   * history lost, no second copy to keep in step.
   */
  restoreRemoval(kind: RemovedKind, id: string): boolean {
    return removal.forget(kind, id) !== null;
  }

  /**
   * Deletes a removed row for good, now, rather than waiting out the window.
   *
   * The server's answer is the gate: the record is dropped only after every
   * write it stands for has landed, so a network failure leaves the row in
   * Recently removed to try again rather than claiming a deletion that did not
   * happen.
   */
  async deleteRemovalForGood(kind: RemovedKind, id: string): Promise<boolean> {
    const entry = findRemoval(removal.records, kind, id);
    if (entry === null) return false;
    if (!this.canRead) return false;
    const done = await this.deliverRemoval(entry);
    if (done) removal.forget(kind, id);
    return done;
  }

  /** True while a sweep is running, so a sync and a launch never race. */
  private sweeping = false;

  /**
   * Sends the writes for every record whose thirty days are up.
   *
   * Runs at launch and after a sync, never on a timer: an app that is closed is
   * not a daemon, and a removal that expires overnight is sent the next time it
   * opens. A failure keeps the record for the next try — never a silent drop.
   */
  async sweepRemovals(): Promise<void> {
    if (!this.canRead || this.sweeping) return;
    const due = removal.due();
    if (due.length === 0) return;
    this.sweeping = true;
    try {
      for (const entry of due) {
        if (await this.deliverRemoval(entry)) removal.forget(entry.kind, entry.id);
      }
    } finally {
      this.sweeping = false;
    }
  }

  /**
   * The server writes one record stands for.
   *
   * A feed record and a category record with `fate: "remove"` unsubscribe. A
   * category record with `fate: "unfile"` moves each of its feeds out of the
   * label instead. Either way the answer is whether the whole record landed; a
   * "no such feed" is done rather than failed, because the point of the record
   * has been served — something else already removed it.
   */
  private async deliverRemoval(entry: RemovedEntry): Promise<boolean> {
    const backend = this.source();
    if (entry.kind === "feed") {
      return this.deliverUnsubscribe(backend, entry.id);
    }
    const feeds = feedsOf(entry);
    if (feeds.length === 0) return true;
    if (entry.fate === "remove") {
      const writes = await Promise.all(feeds.map((id) => this.deliverUnsubscribe(backend, id)));
      return writes.every((done) => done);
    }
    const moves = await Promise.all(
      feeds.map(async (feedId) => {
        try {
          await backend.moveFeed({ streamId: feedId, to: null, from: entry.id });
          return true;
        } catch (error) {
          if (this.alreadyGone(error)) return true;
          this.error = message(error);
          return false;
        }
      }),
    );
    return moves.every((done) => done);
  }

  private async deliverUnsubscribe(backend: ReaderBackend, streamId: string): Promise<boolean> {
    try {
      await backend.unsubscribe(streamId);
      return true;
    } catch (error) {
      if (this.alreadyGone(error)) return true;
      this.error = message(error);
      return false;
    }
  }

  /** Whether a failed write means "already gone", which is the same as done. */
  private alreadyGone(error: unknown): boolean {
    if (error instanceof HttpError && error.status === 400) return true;
    return /not subscribed|no such feed|is not subscribed/i.test(message(error));
  }

  /**
   * The places a feed can move to, in the order the list draws them.
   *
   * Uncategorized first because it is where a feed with no label lives, then
   * the categories the sidebar is showing. The list follows the sidebar's own
   * order, so the menu and the tree never disagree about where a category is.
   */
  moveTargets(streamId: string): { label: string; current: boolean }[] {
    const feed = this.subscriptions.find((candidate) => candidate.id === streamId);
    const current =
      feed?.categories?.find((entry) => entry.id.startsWith(LABEL_PREFIX))?.label ??
      "Uncategorized";
    const labels = this.allCategories
      .map((group) => group.label)
      .filter((label) => label !== "Uncategorized");
    return ["Uncategorized", ...labels].map((label) => ({ label, current: label === current }));
  }

  /**
   * Moves a feed from its menu, which is the same write a drag makes.
   *
   * A drag knows the slot it was dropped in; the menu has no slot, so the feed
   * is filed at the end of the category's order. `null` is Uncategorized — the
   * absence of a label, not a label called that.
   */
  async moveFeedTo(streamId: string, label: string | null): Promise<boolean> {
    return this.arrangeFeed(streamId, label ?? "Uncategorized", null);
  }

  /**
   * Files a feed into a category, in the slot it was dropped on.
   *
   * Two different facts, stored in two different places on purpose:
   *
   * - **Position** inside a category is not FreshRSS's to hold: it keeps no
   *   order for feeds in a folder, so the arrangement is drawn from the local
   *   lists and mirrored to the account's `/v1/positions` document after the
   *   drag. The move is drawn at once and sent afterwards, never waited on.
   * - **Membership** is the library's: the account's `ac=edit`, or the device
   *   library's own folder row. A feed that showed under Design here and under
   *   Tech on the website would be a lie that survives until the next reload,
   *   so the move is sent as a real write and rolled back if it is refused.
   */
  async arrangeFeed(streamId: string, category: string, before: string | null): Promise<boolean> {
    const feed = this.subscriptions.find((candidate) => candidate.id === streamId);
    if (feed === undefined || this.feedBusy || !this.canRead) return false;
    const backend = this.source();

    const currentLabel =
      feed.categories?.find((entry) => entry.id.startsWith(LABEL_PREFIX))?.label ?? null;
    // Uncategorized is the absence of a label, not a label called that.
    const targetLabel = category === "Uncategorized" ? null : category;

    // A total order from the first drag onwards: seeded with what is on screen,
    // so "put this before that" keeps its meaning for feeds that were never
    // dragged and still sit in alphabet order.
    const seeded =
      this.feedOrder.length > 0
        ? this.feedOrder
        : this.allCategories.flatMap((group) => group.feeds.map((entry) => entry.id));

    const sameCategory = currentLabel === targetLabel;
    if (sameCategory && isNoopDrop(seeded, streamId, before)) return true;

    const previousOrder = this.feedOrder;
    const previousCategories = feed.categories;
    this.feedOrder = moveInOrder(seeded, streamId, before);
    this.savePrefs();
    // A drag inside the same category is finished here: drawn, stored, sent.
    if (sameCategory) {
      this.sendPositions();
      return true;
    }

    // Drawn at once, written immediately after: a drag should not wait for a
    // round trip to look like it worked.
    feed.categories =
      targetLabel === null
        ? []
        : [{ id: `${LABEL_PREFIX}${targetLabel}`, label: targetLabel }];

    this.feedBusy = true;
    try {
      await backend.moveFeed({ streamId, to: targetLabel, from: currentLabel });
      // The account took it, and that is the one fact the sidebar cannot show:
      // the drag already drew the new folder before this request was made.
      this.flashNotice(moveNotice(feed.title, targetLabel));
      // The feed is filed where the drag put it, so the arrangement that goes
      // with it can follow. The rollback path below sends nothing: the account
      // is never given an order the sidebar is not showing.
      this.sendPositions();
      return true;
    } catch (error) {
      feed.categories = previousCategories;
      this.feedOrder = previousOrder;
      this.savePrefs();
      this.error = message(error);
      return false;
    } finally {
      this.feedBusy = false;
    }
  }

  /**
   * Moves a category to a new position in the sidebar.
   *
   * Nothing is sent. FreshRSS has no order for folders, and the pin band is the
   * extension's, so a position is the same kind of fact as the feed
   * arrangement: this device, this account. There is no round trip to fail and
   * therefore nothing to roll back.
   *
   * The first drag seeds the list with what is currently drawn, so "put it
   * last" means last rather than "the only entry in an empty list, drawn
   * first". Seeding is safe even though the drawn order starts with the pinned
   * band: `arrangeByPins` applies the band before the order, so a seeded pinned
   * id keeps the place the band gives it whatever the list says.
   */
  arrangeCategory(categoryId: string, before: string | null): boolean {
    const seeded =
      this.categoryOrder.length > 0
        ? this.categoryOrder
        : this.categories.map((group) => group.id);
    if (isNoopDrop(seeded, categoryId, before)) return true;
    this.categoryOrder = moveInOrder(seeded, categoryId, before);
    this.savePrefs();
    // Drawn and stored first, sent now: the account's copy follows the drag,
    // never the other way round.
    this.sendPositions();
    return true;
  }

  /**
   * Which load is allowed to paint.
   *
   * A switch starts a load and aborts the one it replaces; a response whose
   * load is no longer current is dropped on arrival, so a slow answer can never
   * paint over a newer one. The same bookkeeping caps speculative fetches.
   */
  private loads = new StreamLoads(PREFETCH_MAX_INFLIGHT);
  /**
   * Guesses already on their way, by stream.
   *
   * The promise is kept, not just the fact of the fetch: clicking a feed the
   * pointer was resting on rides this request instead of paying for a second
   * one, which is the whole point of hovering it in the first place.
   */
  private prefetches = new Map<
    string,
    { controller: AbortController; page: Promise<StreamContents>; at: number }
  >();
  /** Where each stream was left scrolled to, for the length of the session. */
  private streamScroll = new StreamScroll(STREAM_SCROLL_MAX);
  /** Marks and p50/p95 for the phases of a switch. */
  private perf = new StreamPerf();

  /** Measured, not guessed: the last stream load, and where it came from. */
  lastStreamMs = $state(0);
  lastStreamSource = $state<"cache" | "network" | "merged">("network");

  private rememberStream(stream: string, items: StreamItem[], continuation: string | undefined): void {
    // A merged page is several accounts' rows under one stream id; remembering it
    // would hand the next launch one account's cache entry holding everybody's posts.
    if (this.mergesStream(stream) || isSourceStream(stream)) return;
    this.streamCache.set(stream, items, continuation);
    const key = this.diskKey(`stream:${stream}`);
    const prefix = this.diskKey("stream:");
    if (key === null || prefix === null) return;
    void writeCached<DiskStream>(key, { items, continuation }).then(() => pruneStreams(prefix));
  }

  /**
   * Keeps a feed's page **on disk only**, for the offline copy.
   *
   * Not `rememberStream`, on purpose. That method also installs the page as this
   * session's answer, stamped now — so a warm pass handing it eight posts would
   * make eight the page the reader sees, look fresh for a minute so nothing
   * revalidates it, and evict the fifty the reader already had. The copy is a
   * disk seed: `reloadStream` paints it and then always asks the server, which is
   * exactly the behaviour a kept page should have.
   *
   * Two rules, both about not losing a better answer to a worse one: a stream the
   * reader already holds in memory is never written over, and a page on disk is
   * only replaced by one that is at least as long.
   */
  private async keepStreamOnDisk(
    stream: string,
    items: StreamItem[],
    continuation: string | undefined,
  ): Promise<void> {
    if (this.streamCache.peek(stream) !== undefined) return;
    const key = this.diskKey(`stream:${stream}`);
    const prefix = this.diskKey("stream:");
    if (key === null || prefix === null) return;
    const held = await readCached<DiskStream>(key);
    if (held !== undefined && held.value.items.length >= items.length) return;
    await writeCached<DiskStream>(key, { items, continuation });
    pruneStreams(prefix);
  }

  /** Keeps the cache in step after a local edit (read, star, page load). */
  private cacheActiveStream(): void {
    if (this.activeStream !== "" && !isSourceStream(this.activeStream)) {
      this.rememberStream(this.activeStream, this.items, this.continuation);
    }
  }

  /**
   * Warm a stream before it is opened. Best effort: never throws, never more than
   * a couple of requests in flight.
   *
   * The fetched page is remembered as well as held: a hover that the reader then
   * clicks should leave the stream in the cache, not just in a promise.
   */
  prefetchStream(streamId: string): void {
    const session = this.session;
    if (session === null || streamId === "" || streamId === this.activeStream) return;
    if (isSourceStream(streamId)) return;
    if (this.streamCache.fresh(streamId) !== undefined) return;
    if (this.prefetches.has(streamId)) return;
    const controller = this.loads.startPrefetch(streamId);
    if (controller === null) return;
    const page = this.source()
      .stream(streamId, {
        count: PAGE_SIZE,
        signal: controller.signal,
        timing: (timing) => this.recordTiming(timing, "prefetch"),
      })
      .then((contents) => {
      this.rememberStream(streamId, contents.items, contents.continuation);
      return contents;
    });
    this.prefetches.set(streamId, { controller, page, at: performance.now() });
    // An abandoned guess must give its slot back, or a dead connection would
    // quietly stop every future prefetch.
    const giveUp = setTimeout(() => controller.abort(), PREFETCH_TIMEOUT_MS);
    void page
      .catch(() => {
        /* prefetch is speculative: a failure is not worth showing anyone */
      })
      .finally(() => {
        clearTimeout(giveUp);
        if (this.prefetches.get(streamId)?.controller === controller) {
          this.prefetches.delete(streamId);
        }
        this.loads.finishPrefetch(streamId, controller);
      });
  }

  /**
   * Warm the feed a finger is most likely to open next.
   *
   * A mouse prefetches on hover; a finger has no hover, so on a phone the next
   * feed in the tree is fetched while the reader is still on this one and the tap
   * that follows is a cache hit — the switch then costs a paint, not a round trip.
   * Coarse pointers only, one stream, and never a merged column (its page is one
   * account's answer and must be asked for). Bounded by the same in-flight cap as
   * a hover, so a phone is not made to fetch a library.
   */
  private warmNextFeed(): void {
    if (typeof matchMedia !== "function") return;
    if (!matchMedia("(pointer: coarse)").matches) return;
    if (this.activeStream === "" || this.mergesStream(this.activeStream)) return;
    const ordered = this.feedOrder.length > 0 ? this.feedOrder : this.subscriptions.map((feed) => feed.id);
    const feeds = ordered.filter((id) => id.startsWith("feed/"));
    const at = feeds.indexOf(this.activeStream);
    if (at < 0) return;
    const next = cycleIndex(feeds.length, at, 1);
    if (next === null) return;
    const id = feeds[next];
    if (id !== this.activeStream) this.prefetchStream(id);
  }

  /**
   * How long the visible update took.
   *
   * Started at the assignment and ended on the frame that draws it, which is the
   * closest a script can get to "when the reader saw it": the compositor is the
   * browser's business, the frame it was handed is this one's.
   */
  private measurePaint(source: StreamSource): void {
    const end = this.perf.span("paint", source);
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => end());
    else end();
  }

  /** Where a request's time went, reported by the request layer itself. */
  private recordTiming(timing: RequestTiming, source: StreamSource): void {
    this.perf.record("fetch", source, timing.fetch);
    this.perf.record("parse", source, timing.parse);
  }

  /** The switch just made, and the p50/p95 it belongs to. */
  private reportSwitch(): void {
    console.debug(
      `[stream] ${this.activeStream} ${this.lastStreamSource} ${this.lastStreamMs}ms · ${this.perf.line()}`,
    );
  }

  /**
   * A sync, counted step by step.
   *
   * Every fetch this triggers reports back when it starts and when it settles,
   * so the header can name the work in flight and show a real fraction instead
   * of an indefinite spinner. `SYNC_TOTAL` is the number of fetches, which is
   * fixed; the work inside each is not, so there is nothing finer to report
   * honestly. The counting itself lives in `createSyncTracker`, which cannot be
   * pushed past five or moved twice for one step — watch-changes and a manual
   * sync can overlap, and both fetch the same five things.
   */
  sync = $state<SyncState>({ ...SYNC_IDLE });

  private syncTracker = createSyncTracker();

  /** The readout as it stands. Every report from a fetch lands here. */
  private syncReport: SyncReport = {
    start: (id) => (this.sync = this.syncTracker.start(id)),
    land: (id) => (this.sync = this.syncTracker.land(id)),
    fail: (id) => (this.sync = this.syncTracker.fail(id)),
  };

  /**
   * When this window last pulled everything from the server, in ms.
   *
   * A launch load counts: it fetches the sidebar and the open stream, which is
   * the same work a sync does. Automatic sync reads this so it does not
   * re-fetch everything twice in the first second of a launch, while still
   * retrying when the launch fetch failed.
   */
  lastSyncAt = $state(0);

  /**
   * Whether this window keeps the last few posts of every feed on the device.
   *
   * Set from the reader's preference (`chrome.offlineCopy`) and read only by
   * `warmOfflineCopy`. It lives here rather than being read from `chrome` inside
   * the store, so the store keeps having no opinion about a settings switch.
   */
  keepOfflineCopy = $state(false);

  /** The pass in flight, if any: one at a time, however many callers ask. */
  private warming: Promise<number> | null = null;

  /**
   * Fetches new articles, then re-reads what the library now holds.
   *
   * Only a backend that fetches has anything to do here; a server-side crawler
   * answers with its own schedule, and asking would just re-read the same rows.
   */
  private async fetchNewInto(wake: "launch" | "resume" | "background" | "manual"): Promise<void> {
    const backend = this.backend;
    if (backend?.fetchNew === undefined) return;
    try {
      await backend.fetchNew({ wake });
    } catch (error) {
      this.error = message(error);
      return;
    }
    await this.loadSidebar();
    // Forced: the crawl has just written posts the stream cache has never seen,
    // and a reload answered from that cache is the launch that fetched nothing
    // visible — five steps on the bar and the same list underneath. The same
    // fault `refresh()` was fixed for, on the launch that runs without a press.
    await this.reloadStream({ force: true });
  }

  /**
   * Syncs every account in the window, then the one being read.
   *
   * The other accounts go first and the focused one goes last through `refresh()`,
   * which already owns the progress bar, the readout and the offline-copy pass —
   * so a fan-out that fetched three accounts and then re-read the focused one has
   * one bar on screen, not four. `except` is what keeps the focused account from
   * being fetched twice.
   *
   * Nothing here throws: an account that could not be reached lands in
   * `accountErrors` and the rest still run. A sync button that failed entirely
   * because the second account's server was down would be reporting the wrong
   * thing about the first.
   */
  async refreshAll(wake: "launch" | "resume" | "background" | "manual" = "manual"): Promise<void> {
    if (!this.canRead) return;
    // One fan-out at a time. A resume while the timer's pass is still running is
    // the same pass, and two of them would double every flush in the set.
    if (this.refreshingAll !== null) return this.refreshingAll;

    const run = (async (): Promise<void> => {
      const focused = this.profile === null ? undefined : profileSlug(this.profile);
      const outcome = await this.aggregate.refreshAll(wake, { except: focused });
      this.accountErrors = outcome.failed;
      // The focused account last, through the path the header already draws.
      await this.refresh();
      // The open bands are drawn from copies taken before this pass; the moment the
      // pass is over is the moment to replace them.
      for (const slug of this.openAccountGroups) {
        void this.loadAccountSidebar(slug, { force: true });
      }
    })();

    this.refreshingAll = run;
    try {
      await run;
    } finally {
      this.refreshingAll = null;
    }
  }

  async refresh(): Promise<void> {
    if (!this.canRead) return;
    this.sync = this.syncTracker.begin();
    try {
      // Fetch first: on a local library the stream below would otherwise answer
      // from rows written before this press.
      const fetcher = this.source().fetchNew;
      if (fetcher !== undefined) await fetcher.call(this.source(), { wake: "manual" });
      // Marks made while the server was unreachable go before the reads below, so
      // the answer they fetch is the one that has heard about them.
      await this.flushWrites(true);
      // Forced: the stream cache is good for a minute, and a sync answered from
      // it would look like nothing happened while the bar still ran to the end.
      // Pressing sync is a request for the server's answer, not this window's.
      await Promise.all([
        this.loadSidebar(this.syncReport),
        this.reloadStream({ force: true, report: this.syncReport }),
      ]);
      // A sync is the app's other "it opened" moment: a window that ran out since
      // the last one sends here.
      if (this.error === null) void this.sweepRemovals();
      // After the list the reader is looking at, never before it: keeping a copy of
      // every feed is background work, and a sync that waited for it would feel
      // slower in exchange for something nobody asked to watch.
      if (this.error === null) void this.warmOfflineCopy();
    } finally {
      // Not `done: total`: a sync that lost a fetch ends short, because that is
      // what happened. One of two overlapping syncs ending does not end the
      // readout either.
      this.sync = this.syncTracker.finish();
      if (this.error === null) this.lastSyncAt = Date.now();
      // The header pulses its own bar when `active` falls; nothing is thrown
      // across the window for a fetch finishing.
    }
  }

  /**
   * Streams left behind, most recent last.
   *
   * One column has no sidebar in view, so "where I just came from" has to be
   * remembered rather than read off the screen: this is what the back control
   * and a right-to-left swipe walk through. Bounded, because it is a way back,
   * not a log.
   */
  streamHistory = $state<{ id: string; title: string }[]>([]);

  /** True while walking back, so the step is not recorded as a new visit. */
  private suppressHistory = false;

  get canGoBackToStream(): boolean {
    return this.streamHistory.length > 0;
  }

  get previousStreamTitle(): string | null {
    return this.streamHistory[this.streamHistory.length - 1]?.title ?? null;
  }

  /** Go back to the feed before this one. False when there is nowhere to go. */
  async previousStream(): Promise<boolean> {
    const previous = this.streamHistory[this.streamHistory.length - 1];
    if (previous === undefined) return false;
    this.streamHistory = this.streamHistory.slice(0, -1);
    this.suppressHistory = true;
    try {
      await this.openStream(previous.id, previous.title);
    } finally {
      this.suppressHistory = false;
    }
    return true;
  }

  /**
   * The newest `count` posts of a stream, for a caller that is not the list.
   *
   * Deliberately not `reloadStream`: it does not touch `items`, `activeStream`,
   * the saved place, the stream cache or the error banner, and it throws to its
   * caller instead of painting a banner. Buzz is a lens over the feeds, not a
   * place the reader has navigated to.
   */
  async recentItems(
    streamId: string,
    count: number,
    options: { signal?: AbortSignal } = {},
  ): Promise<StreamItem[]> {
    if (!this.canRead) return [];
    const page = await this.source().stream(streamId, { count, signal: options.signal });
    return page.items;
  }

  async openStream(streamId: string, title: string): Promise<void> {
    if (!this.suppressHistory && this.activeStream !== null && this.activeStream !== streamId) {
      this.streamHistory = [...this.streamHistory, { id: this.activeStream, title: this.activeTitle }].slice(-20);
    }
    if (this.activeStream === streamId && this.items.length > 0) {
      this.activeTitle = title;
      return;
    }
    // Where the stream being left was scrolled to, read before the list under
    // it is replaced.
    if (this.activeStream !== streamId) {
      this.streamScroll.remember(this.activeStream, this.liveScroll.list);
    }
    this.activeStream = streamId;
    this.activeTitle = title;
    this.selectedId = null;
    // Back to a stream this session has shown: where it was left. A stream it
    // has not shown starts at the top, which is also what a launch does before
    // the stored place arrives.
    const left = this.streamScroll.recall(streamId);
    this.liveScroll.list = left ?? 0;
    // Zero, not null: the port keeps its offset when its rows are swapped in one
    // frame, so a stream that has no position of its own must be put back at the
    // top explicitly.
    this.listScrollRestore = left ?? 0;
    this.savePlace();
    await this.reloadStream();
  }

  /**
   * True when a stream is drawn from every merged account.
   *
   * Only the two streams every account has by definition: the reading list and
   * starred. A feed or a category is one server's row whose id means nothing
   * elsewhere — `feed/12` is a different feed on every server — so merging those
   * would invent rows rather than combine them.
   */
  multiAccount = $state(true);
  private accountViewVersion = 0;

  /** Display-only: accounts, marks and subscriptions are never changed. */
  async setMultiAccount(on: boolean): Promise<void> {
    if (this.multiAccount === on) return;
    this.multiAccount = on;
    this.accountViewVersion += 1;
    if (this.activeStream !== READING_LIST && this.activeStream !== STATE_STARRED) return;
    this.items = [];
    this.selectedId = null;
    this.continuation = undefined;
    this.mergedSections = [];
    this.mergedCursors = {};
    this.liveScroll.list = 0;
    this.listScrollRestore = 0;
    await this.reloadStream({ force: true });
  }

  mergesStream(stream: string): boolean {
    if (!this.multiAccount || this.mergedAccounts.length < 2) return false;
    return stream === READING_LIST || stream === STATE_STARRED;
  }

  /**
   * One page drawn from every account that is part of the merge.
   *
   * Deliberately outside `reloadStream`'s cache path: the memory and disk caches are
   * keyed by one account's stream id, so a page holding three accounts' rows would
   * be painted later as one account's answer — the wrong rows under the right title,
   * with no way to tell. A merged page is therefore always asked for, and never
   * remembered. Paging uses each account's own cursor, never one continuation.
   */
  private async loadMergedStream(stream: string, load: StreamLoad): Promise<void> {
    this.loadingList = this.items.length === 0;
    this.error = null;
    const started = performance.now();
    try {
      const page = await this.aggregate.stream(stream, { count: PAGE_SIZE });
      if (!this.loads.current(load) || this.activeStream !== stream) return;
      this.lastStreamSource = "merged";
      this.lastStreamMs = Math.round(performance.now() - started);
      this.mergedSections = page.sections.map((section) => ({
        key: section.slug,
        label: section.label,
        items: section.items,
      }));
      this.mergedCursors = page.cursors;
      if (!sameStreamPage({ items: this.items, continuation: this.continuation }, page)) {
        this.items = page.items;
        this.continuation = undefined;
        this.measurePaint("network");
      }
      // An account that did not answer is named in the header, beside sync — the
      // rows that did arrive are still worth drawing, and they are what is on screen.
      this.accountErrors = page.failures;
      this.reportSwitch();
    } catch (error) {
      if (!this.loads.current(load) || this.activeStream !== stream) return;
      this.error = message(error);
      this.items = [];
      this.continuation = undefined;
    } finally {
      const current = this.loads.current(load);
      this.loads.settle(load);
      if (current && this.activeStream === stream) this.loadingList = false;
    }
  }

  /**
   * One page from every feed in a source, newest first.
   *
   * A source is not a FreshRSS stream: GReader can ask for one feed or one
   * label, never for "every feed on this site". The page is therefore composed
   * here from each visible feed's own newest posts, merged and ordered by the
   * post's timestamp. A source with a few hundred feeds is queried a few at a
   * time so opening it does not fire every request at once, and a feed that
   * fails is skipped rather than hiding the rest. There is no single cursor to
   * page with, so the combined page is one page; the reader can still open any
   * of its feeds for that feed's own history.
   */
  private async loadSourceStream(stream: string, load: StreamLoad): Promise<void> {
    this.mergedSections = [];
    this.mergedCursors = {};
    this.loadingList = this.items.length === 0;
    this.error = null;
    const started = performance.now();
    const visible = this.categories.flatMap((category) => category.feeds);
    const feeds = feedsOfSource(visible, stream);
    if (feeds.length === 0) {
      this.items = [];
      this.continuation = undefined;
      this.loadingList = false;
      this.loads.settle(load);
      return;
    }
    const signal = load.controller.signal;
    const perFeed = 15;
    const workers = Math.min(8, feeds.length);
    const pages: StreamItem[][] = [];
    const failures: unknown[] = [];
    let next = 0;
    const work = async (): Promise<void> => {
      while (next < feeds.length) {
        if (signal.aborted) return;
        const feed = feeds[next++];
        if (feed === undefined) return;
        try {
          const page = await this.source().stream(feed.id, { count: perFeed, signal });
          pages.push(page.items);
        } catch (error) {
          if (aborted(error)) return;
          failures.push(error);
        }
      }
    };
    try {
      await Promise.all(Array.from({ length: workers }, () => work()));
      if (!this.loads.current(load) || this.activeStream !== stream) return;
      if (pages.length === 0) {
        const last = failures[failures.length - 1];
        throw last instanceof Error ? last : new Error("No feed in this source answered.");
      }
      const seen = new Set<string>();
      const merged: StreamItem[] = [];
      for (const items of pages) {
        for (const item of items) {
          if (seen.has(item.id)) continue;
          seen.add(item.id);
          merged.push(item);
        }
      }
      merged.sort((a, b) => timestampOf(b) - timestampOf(a));
      this.lastStreamSource = "network";
      this.lastStreamMs = Math.round(performance.now() - started);
      this.items = merged.slice(0, PAGE_SIZE);
      this.continuation = undefined;
      this.measurePaint("network");
      this.reportSwitch();
    } catch (error) {
      if (!this.loads.current(load) || this.activeStream !== stream || aborted(error)) return;
      this.error = message(error);
      this.items = [];
      this.continuation = undefined;
    } finally {
      const current = this.loads.current(load);
      this.loads.settle(load);
      if (current && this.activeStream === stream) this.loadingList = false;
    }
  }

  async reloadStream(
    options: { force?: boolean; report?: SyncReport } = {},
  ): Promise<void> {
    if (!this.canRead) return;
    const stream = this.activeStream;
    // A merged column is composed, not cached: it takes its own path before any of
    // the cache and prefetch machinery below can answer for one account.
    if (this.mergesStream(stream)) {
      const load = this.loads.begin(stream);
      await this.loadMergedStream(stream, load);
      return;
    }
    // A source is composed from its feeds for the same reason: there is no one
    // server stream id behind it to ask for or cache under.
    if (isSourceStream(stream)) {
      if (this.items.length > 0) {
        this.items = [];
        this.continuation = undefined;
      }
      const load = this.loads.begin(stream);
      await this.loadSourceStream(stream, load);
      return;
    }
    this.mergedSections = [];
    this.mergedCursors = {};
    // The newest load for this stream wins. The one it replaces is aborted
    // here, and would be dropped on arrival even if the abort lost the race.
    const load = this.loads.begin(stream);

    let cached = this.streamCache.peek(stream);
    if (cached === undefined) {
      // Never show one stream's articles under another's title, even for the
      // few milliseconds a disk read takes.
      if (this.items.length > 0) {
        this.items = [];
        this.continuation = undefined;
      }
      this.loadingList = true;
      // Not in memory this session: the disk may still have it from last time.
      const key = this.diskKey(`stream:${stream}`);
      const disk = key === null ? undefined : await readCached<DiskStream>(key);
      if (!this.loads.current(load) || this.activeStream !== stream) {
        this.loads.settle(load);
        return;
      }
      if (disk !== undefined) {
        this.streamCache.set(stream, disk.value.items, disk.value.continuation);
        // Seeded from disk: paint now, but always revalidate.
        cached = { ...disk.value, at: 0 };
      }
    }
    // A disk seed is a prediction of a minute ago, not this session's answer, so
    // it is painted but never trusted: only an entry fetched now can end a
    // switch without asking the server.
    const fresh = cached !== undefined && cached.at !== 0 && this.streamCache.fresh(stream) !== undefined;
    if (cached !== undefined) {
      this.items = cached.items;
      this.continuation = cached.continuation;
      // A page from memory or disk predates any mark made since it was written, so
      // the marks still in the queue are painted onto it. Not awaited: the paint is
      // the point, and a disk read of a handful of rows lands a tick later.
      void this.overlayQueuedMarks(stream);
    } else if (this.items.length > 0) {
      // Switching to a stream we have never loaded: drop the previous stream's
      // articles now. Leaving them on screen under the new title reads as "the
      // click did nothing" until the response lands.
      this.items = [];
      this.continuation = undefined;
    }
    // The step is reported when its fetch settles, and only then: a sync counts
    // requests answered, not bytes read from a cache.
    let reported = false;
    const settle = (outcome: "land" | "fail"): void => {
      if (reported) return;
      reported = true;
      if (outcome === "land") options.report?.land("posts");
      else options.report?.fail("posts");
    };

    if (fresh && options.force !== true) {
      this.loadingList = false;
      this.error = null;
      this.lastStreamSource = "cache";
      this.lastStreamMs = 0;
      // A cache hit is a paint and nothing else: no request, no wait, no spinner.
      this.measurePaint("cache");
      settle("land");
      this.warmNextFeed();
      this.reportSwitch();
      this.loads.settle(load);
      return;
    }

    // A cached stream revalidates silently; only a cold one shows the spinner.
    this.loadingList = cached === undefined;
    this.error = null;
    const started = performance.now();
    // A hover or an unfolded category may have started this exact request
    // already: ride it instead of paying for the same round trip twice. A forced
    // load is a request for the server's own answer, so it asks itself; and a
    // guess that has gone old (or is hanging on a dead connection) must not hold
    // the click hostage.
    const guess = options.force === true ? undefined : this.prefetches.get(stream);
    const guessed =
      guess !== undefined && performance.now() - guess.at < PREFETCH_USE_MS ? guess : undefined;
    options.report?.start("posts");
    try {
      const page =
        guessed !== undefined
          ? await guessed.page
          : await this.source().stream(stream, {
              count: PAGE_SIZE,
              signal: load.controller.signal,
              timing: (timing) => this.recordTiming(timing, "network"),
            });
      // The fetch delivered: the step is done even if a later stream change
      // means this page is not the one drawn.
      settle("land");
      // Superseded while out: a newer load owns the answer, so this one must not
      // write over it.
      if (!this.loads.current(load)) return;
      // The page is this stream's newest, and worth keeping even when the reader
      // has moved on: coming back to it should be a cache hit, not a round trip.
      if (guessed === undefined) this.rememberStream(stream, page.items, page.continuation);
      if (this.activeStream !== stream) return;
      this.lastStreamSource = "network";
      this.lastStreamMs = Math.round(performance.now() - started);
      // This page is one account's: any headings left from a merged column belong
      // to rows that are no longer here, and so does any cursor it was holding.
      if (this.mergedSections.length > 0) this.mergedSections = [];
      if (Object.keys(this.mergedCursors).length > 0) this.mergedCursors = {};
      // Only a payload that says something different is worth a repaint: the
      // rows are keyed, but re-running all of them costs a frame and the scroll
      // anchor for a picture that would come out identical.
      if (!sameStreamPage({ items: this.items, continuation: this.continuation }, page)) {
        this.items = page.items;
        this.continuation = page.continuation;
        this.measurePaint("network");
      }
      this.warmNextFeed();
      this.reportSwitch();
    } catch (error) {
      // Whatever the reason — a dead server or a stream the user moved on from —
      // this step did not deliver, so it does not count as done.
      settle("fail");
      if (!this.loads.current(load) || aborted(error)) return;
      this.error = message(error);
      if (cached === undefined) this.items = [];
    } finally {
      const current = this.loads.current(load);
      this.loads.settle(load);
      // Only this stream's own load may take its spinner down: a stream left
      // behind finishing later would otherwise uncover the next one's skeleton.
      if (current && this.activeStream === stream) this.loadingList = false;
    }
  }

  /**
   * Whether the column has another page to fetch.
   *
   * A merged column has no single `continuation` — it has one cursor per account, so
   * asking `continuation` there answers "no" forever and the Load more button never
   * appears on a list drawn from two accounts.
   */
  get hasMore(): boolean {
    if (this.mergesStream(this.activeStream)) {
      return Object.keys(this.mergedCursors).length > 0;
    }
    return this.continuation !== undefined && this.continuation !== "";
  }

  async loadMore(): Promise<void> {
    if (!this.canRead || this.loadingMore) return;
    // A merged column pages by account, not by stream: each account is asked from
    // its own cursor and the new rows are filed under that account's heading.
    if (this.mergesStream(this.activeStream)) {
      await this.loadMergedMore();
      return;
    }
    if (!this.continuation) return;
    this.loadingMore = true;
    const requested = this.activeStream;
    const version = this.accountViewVersion;
    try {
      const page = await this.source().stream(requested, {
        count: PAGE_SIZE,
        continuation: this.continuation,
      });
      // Ignore the page if the user switched streams while it was in flight.
      if (this.activeStream === requested && this.accountViewVersion === version) {
        const seen = new Set(this.items.map((item) => item.id));
        this.items = [...this.items, ...page.items.filter((item) => !seen.has(item.id))];
        this.continuation = page.continuation;
        this.cacheActiveStream();
      }
    } catch (error) {
      this.error = message(error);
    } finally {
      this.loadingMore = false;
    }
  }

  /**
   * The next page of a merged column: one request per account that still has a
   * cursor, filed under that account's heading.
   *
   * Nothing that is already on screen is redrawn: rows are appended per section and
   * a duplicate id (the same post seen twice, which a server can do across a page
   * boundary) is dropped. An account that has run out simply does not come back, so
   * the column ends when every account has, rather than paging someone's page one.
   */
  private async loadMergedMore(): Promise<void> {
    const requested = this.activeStream;
    const version = this.accountViewVersion;
    if (Object.keys(this.mergedCursors).length === 0) return;
    this.loadingMore = true;
    try {
      const page = await this.aggregate.stream(requested, {
        count: PAGE_SIZE,
        cursors: this.mergedCursors,
      });
      if (this.activeStream !== requested || this.accountViewVersion !== version) return;
      const seen = new Set(this.mergedSections.flatMap((section) => section.items.map((item) => item.id)));
      const byslug = new Map(this.mergedSections.map((section) => [section.key, section]));
      for (const section of page.sections) {
        const existing = byslug.get(section.slug);
        const fresh = section.items.filter((item) => !seen.has(item.id));
        if (existing === undefined) {
          this.mergedSections = [...this.mergedSections, { key: section.slug, label: section.label, items: fresh }];
          byslug.set(section.slug, { key: section.slug, label: section.label, items: fresh });
          continue;
        }
        existing.items = [...existing.items, ...fresh];
      }
      this.mergedSections = [...this.mergedSections];
      this.items = this.mergedSections.flatMap((section) => section.items);
      this.mergedCursors = page.cursors;
      this.accountErrors = page.failures;
    } catch (error) {
      this.error = message(error);
    } finally {
      this.loadingMore = false;
    }
  }

  /**
   * The sidebar's order as a flat list: Reading list, Starred, then each
   * category's feeds in the order shown. Arrow keys and continuous reading both
   * walk this, so what the keyboard calls "the next feed" is exactly the next
   * row the user can see.
   */
  get streamList(): { id: string; title: string }[] {
    const streams = [
      { id: READING_LIST, title: "Reading list" },
      { id: STATE_STARRED, title: "Favourites" },
    ];
    for (const category of this.categories) {
      for (const feed of category.feeds) streams.push({ id: feed.id, title: feed.title });
    }
    return streams;
  }

  /**
   * What continuous reading may walk into: the sidebar's order, but without the
   * feeds inside a category the user has folded away.
   *
   * A folded category is a statement that those feeds are out of the way, so
   * scrolling into them would surface rows that are not on screen. Unfolding the
   * category puts them back in the walk, in the position they already occupy.
   */
  get traversalStreams(): { id: string; title: string }[] {
    const streams = [
      { id: READING_LIST, title: "Reading list" },
      { id: STATE_STARRED, title: "Favourites" },
    ];
    for (const category of this.categories) {
      if (this.isCategoryCollapsed(category.id)) continue;
      for (const feed of category.feeds) streams.push({ id: feed.id, title: feed.title });
    }
    return streams;
  }

  /** How far the open article has been scrolled, reported by the reader pane. */
  articleAtEnd = $state(false);
  articleAtStart = $state(true);

  setArticleScroll(atStart: boolean, atEnd: boolean): void {
    this.articleAtStart = atStart;
    this.articleAtEnd = atEnd;
  }

  /** Up/Down: the neighbouring feed, keeping the article open if one was. */
  async stepStream(delta: -1 | 1): Promise<void> {
    const streams = this.traversalStreams;
    const index = streams.findIndex((s) => s.id === this.activeStream);
    const target = streams[index + delta];
    if (!target || target.id === this.activeStream) return;
    const wasReading = this.selectedId !== null;
    await this.openStream(target.id, target.title);
    if (wasReading) {
      const visible = this.listItems;
      const first = delta === 1 ? visible[0] : visible[visible.length - 1];
      if (first) this.select(first);
    }
  }

  /** Right/Enter: open the first post of the stream, or the post already chosen. */
  async enter(): Promise<void> {
    if (this.selectedId !== null) return;
    const item = this.listItems[0];
    if (item) this.select(item);
  }

  /**
   * Left-swipe forward: re-enter the post just left, or the first post.
   *
   * `enter()` is the keyboard's "first post" and stays that; the phone's
   * forward swipe is the mirror of the back swipe that closed an article, so it
   * lands on the post that was open when it still belongs to the list on
   * screen. A post that has left the list (read filter, feed switch) falls back
   * to the first, never to nothing.
   */
  async reenter(): Promise<void> {
    if (this.selectedId !== null) return;
    const last = this.lastClosedId === null ? undefined : this.listItems.find((item) => item.id === this.lastClosedId);
    if (last) {
      this.select(last);
      return;
    }
    await this.enter();
  }

  /** Left: out of the article and back to the posts. */
  back(): boolean {
    if (this.selectedId === null) return false;
    this.closeReader();
    return true;
  }

  async firstStream(): Promise<void> {
    const first = this.streamList[0];
    if (first) await this.openStream(first.id, first.title);
  }

  async lastStream(): Promise<void> {
    const streams = this.streamList;
    const last = streams[streams.length - 1];
    if (last) await this.openStream(last.id, last.title);
  }

  /**
   * Continuous reading. Inside the stream this is the neighbouring post; at the
   * end it crosses into the next feed and lands on its first post.
   *
   * A failed load leaves the open article where it is with the error banner
   * showing, rather than moving to a blank pane.
   */
  async advanceArticle(direction: -1 | 1): Promise<void> {
    if (this.selectedId === null) return;
    const next = step(
      [{ id: this.activeStream, title: this.activeTitle, items: this.listItems }],
      { streamId: this.activeStream, itemId: this.selectedId },
      direction,
    );
    if (next.kind === "item") {
      const item = this.listItems.find((candidate) => candidate.id === next.itemId);
      if (item) this.select(item, direction === -1 ? "bottom" : "top");
      return;
    }
    if (next.kind === "end") await this.crossToNextStream(direction);
  }

  /**
   * Leave this feed for the next one that has something in the current view.
   *
   * Wrapping is the point: the last feed's last post leads into the first
   * feed, and the first feed's first post leads back to the last, so continuous
   * reading has no dead end. The walk is bounded by the number of streams, so
   * "nothing left anywhere" is a definite answer — the unread view when the
   * account is cleared — rather than an endless hunt.
   */
  private async crossToNextStream(direction: -1 | 1): Promise<void> {
    const streams = this.traversalStreams;
    const index = streams.findIndex((s) => s.id === this.activeStream);
    const wasReading = this.selectedId !== null;
    const originId = this.activeStream;
    const originTitle = this.activeTitle;
    const openId = this.selectedId;
    for (const at of attemptOrder(streams.length, index, direction)) {
      const candidate = streams[at];
      if (this.isKnownEmpty(candidate.id)) continue;
      await this.openStream(candidate.id, candidate.title);
      if (this.listItems.length === 0) continue;
      this.traversalEnded = false;
      if (wasReading) {
        const landing = landingItem(
          { id: candidate.id, title: candidate.title, items: this.listItems },
          direction,
        );
        const item = landing === null ? undefined : this.listItems.find((candidate2) => candidate2.id === landing);
        if (item) this.select(item, direction === -1 ? "bottom" : "top");
      }
      return;
    }
    // Nothing anywhere: put the reader back where it was. Hunting through the
    // walk leaves the *last tried* feed open, which would strand the reader in a
    // feed they never asked for just because the unread list ran out.
    if (this.activeStream !== originId) await this.openStream(originId, originTitle);
    const stillOpen = openId !== null ? this.listItems.find((entry) => entry.id === openId) : undefined;
    if (stillOpen) this.selectedId = openId;
    this.traversalEnded = true;
  }

  /**
   * A feed whose unread count is known to be zero cannot land anything in the
   * unread view, so it is stepped over without a request. An unknown count is
   * still tried: guessing there would skip feeds the sidebar has not counted.
   */
  private isKnownEmpty(id: string): boolean {
    if (reading.readFilter !== "unread") return false;
    return this.counts.get(id) === 0;
  }

  /** `bottom` when the post was entered by scrolling up into it, so the pane
   * opens at its end rather than its title. */
  landingEdge = $state<"top" | "bottom">("top");

  /**
   * How many times the post in hand has been *stepped* — ⇡/⇣ on the keys.
   *
   * A step is not the same act as picking a post: `select()` is also what a click
   * on a row does, and in Cards the two want different things. A step asks the
   * column to bring the next card into the middle (the way the wheel does); a
   * click is already where the reader pointed, so the column must not move under
   * the pointer. Counting the steps is the smallest thing that lets the list tell
   * them apart without guessing at the reason for a selection.
   */
  stepSeq = $state(0);

  /** Offsets to put back on the next paint: the open post's and the list's. */
  articleScrollRestore = $state<number | null>(null);
  listScrollRestore = $state<number | null>(null);

  /**
   * Where the reader is scrolled to now, written to the place on a pause.
   *
   * Read by the split as well: a pane's place in its own list is one of the
   * things the arrangement remembers, and it is the same number the ordinary
   * layout restores.
   */
  liveScroll = { article: 0, list: 0 };
  private scrollSave: ReturnType<typeof setTimeout> | null = null;

  /**
   * Remembers how far the post or the list is scrolled.
   *
   * A scroll fires per frame, and the place is a small object in local storage,
   * so the write waits for half a second of quiet: closing the window in the
   * middle of a scroll still saves, because the timer is not cleared by the
   * unload.
   */
  rememberScroll(part: "article" | "list", top: number): void {
    this.liveScroll[part] = Math.max(0, Math.round(top));
    if (this.scrollSave !== null) clearTimeout(this.scrollSave);
    this.scrollSave = setTimeout(() => {
      this.scrollSave = null;
      this.savePlace();
    }, 500);
  }

  /** A component that has put its offset back says so, so it is not put twice. */
  clearScrollRestore(part: "article" | "list"): void {
    if (part === "article") this.articleScrollRestore = null;
    else this.listScrollRestore = null;
  }

  /**
   * Reads one post's read/starred state from a reader beside this one.
   *
   * Four panes showing one feed hold the same post, and marking it read in one
   * of them has to mark it read in all of them — but each pane's list is its own
   * reactive array, so the write in the pane it happened in does not wake the
   * others. This is that wake-up: the same change applied through *this* pane's
   * rows, and the unread count moved with it. It never writes to the server —
   * the panes are looking at the same account, so the one that made the change
   * already did.
   */
  applyItemState(id: string, change: { read?: boolean; starred?: boolean }): void {
    const item = this.items.find((entry) => entry.id === id);
    if (item === undefined) return;
    const categories = item.categories ?? [];
    if (change.read !== undefined) {
      const has = categories.includes(STATE_READ);
      if (change.read !== has) {
        item.categories = change.read
          ? [...categories.filter((c) => c !== STATE_READ), STATE_READ]
          : categories.filter((c) => c !== STATE_READ);
        this.adjustUnread(item, change.read ? -1 : 1);
      }
    }
    if (change.starred !== undefined) {
      const has = categories.includes(STATE_STARRED);
      if (change.starred !== has) {
        item.categories = change.starred
          ? [...(item.categories ?? []).filter((c) => c !== STATE_STARRED), STATE_STARRED]
          : (item.categories ?? []).filter((c) => c !== STATE_STARRED);
      }
    }
  }

  /** The readers drawn beside this one, so a read or a star is theirs too. */
  attachMirror(other: ReaderState): void {
    if (other === this || this.mirrors.includes(other)) return;
    this.mirrors = [...this.mirrors, other];
  }

  detachMirror(other: ReaderState): void {
    this.mirrors = this.mirrors.filter((mirror) => mirror !== other);
  }

  /** Says what one post's state is now, to every reader showing it. */
  private broadcast(id: string, change: { read?: boolean; starred?: boolean }): void {
    for (const mirror of this.mirrors) mirror.applyItemState(id, change);
  }

  /**
   * Becomes a pane of an account that is already reading.
   *
   * A pane is not a second sign-in: it reads as the same account, through the
   * same backend, and draws the same sidebar state. What it must not do is fetch
   * any of that again, so it starts from the account's own answer — the feed
   * list, the unread counts, the hidden set and its lock, the pins, the orders
   * and the indent.
   *
   * The copy is a copy: a pane does not see a change the account makes later
   * (a category hidden from the sidebar while four panes are open), and nothing
   * in the split depends on it. Closing and reopening the split is what re-reads
   * it.
   */
  seedFrom(other: ReaderState): void {
    this.multiAccount = other.multiAccount;
    this.session = other.session;
    this.profile = other.profile;
    this.backend = other.backend;
    this.adoptAccounts(other.accountList);
    this.paid = other.paid;
    this.believed = other.believed;
    this.observed = other.observed;
    this.subscriptions = other.subscriptions;
    this.tags = other.tags;
    this.counts = new SvelteMap(other.counts);
    this.hiddenCategories = other.hiddenCategories;
    this.hiddenError = other.hiddenError;
    this.stateRouteMissing = other.stateRouteMissing;
    this.favorites = other.favorites;
    this.localPins = other.localPins;
    this.localHidden = other.localHidden;
    this.feedOrder = other.feedOrder;
    this.categoryOrder = other.categoryOrder;
    this.sidebarIndent = other.sidebarIndent;
    this.localIndentPx = other.localIndentPx;
    this.collapsedCategories = other.collapsedCategories;
    this.positionsRoute = other.positionsRoute;
    this.feedExtractVersion = other.feedExtractVersion;
  }

  /**
   * The cache this reader fetches streams into.
   *
   * Exposed so a pane can be handed the account's own, which is what makes two
   * panes on one feed cost one request rather than two.
   */
  get streamCacheRef(): StreamCache {
    return this.streamCache;
  }

  /**
   * True when continuous reading ran out: every stream was tried and none had a
   * post left in the current view. Only reachable in the unread view, because
   * the other views always have something to wrap back to.
   */
  traversalEnded = $state(false);

  private dwellTimer: ReturnType<typeof setTimeout> | null = null;

  /** Arm (or re-arm) the read-after-dwell timer for the open post. */
  private armDwell(item: StreamItem): void {
    this.clearDwell();
    if (
      !shouldArmDwell({
        enabled: reading.autoMarkRead,
        alreadyRead: isRead(item),
        isOpen: this.selectedId === item.id,
      })
    ) {
      return;
    }
    this.dwellTimer = setTimeout(() => {
      this.dwellTimer = null;
      void this.markAfterDwell(item);
    }, dwellMs(reading.autoMarkSeconds));
  }

  private clearDwell(): void {
    if (this.dwellTimer !== null) {
      clearTimeout(this.dwellTimer);
      this.dwellTimer = null;
    }
  }

  /**
   * Re-check the timer against the current settings and post.
   *
   * Restarts rather than nudges: switching the preference on starts the clock
   * for the post already open, switching it off takes the clock away without
   * marking anything, and changing the delay re-times the post in hand instead
   * of waiting for the next one.
   */
  syncDwell(): void {
    const item = this.selected;
    if (!item || !reading.autoMarkRead || isRead(item)) {
      this.clearDwell();
      return;
    }
    this.armDwell(item);
  }

  /** The dwell elapsed: mark read, and step off the post if the view drops it. */
  private async markAfterDwell(item: StreamItem): Promise<void> {
    if (this.selectedId !== item.id || !reading.autoMarkRead || isRead(item)) return;
    await this.markRead(item);
  }

  /**
   * Mark the open post read from the reader's own control.
   *
   * In the unread view the post leaves the list the moment it is marked, so the
   * reader lands on the next post instead of staring at one that is no longer
   * in the list it came from. Nothing to land on means the next feed, which is
   * the same journey scrolling would have taken.
   */
  async markRead(item: StreamItem): Promise<void> {
    if (isRead(item) || this.busyItems.get(item.id)) return;
    const next = successorId(this.listItems, item.id);
    await this.setRead(item, true);
    if (this.selectedId !== item.id) return;
    if (this.listItems.some((candidate) => candidate.id === item.id)) return;
    if (next) {
      const candidate = this.listItems.find((entry) => entry.id === next);
      if (candidate) {
        this.select(candidate);
        return;
      }
    }
    await this.crossToNextStream(1);
  }

  /**
   * ↑/↓ with the posts pane in hand: move the selection, not the feed.
   *
   * The list is the filtered, ordered one on screen, so the step lands on what
   * the reader can actually see — and it works the same in all four views,
   * because a view is a way of drawing the list, not a different list.
   */
  async stepItem(delta: -1 | 1): Promise<void> {
    const items = this.listItems;
    const at = this.selectedId === null ? -1 : items.findIndex((item) => item.id === this.selectedId);
    const next = stepIndex(items.length, at, delta);
    if (next === null) return;
    // Counted before the selection lands: the list reads the two together, and a
    // step that moved nothing is not a step.
    this.stepSeq += 1;
    this.select(items[next], delta === 1 ? "top" : "bottom");
  }

  select(item: StreamItem, edge: "top" | "bottom" = "top"): void {
    this.selectedId = item.id;
    // A post opened by hand starts at its edge; only a launch resumes a line.
    this.liveScroll.article = 0;
    this.articleScrollRestore = null;
    this.savePlace();
    this.landingEdge = edge;
    this.traversalEnded = false;
    // Opening a post is not reading it: the dwell timer decides that, and only
    // when the read preference asks for it.
    this.armDwell(item);
  }

  closeReader(): void {
    if (this.selectedId !== null) this.lastClosedId = this.selectedId;
    this.selectedId = null;
    this.savePlace();
    this.clearDwell();
  }

  private adjustUnread(item: StreamItem, delta: number): void {
    const streams = [READING_LIST, item.origin?.streamId, ...itemCategories(item)];
    for (const stream of streams) {
      if (!stream) continue;
      const current = this.counts.get(stream);
      if (current === undefined) continue;
      this.counts.set(stream, Math.max(0, current + delta));
    }
  }

  /**
   * Writes read state optimistically, then reconciles with the server.
   *
   * On failure the local change is rolled back rather than left lying: the
   * server is the only source of truth for unread counts.
   */
  /**
   * Sends one mark to whoever owns the row.
   *
   * A row in a merged column carries its account in its own id (`slug/providerId`,
   * see `api/aggregate`), so this is not a guess: a composed id goes to the
   * aggregate, which splits it and refuses an account this window does not have,
   * and a plain id — every row of a single-account window, and every row of a feed
   * or category — goes to the account on screen as it always has.
   */
  private async sendRead(ids: string[], read: boolean): Promise<void> {
    if (ids.length > 0 && splitId(ids[0]) !== null) {
      const outcome = await this.aggregate.markRead(ids, read);
      const failed = outcome.failed[0];
      if (failed !== undefined) throw new Error(`${failed.label} — ${failed.message}`);
      return;
    }
    await this.source().setRead(ids, read);
  }

  private async sendStarred(ids: string[], starred: boolean): Promise<void> {
    if (ids.length > 0 && splitId(ids[0]) !== null) {
      const outcome = await this.aggregate.markStarred(ids, starred);
      const failed = outcome.failed[0];
      if (failed !== undefined) throw new Error(`${failed.label} — ${failed.message}`);
      return;
    }
    await this.source().setStarred(ids, starred);
  }

  async setRead(item: StreamItem, read: boolean): Promise<void> {
    if (!this.canRead || this.busyItems.get(item.id)) return;
    const wasRead = isRead(item);
    if (wasRead === read) return;

    const previous = item.categories ?? [];
    // Through the shared helper, not a literal comparison: a Miniflux spells the
    // state `user/1/state/com.google/read`, and `!==` would leave it there.
    const next = withState(previous, STATE_READ, read);

    this.busyItems.set(item.id, true);
    item.categories = next;
    this.adjustUnread(item, read ? -1 : 1);

    try {
      await this.sendRead([item.id], read);
      // The local edit goes to the disk copy too. A mark that only lives in this
      // session is a post that reads unread on the next launch with no network — and
      // by then the queue is empty, so nothing can correct it.
      this.cacheActiveStream();
      void this.readWriteStatus();
      this.broadcast(item.id, { read });
    } catch (error) {
      item.categories = previous;
      this.adjustUnread(item, read ? 1 : -1);
      this.broadcast(item.id, { read: wasRead });
      this.error = message(error);
    } finally {
      this.busyItems.delete(item.id);
    }
  }

  async toggleStar(item: StreamItem): Promise<void> {
    if (!this.canRead || this.busyItems.get(item.id)) return;
    const starred = isStarred(item);
    const previous = item.categories ?? [];
    const next = withState(previous, STATE_STARRED, !starred);

    this.busyItems.set(item.id, true);
    item.categories = next;

    try {
      await this.sendStarred([item.id], !starred);
      this.broadcast(item.id, { starred: !starred });
      if (starred && this.activeStream === STATE_STARRED) {
        this.items = this.items.filter((entry) => entry.id !== item.id);
        this.cacheActiveStream();
        if (this.selectedId === item.id) this.selectedId = null;
      } else {
        // The same reason as `setRead`: the page on disk has to carry the star, or a
        // launch with no network draws it unstarred with an empty queue.
        this.cacheActiveStream();
        void this.readWriteStatus();
      }
      void this.loadSidebar();
    } catch (error) {
      item.categories = previous;
      this.broadcast(item.id, { starred });
      this.error = message(error);
    } finally {
      this.busyItems.delete(item.id);
    }
  }

  /**
   * Surfaces the failures the user has to know about.
   *
   * A reconciled write says nothing: the state it returned is already drawn, so
   * the row moving is the message. A stateless failure rolled nothing back for
   * a reason, and that reason belongs in the banner.
   */
  /** The same rule for favorites: reconcile silently, report a real failure. */
  private settleFavorites(outcome: FavoritesWriteOutcome): void {
    if (outcome.kind === "failed") this.error = outcome.message;
  }

  dismissError(): void {
    this.error = null;
  }

  /**
   * Says one landed action, then takes it back.
   *
   * The timer is restarted rather than stacked, so a second move inside the life
   * of the first replaces the line instead of leaving an older one to clear a
   * newer one.
   */
  flashNotice(text: string): void {
    this.notice = text;
    if (this.noticeTimer !== null) clearTimeout(this.noticeTimer);
    this.noticeTimer = setTimeout(() => {
      this.notice = null;
      this.noticeTimer = null;
    }, NOTICE_MS);
  }

  dismissNotice(): void {
    if (this.noticeTimer !== null) clearTimeout(this.noticeTimer);
    this.noticeTimer = null;
    this.notice = null;
  }
}

export const reader = new ReaderState();
