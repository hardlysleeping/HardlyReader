/**
 * The queries, written once.
 *
 * Everything the reader needs to know about its own library is answered here,
 * on top of the four-method `LocalDatabase`. No SQL, no IndexedDB API: sorting,
 * filtering, paging, flagging and the meaning of "unread" are ordinary
 * TypeScript, so the desktop build and the browser build cannot disagree about
 * what a page contains, and the unit suite can prove what they contain without
 * a webview or a Rust process.
 *
 * The deliberate cost is that a query reads the table it needs in full. At the
 * size a device holds — one person's subscriptions, some thousands of articles —
 * that is a few milliseconds, and it buys the property this card cares most
 * about: one implementation, provable in Node. Pushing predicates down into SQL
 * is a change inside a driver, not a change to anything above it.
 *
 * Two rules the rest of the file keeps:
 *
 * - **Nothing is invented.** A feed that is not subscribed cannot have entries,
 *   a read mark for an item that is not stored is refused rather than dropped,
 *   and an extraction is either a body or a remembered failure, never both.
 * - **Ids are the item id the UI holds.** Entries are keyed by it, so a flag
 *   written for an id is a flag the next page will show.
 */
import { LocalStorageError, type LocalDatabase, type WriteOperation } from "./driver";
import type {
  EntryRow,
  ExtractionRow,
  FeedRow,
  FolderRow,
  ImageDataRow,
  ImageRow,
  MetaRow,
  PositionRow,
  PrunedEntryRow,
  RedirectRow,
} from "./schema";
import {
  planBodyEviction,
  type BodyRecord,
  type BodyUsage,
} from "../../lib/bodies";
import {
  planBodyAge,
  planEntryRetention,
  type EntryRetentionPolicy,
  type EntryRetentionRecord,
} from "../../lib/retention";
import {
  planPictureEviction,
  type PictureRecord,
  type PictureUsage,
} from "../../lib/images";

/** One article, as a feed poll hands it over. */
export interface EntryInput {
  /** The feed's URL, which is its key in `feeds`. */
  feedUrl: string;
  /** The feed's own id for the post: its guid, or its link when it has none. */
  guid: string;
  title?: string | null;
  link?: string | null;
  author?: string | null;
  /** Publication time in seconds. Missing means "as of now". */
  published?: number | null;
  summary?: string | null;
  content?: string | null;
  enclosure?: { href: string; type?: string } | null;
  /** Direct video declared by the feed, with its optional type and poster. */
  video?: { href: string; type?: string | null; poster?: string | null } | null;
}

export interface EntryQuery {
  /** Restrict to these feeds. An empty list is a label with nothing in it. */
  feeds?: readonly string[];
  /** Only items marked read, or only items not marked read. */
  read?: boolean;
  starred?: boolean;
  /** The `xt` of a GReader stream: hide what is already read. */
  excludeRead?: boolean;
  count?: number;
  continuation?: string;
}

export interface EntryPage {
  entries: EntryRow[];
  /** Pass back as `continuation` for the next page; absent on the last one. */
  continuation?: string;
}

/** One feed's unread total, and the newest thing in it. */
export interface FeedCount {
  feedUrl: string;
  count: number;
  /** Seconds, or null when the feed has nothing stored. */
  newestPublished: number | null;
}

export interface ExtractionInput {
  itemId: string;
  /** The readable body, or null when the attempt failed. */
  html: string | null;
  /** Why it failed. Required when `html` is null. */
  error?: string | null;
  /** The article's own headline and byline, so a stored body reads back whole. */
  title?: string | null;
  byline?: string | null;
  /** Characters of text, which is what `chooseBody` weighs. */
  textLength?: number | null;
}

/**
 * What keeping one body changed.
 *
 * `bytes` is what the row now costs, and `delta` is the difference from what it
 * cost before this call — negative when a body shrank or a failure replaced one.
 * A caller tracking the library's total adds the delta rather than reading every
 * article back to find out.
 */
export interface ExtractionSaved {
  bytes: number;
  delta: number;
  /** True when the post had no kept body before this call. */
  added: boolean;
}

/** What one pass of the saved-text retention deleted. */
export interface BodyPruned {
  /** How many bodies went, by age and by the space ceiling together. */
  dropped: number;
  /** How many of those were past the age limit rather than over the ceiling. */
  byAge: number;
  /** Bytes they freed. */
  freed: number;
  /** What is still kept after the pass. */
  count: number;
  /** And what those cost. */
  bytes: number;
  /** True when everything left is protected: the limit was not reachable. */
  overLimit: boolean;
}

/** What one pass of post retention forgot. */
export interface EntryPruned {
  /** How many stored posts were removed from the library's index. */
  dropped: number;
  /** How many went because they had been read. */
  byRead: number;
  /** How many went because they were past the age limit. */
  byAge: number;
}

/** One picture, as the cache hands it over: a downscaled copy and where it came from. */
export interface ImageInput {
  /** `lib/images.ts` mints it: the variant and the address. */
  key: string;
  /** The publisher's address, kept for a row that has to be explained. */
  url: string;
  /** `thumb` or `full`. */
  variant: string;
  mime: string;
  /** The stored copy's own pixels. */
  width: number;
  height: number;
  /** The bytes, base64: what is written to `image_data`. */
  data: string;
}

/** What keeping one picture changed. `bytes` is the stored text's UTF-8 cost. */
export interface ImageSaved {
  bytes: number;
  delta: number;
  /** True when this key had no picture before this call. */
  added: boolean;
}

/** A kept picture, read back whole: the row and its bytes. */
export interface KeptImage {
  url: string;
  variant: string;
  mime: string;
  width: number;
  height: number;
  bytes: number;
  /** Base64, as it went in. */
  data: string;
}

/** What one pass of the picture budget deleted. */
export interface PicturePruned {
  dropped: number;
  freed: number;
  count: number;
  bytes: number;
  overLimit: boolean;
  /** The keys that went, so the cache can drop its own copies of them. */
  keys: string[];
}

export interface ReadingPosition {
  itemId: string;
  /** How far into the article, 0 at the top and 1 at the end. */
  offset: number;
  updatedAt: number;
}

export interface SubscribeOptions {
  /** The reader's own title for the feed; omit to use the feed's host. */
  title?: string;
  /** The folder to file it under; omit for Uncategorized. */
  folder?: string | null;
  htmlUrl?: string | null;
  iconUrl?: string | null;
}

/** What one successful poll of one feed leaves behind. */
export interface FetchOutcome {
  /** Seconds, when the poll's answer arrived. */
  at: number;
  /** The feed's `ETag`, if it declared one. */
  etag?: string | null;
  /** The feed's `Last-Modified`, if it declared one. */
  lastModified?: string | null;
  /** What the feed calls itself, when the document carried a title. */
  title?: string | null;
  /** The site's address, which is where the feed's own posts live. */
  siteUrl?: string | null;
}

/** GReader's default page size, which is what a caller who names none expects. */
const DEFAULT_PAGE = 20;

/** Seconds. The whole schema counts time this way. */
function seconds(): number {
  return Math.floor(Date.now() / 1000);
}

/** The later of two optional seconds, or null when neither is set. */
function newestOf(a: number | null | undefined, b: number | null | undefined): number | null {
  const later = Math.max(a ?? 0, b ?? 0);
  return later === 0 ? null : later;
}

/**
 * What a string costs on disk: UTF-8 bytes, not characters.
 *
 * The budget is bytes, and a character count under-reports every accented line,
 * every CJK article and every emoji by a factor of two or three — which is
 * exactly the sort of quiet arithmetic that makes a 24 MB ceiling hold 60 MB.
 * `TextEncoder` is on both platforms the app ships on.
 */
function byteLength(html: string): number {
  return new TextEncoder().encode(html).length;
}

/**
 * A URL-safe base64 of a string of any alphabet.
 *
 * The item id has to survive being put in an attribute, a preference key and a
 * continuation string, so the feed URL inside it is folded down to `[A-Za-z0-9_-]`
 * rather than trusted to be harmless.
 */
function base64Url(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * The id of an article in local mode: the feed it came from, and the feed's own
 * id for it.
 *
 * Stable across a re-fetch, which is what makes a read mark survive one, and
 * derived rather than counted because a local library has no server to hand out
 * numbers — and an id that changed between runs would be a different article
 * every time the app opened.
 *
 * The feed half is the feed's *canonical* key — the address it finally answers
 * at, not the one it was typed in as. That is what makes a mark follow a feed
 * that moves instead of staying behind on an article id nothing can reach any
 * more.
 */
export function localItemId(feedUrl: string, guid: string): string {
  return `${localItemPrefix(feedUrl)}${guid}`;
}

/**
 * The part of an item id that names the feed.
 *
 * Exported because the sync document has to move every id a feed minted without
 * decoding one: a guid may contain slashes, so the feed's half is the only part
 * that can be found by prefix.
 */
export function localItemPrefix(feedUrl: string): string {
  return `local/${base64Url(feedUrl)}/`;
}

/**
 * The address a feed is compared on: origin, path and query, with no fragment
 * and no trailing slash.
 *
 * A feed subscribed at `https://example.com/feed/` that answers at
 * `https://example.com/feed` has not moved — that is the same address spelled
 * differently. A different host has, which is exactly the
 * `example.com` → `www.example.com` case this identity exists for.
 */
export function feedAddress(url: string): string {
  try {
    const parsed = new URL(url.trim());
    const path = parsed.pathname.replace(/\/+$/, "");
    return `${parsed.origin.toLowerCase()}${path}${parsed.search}`;
  } catch {
    return url.trim();
  }
}

/** True when two URLs are the same feed, spelled differently. */
export function sameFeedAddress(a: string, b: string): boolean {
  return feedAddress(a) === feedAddress(b);
}

/**
 * Where a chain of moves ends.
 *
 * A feed may move twice — `a` → `b`, then `b` → `c` — and both hops are facts
 * worth keeping, so a lookup follows them rather than requiring the table to be
 * rewritten every time a site moves again. A cycle is not resolvable and
 * answers with the address it was asked about, which is what keeps a feed that
 * answers a redirect one way and then the other from moving on every poll.
 */
export function redirectTarget(known: Record<string, { to: string }>, url: string): string {
  let current = url;
  const seen = new Set<string>();
  for (;;) {
    const hop = known[current];
    if (hop === undefined || hop.to === current || seen.has(current)) return current;
    seen.add(current);
    current = hop.to;
  }
}

/** Newest first, with the id breaking ties so a page boundary cannot repeat. */
function newestFirst(
  a: { published: number; key: string },
  b: { published: number; key: string },
): number {
  if (a.published !== b.published) return b.published - a.published;
  return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
}

function encodeContinuation(cursor: { published: number; key: string }): string {
  return btoa(encodeURIComponent(JSON.stringify([cursor.published, cursor.key])));
}

function decodeContinuation(value: string): { published: number; key: string } {
  try {
    const parsed: unknown = JSON.parse(decodeURIComponent(atob(value)));
    if (
      Array.isArray(parsed) &&
      parsed.length === 2 &&
      typeof parsed[0] === "number" &&
      typeof parsed[1] === "string"
    ) {
      return { published: parsed[0], key: parsed[1] };
    }
  } catch {
    // Falls through to the refusal below: a continuation this code cannot read
    // is not a reason to guess at a page.
  }
  throw new LocalStorageError(
    "This list cannot be continued: its place marker was not written by this version of HardlyReader",
  );
}

export class LocalStore {
  private readonly db: LocalDatabase;

  constructor(db: LocalDatabase) {
    this.db = db;
  }

  /** Which engine is underneath. For the account panel, not for branching. */
  get engine() {
    return this.db.engine;
  }

  /* -------------------------------------------------------------------------
   * Feeds and folders
   * ----------------------------------------------------------------------- */

  async feeds(): Promise<FeedRow[]> {
    const rows = await this.db.all<FeedRow>("feeds");
    return rows.sort((a, b) => (a.title < b.title ? -1 : a.title > b.title ? 1 : 0));
  }

  async feed(feedUrl: string): Promise<FeedRow | null> {
    return this.db.get<FeedRow>("feeds", feedUrl);
  }

  /**
   * A poll that got an answer, recorded on the feed's own row.
   *
   * Three things are remembered: when it happened, the validators to send back
   * next time, and that the feed is working. The failure count going to zero is
   * part of the record rather than a tidy-up — it is what stops a feed that
   * failed once from being treated as a feed that fails.
   *
   * A feed's name is taken from the feed itself only while the row's title came
   * from the URL. Once the reader has typed a title, or a feed has spoken for
   * itself, a later fetch must not rename it: a subscription that renames itself
   * whenever the site tweaks its `<title>` is a list that moves under the hand.
   *
   * Returns null when the feed is no longer subscribed — it can be removed while
   * a poll is in flight, and the poll's result belongs to nothing then.
   */
  async recordFetch(feedUrl: string, outcome: FetchOutcome): Promise<FeedRow | null> {
    const url = this.feedUrl(feedUrl);
    const feed = await this.db.get<FeedRow>("feeds", url);
    if (feed === null) return null;

    const named = outcome.title?.trim() ?? "";
    const learnName = named !== "" && feed.title_source === "url";
    const site = outcome.siteUrl?.trim() ?? "";

    const row: FeedRow = {
      ...feed,
      fetched_at: outcome.at,
      attempted_at: outcome.at,
      etag: outcome.etag ?? null,
      last_modified: outcome.lastModified ?? null,
      failures: 0,
      last_error: null,
      ...(learnName ? { title: named, title_source: "feed" } : {}),
      ...(site !== "" ? { html_url: site } : {}),
    };

    await this.db.write([{ type: "put", table: "feeds", row }]);
    return row;
  }

  /**
   * A poll that did not get an answer, recorded so the next attempt waits.
   *
   * `fetched_at` is left alone on purpose: it is when the feed was last read
   * successfully, and moving it because a site is down would hide how long this
   * library has been stale. `attempted_at` moves, because the wait before the
   * next attempt is measured from the attempt, and the count of failures is what
   * widens it. The message is kept so a reader can be told why.
   */
  async recordFetchFailure(
    feedUrl: string,
    failure: { at: number; error: string },
  ): Promise<FeedRow | null> {
    const url = this.feedUrl(feedUrl);
    const feed = await this.db.get<FeedRow>("feeds", url);
    if (feed === null) return null;

    const row: FeedRow = {
      ...feed,
      attempted_at: failure.at,
      failures: (feed.failures ?? 0) + 1,
      last_error: failure.error,
    };

    await this.db.write([{ type: "put", table: "feeds", row }]);
    return row;
  }

  /* -------------------------------------------------------------------------
   * Facts about the library itself
   * ----------------------------------------------------------------------- */

  /**
   * One of this library's own facts, or null when it has never been written.
   *
   * Not a preference and not a setting the reader chose: today the only names
   * in it are the identity this library syncs under (`sync.device`) and how many
   * revisions it has written (`sync.rev`). Both are true of *this library*, so
   * they live with its rows rather than in memory or in the profile — a device
   * id that a restart changed would read, on the other device, as a new
   * authority arriving with the same history (`api/local/sync.ts`).
   */
  async meta(name: string): Promise<string | null> {
    const row = await this.db.get<MetaRow>("meta", name);
    return row === null ? null : (row.value ?? null);
  }

  /** Writes one of this library's own facts. Never travels, never merged. */
  async setMeta(name: string, value: string): Promise<void> {
    await this.db.write([{ type: "put", table: "meta", row: { key: name, value } }]);
  }

  /* -------------------------------------------------------------------------
   * One feed, one identity
   * ----------------------------------------------------------------------- */

  /**
   * The moves this device knows: the address a feed was subscribed at, and
   * where it answers now.
   *
   * A separate table from `feeds` because the feed's row has *become* the new
   * address — the old one is a fact about the past, and it has to outlive the
   * subscription so the other device can follow it instead of subscribing a
   * second copy.
   */
  async redirects(): Promise<Record<string, { to: string; at: number }>> {
    const known: Record<string, { to: string; at: number }> = {};
    for (const row of await this.db.all<RedirectRow>("redirects")) {
      known[row.key] = { to: row.to, at: row.at };
    }
    return known;
  }

  /**
   * Keeps one feed one feed when the address it answers at differs from the
   * address it was subscribed at.
   *
   * The poller calls this with `response.url` once the body has been read and
   * found to be a feed. That order is deliberate: a redirect that lands on a
   * login page or an error page is not a move, and moving a subscription
   * because a site was having a bad afternoon would be worse than leaving it
   * where the reader put it.
   *
   * The row's key follows the resolved address, its articles are re-minted
   * under that key so their marks move with them, and the old address is left
   * as a redirect row so the other device follows instead of duplicating.
   *
   * Returns the key the feed now has — which is what the caller writes its
   * articles and its fetch outcome against.
   */
  async followRedirect(feedUrl: string, resolvedUrl: string | null): Promise<string> {
    const from = this.feedUrl(feedUrl);
    const answered = resolvedUrl?.trim() ?? "";
    if (answered === "") return from;

    let to: string;
    try {
      to = this.feedUrl(answered);
    } catch {
      // An address this library cannot be keyed by is not a move: the feed
      // stays where it is and the poll itself is unaffected.
      return from;
    }

    const target = redirectTarget(await this.redirects(), to);
    // A move we already know about, in the other direction: no.
    if (target === from) return from;

    if (sameFeedAddress(from, target)) {
      // The same address spelled differently. Nothing moved, but the row now
      // says where the feed answers, which is the pair the identity is made of.
      const row = await this.db.get<FeedRow>("feeds", from);
      if (row !== null && (row.resolved_url ?? null) !== target) {
        await this.db.write([
          { type: "put", table: "feeds", row: { ...row, resolved_url: target } },
        ]);
      }
      return from;
    }

    // The row may have moved already: a second poll in flight, or this device
    // having followed the document's redirect before it fetched anything.
    if ((await this.db.get<FeedRow>("feeds", from)) === null) {
      return (await this.db.get<FeedRow>("feeds", target)) === null ? from : target;
    }

    await this.rewriteFeedKey(from, target);
    return target;
  }

  /**
   * Moves a subscription to another address, with everything that belongs to it.
   *
   * One write, because this is the rewrite where half of it would be worse than
   * none of it: a feed row at the new address whose articles are still keyed by
   * the old one is a feed whose marks have vanished from the list.
   *
   * When the new address is already subscribed — a device that added the feed
   * twice, under both spellings — the two are folded into one row: the survivor
   * keeps the name the reader chose and the newer poll memory, and two rows that
   * turn out to be the same post keep the union of their marks. Nothing is
   * deleted that is not also written back under the surviving key.
   */
  private async rewriteFeedKey(from: string, to: string): Promise<void> {
    const row = await this.db.get<FeedRow>("feeds", from);
    if (row === null) return;
    const target = await this.db.get<FeedRow>("feeds", to);
    const at = seconds();

    const entries = await this.db.all<EntryRow>("entries");
    const byKey = new Map(entries.map((entry) => [entry.key, entry]));
    const bodyOf = new Map((await this.db.all<ExtractionRow>("extractions")).map((body) => [body.key, body]));

    const operations: WriteOperation[] = [];
    const moved = new Map<string, string>();

    for (const entry of entries) {
      if (entry.feed !== from) continue;
      const key = localItemId(to, entry.guid);
      moved.set(entry.key, key);
      const existing = byKey.get(key);
      const body = bodyOf.get(entry.key);

      operations.push({
        type: "put",
        table: "entries",
        row:
          existing === undefined
            ? { ...entry, key, feed: to }
            : {
                ...existing,
                // The same post under two keys: the marks are the reader's, and
                // the union is the only answer that loses nothing.
                read: Math.max(existing.read, entry.read),
                starred: Math.max(existing.starred, entry.starred),
                stored_at: Math.min(existing.stored_at, entry.stored_at),
                superseded_by: existing.superseded_by ?? entry.superseded_by ?? null,
              },
      });
      if (body !== undefined && !bodyOf.has(key)) {
        operations.push({ type: "put", table: "extractions", row: { ...body, key } });
      }
      operations.push({ type: "delete", table: "entries", key: entry.key });
      if (body !== undefined) operations.push({ type: "delete", table: "extractions", key: entry.key });
    }

    // The reading place follows too, or the next visit to the feed's own stream
    // resumes at an article id this library no longer holds.
    const fromStream = `feed/${from}`;
    const toStream = `feed/${to}`;
    const position = await this.db.get<PositionRow>("positions", fromStream);
    if (position !== null) {
      if ((await this.db.get<PositionRow>("positions", toStream)) === null) {
        operations.push({
          type: "put",
          table: "positions",
          row: {
            ...position,
            key: toStream,
            item_id: moved.get(position.item_id) ?? position.item_id,
          },
        });
      }
      operations.push({ type: "delete", table: "positions", key: fromStream });
    }

    const survivor: FeedRow =
      target === null
        ? { ...row, key: to, resolved_url: to }
        : {
            ...target,
            // The name the reader chose beats a placeholder; a placeholder does
            // not beat anything.
            title: target.title_source === "url" ? row.title : target.title,
            title_source: target.title_source === "url" ? row.title_source : target.title_source,
            folder: target.folder ?? row.folder,
            html_url: target.html_url ?? row.html_url,
            icon_url: target.icon_url ?? row.icon_url,
            added_at: Math.min(target.added_at, row.added_at),
            fetched_at: newestOf(target.fetched_at, row.fetched_at),
            attempted_at: newestOf(target.attempted_at, row.attempted_at),
            etag: target.etag ?? row.etag,
            last_modified: target.last_modified ?? row.last_modified,
            failures: target.failures ?? row.failures ?? 0,
            last_error: target.last_error ?? row.last_error,
            resolved_url: to,
          };

    operations.push({ type: "put", table: "feeds", row: survivor });
    operations.push({ type: "delete", table: "feeds", key: from });
    operations.push({ type: "put", table: "redirects", row: { key: from, to, at } });
    await this.db.write(operations);
  }

  async folders(): Promise<FolderRow[]> {
    const rows = await this.db.all<FolderRow>("folders");
    return rows.sort(
      (a, b) => a.created_at - b.created_at || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0),
    );
  }

  /**
   * Renames a feed, with where the name came from.
   *
   * A title that arrives from another device is not a new subscription, so
   * `subscribe` — which refuses a feed it already holds — is the wrong door, and
   * `recordFetch` deliberately will not rename a feed the reader has already
   * named. Sync needs the third case: this row's name is now the one both
   * devices agreed on, and the source travels with it so a placeholder title is
   * still replaceable by the feed itself.
   */
  async renameFeed(feedUrl: string, title: string, titleSource: string): Promise<boolean> {
    const url = this.feedUrl(feedUrl);
    const feed = await this.db.get<FeedRow>("feeds", url);
    if (feed === null) return false;
    const name = title.trim();
    if (name === "") return false;
    await this.db.write([
      { type: "put", table: "feeds", row: { ...feed, title: name, title_source: titleSource } },
    ]);
    return true;
  }

  /**
   * Makes a folder exist, touching nothing if it already does.
   *
   * The one caller today is device sync: a folder the reader made on another
   * device arrives before any feed in it does, and an empty folder is a thing
   * they made rather than something to be inferred from its contents. Returns
   * whether it created one, which is what the report counts.
   */
  async ensureFolder(name: string): Promise<boolean> {
    const folder = name.trim();
    if (folder === "") {
      throw new LocalStorageError("A folder needs a name");
    }
    if ((await this.db.get<FolderRow>("folders", folder)) !== null) return false;
    await this.db.write([{ type: "put", table: "folders", row: { key: folder, created_at: seconds() } }]);
    return true;
  }

  /**
   * Forgets a folder that holds no feeds.
   *
   * A folder with a feed in it is not an empty folder, and deleting the row
   * under a subscription would leave the feed filed under a name the sidebar
   * cannot draw. So a folder that is not empty is left alone and the answer is
   * false; removing the feeds first is the caller's business.
   */
  async forgetFolder(name: string): Promise<boolean> {
    const folder = name.trim();
    if (folder === "") return false;
    if ((await this.db.get<FolderRow>("folders", folder)) === null) return false;
    const occupied = (await this.db.all<FeedRow>("feeds")).some((feed) => feed.folder === folder);
    if (occupied) return false;
    await this.db.write([{ type: "delete", table: "folders", key: folder }]);
    return true;
  }

  /**
   * Adds a feed.
   *
   * Nothing here fetches the URL — that is a poller's job, and pretending a
   * subscription is verified when nothing has been fetched would be exactly the
   * kind of plausible lie this layer is meant to avoid. What the row does say is
   * where its title came from: the reader's own words, or the host standing in
   * until the feed can speak for itself.
   */
  async subscribe(feedUrl: string, options: SubscribeOptions = {}): Promise<FeedRow> {
    const url = this.feedUrl(feedUrl);
    const existing = await this.db.get<FeedRow>("feeds", url);
    if (existing !== null) {
      throw new LocalStorageError(`${url} is already subscribed on this device`);
    }

    const given = options.title?.trim() ?? "";
    const folder = options.folder?.trim() ?? "";
    const row: FeedRow = {
      key: url,
      title: given !== "" ? given : new URL(url).hostname,
      html_url: options.htmlUrl ?? null,
      icon_url: options.iconUrl ?? null,
      folder: folder === "" ? null : folder,
      added_at: seconds(),
      title_source: given !== "" ? "given" : "url",
      // Nothing has been fetched yet, and the row says so rather than looking
      // like a feed that was polled at the epoch.
      fetched_at: null,
      attempted_at: null,
      etag: null,
      last_modified: null,
      failures: 0,
      last_error: null,
      // Nothing has answered yet, so there is no address to record beyond the
      // one it was subscribed at.
      resolved_url: null,
    };

    await this.db.write([
      { type: "put", table: "feeds", row },
      ...(await this.folderWrite(folder)),
    ]);
    return row;
  }

  /**
   * Removes a feed and everything that belonged only to it: its entries, their
   * extractions, and the reading position of its own stream.
   *
   * Leaving the entries behind would make a later visit to the same URL show
   * articles that had been "removed", which is worse than either keeping the
   * subscription or losing the history.
   */
  async unsubscribe(feedUrl: string): Promise<void> {
    const url = this.feedUrl(feedUrl);
    const feed = await this.db.get<FeedRow>("feeds", url);
    if (feed === null) {
      throw new LocalStorageError(`${url} is not subscribed on this device`);
    }

    const entries = (await this.db.all<EntryRow>("entries")).filter((row) => row.feed === url);
    const graves = (await this.db.all<PrunedEntryRow>("pruned_entries")).filter(
      (row) => row.feed === url,
    );
    await this.db.write([
      { type: "delete", table: "feeds", key: url },
      { type: "delete", table: "positions", key: `feed/${url}` },
      ...entries.map((row) => ({ type: "delete" as const, table: "entries" as const, key: row.key })),
      ...entries.map((row) => ({
        type: "delete" as const,
        table: "extractions" as const,
        key: row.key,
      })),
      ...graves.map((row) => ({
        type: "delete" as const,
        table: "pruned_entries" as const,
        key: row.key,
      })),
    ]);
  }

  /**
   * Files a feed under another folder.
   *
   * `from` is checked rather than ignored: the caller passes the folder it
   * believes the feed is in, and a disagreement means the view that asked is
   * stale. Moving anyway is how a feed ends up in a folder nobody chose, so the
   * disagreement is refused and the reader can look again.
   */
  async moveFeed(feedUrl: string, to: string | null, from: string | null): Promise<void> {
    const url = this.feedUrl(feedUrl);
    const feed = await this.db.get<FeedRow>("feeds", url);
    if (feed === null) {
      throw new LocalStorageError(`${url} is not subscribed on this device`);
    }

    const target = to?.trim() ?? "";
    const source = from?.trim() ?? "";
    const current = feed.folder ?? "";
    if (source !== "" && source !== current) {
      throw new LocalStorageError(
        current === ""
          ? `${url} is not in "${source}" — it is not in a folder at all`
          : `${url} is in "${current}", not "${source}"`,
      );
    }
    if (target === current) return;

    await this.db.write([
      { type: "put", table: "feeds", row: { ...feed, folder: target === "" ? null : target } },
      ...(await this.folderWrite(target)),
    ]);
  }

  /**
   * The row that makes a folder exist, if it does not exist already.
   *
   * Existing folders are left untouched on purpose: `created_at` is what the
   * sidebar orders them by, and an upsert that reset it every time a feed was
   * filed would shuffle the reader's folders each time they tidied one.
   */
  private async folderWrite(name: string): Promise<WriteOperation[]> {
    if (name === "") return [];
    if ((await this.db.get<FolderRow>("folders", name)) !== null) return [];
    const row: FolderRow = { key: name, created_at: seconds() };
    return [{ type: "put", table: "folders", row }];
  }

  /** A feed URL as it will be stored, or a refusal a reader can act on. */
  private feedUrl(input: string): string {
    const trimmed = input.trim();
    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      throw new LocalStorageError(`"${input}" is not a web address`);
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new LocalStorageError(`${trimmed} is not an http or https feed address`);
    }
    return trimmed;
  }

  /* -------------------------------------------------------------------------
   * Entries
   * ----------------------------------------------------------------------- */

  /**
   * Stores a batch of articles, keeping whatever the reader has already said
   * about them.
   *
   * A poll re-delivers posts that are already here, so this is an upsert that
   * deliberately does not touch `read` and `starred`: refreshing a feed must not
   * undo a mark, and `stored_at` keeps the first time the post was seen rather
   * than the last time it was re-fetched.
   *
   * A feed that changes how it spells its ids re-delivers the *same* articles
   * under new ones, which would be a second copy of every post. `link` is the
   * one thing both ids agree on, so a live row of the same feed with the same
   * link is the article under its old id: it is marked `superseded_by` the row
   * that replaced it — kept, with its body, but no longer the article — and its
   * marks are carried to the new row rather than lost with the old one.
   */
  async putEntries(inputs: readonly EntryInput[]): Promise<{ stored: number; added: number }> {
    if (inputs.length === 0) return { stored: 0, added: 0 };

    const known = new Set((await this.db.all<FeedRow>("feeds")).map((feed) => feed.key));
    const now = seconds();

    // Keyed by id so a batch that repeats a post stores it once, last one wins.
    const rows = new Map<string, EntryRow>();
    for (const input of inputs) {
      const url = this.feedUrl(input.feedUrl);
      if (!known.has(url)) {
        throw new LocalStorageError(
          `Cannot store an article from ${url}: it is not subscribed on this device`,
        );
      }
      const key = localItemId(url, input.guid);
      rows.set(key, {
        key,
        feed: url,
        guid: input.guid,
        title: input.title ?? null,
        link: input.link ?? null,
        author: input.author ?? null,
        published: Math.floor(input.published ?? now),
        summary: input.summary ?? null,
        content: input.content ?? null,
        enclosure_href: input.enclosure?.href ?? null,
        enclosure_type: input.enclosure?.type ?? null,
        video_href: input.video?.href ?? null,
        video_type: input.video?.type ?? null,
        video_poster: input.video?.poster ?? null,
        read: 0,
        starred: 0,
        stored_at: now,
        superseded_by: null,
      });
    }

    // A remembered grave wins over the feed that keeps offering the post: this
    // is the whole reason `pruned_entries` exists. Nothing is reported as
    // stored or added for a post the reader already asked to forget.
    const graves = await this.db.getMany<PrunedEntryRow>("pruned_entries", [...rows.keys()]);
    for (const grave of graves) rows.delete(grave.key);
    if (rows.size === 0) return { stored: 0, added: 0 };

    const before = new Map(
      (await this.db.getMany<EntryRow>("entries", [...rows.keys()])).map((row) => [row.key, row]),
    );

    const replaced = await this.supersededByLink(rows, now);
    const operations: WriteOperation[] = [];

    for (const [key, row] of rows) {
      const prior = before.get(key);
      const older = replaced.get(key);
      operations.push({
        type: "put",
        table: "entries",
        row: {
          ...row,
          read: prior?.read ?? older?.read ?? 0,
          starred: prior?.starred ?? older?.starred ?? 0,
          stored_at: prior?.stored_at ?? older?.stored_at ?? row.stored_at,
        },
      });
      if (older === undefined) continue;
      operations.push({
        type: "put",
        table: "entries",
        row: { ...older, superseded_by: key },
      });
      // The body the reader already had follows the article: it was fetched
      // once, and it is the same post.
      const body = await this.db.get<ExtractionRow>("extractions", older.key);
      if (body !== null && (await this.db.get<ExtractionRow>("extractions", key)) === null) {
        operations.push({ type: "put", table: "extractions", row: { ...body, key } });
        operations.push({ type: "delete", table: "extractions", key: older.key });
      }
    }

    await this.db.write(operations);
    return {
      stored: rows.size,
      added: [...rows.keys()].filter((key) => !before.has(key)).length,
    };
  }

  /**
   * The rows a batch makes obsolete, keyed by the row that replaces them.
   *
   * Only a link that is unambiguous on both sides counts: exactly one stored row
   * of that feed carries it, and exactly one row of the batch claims it. A feed
   * that points several posts at one page — a monthly index, a comment feed
   * whose items all share the discussion's address — is not a feed that changed
   * its ids, and guessing there would hide every post but one.
   */
  private async supersededByLink(
    rows: Map<string, EntryRow>,
    now: number,
  ): Promise<Map<string, EntryRow>> {
    const claims = new Map<string, number>();
    const claimOf = (feed: string, link: string): string => `${feed}\u0000${link}`;
    for (const row of rows.values()) {
      if (row.link === null || row.link === "") continue;
      const claim = claimOf(row.feed, row.link);
      claims.set(claim, (claims.get(claim) ?? 0) + 1);
    }
    if (claims.size === 0) return new Map();

    const stored = new Map<string, EntryRow[]>();
    for (const row of await this.db.all<EntryRow>("entries")) {
      if (row.link === null || row.link === "") continue;
      if ((row.superseded_by ?? null) !== null) continue;
      if (rows.has(row.key)) continue;
      if (row.stored_at > now) continue;
      const claim = claimOf(row.feed, row.link);
      if (!claims.has(claim)) continue;
      const list = stored.get(claim);
      if (list === undefined) stored.set(claim, [row]);
      else list.push(row);
    }

    const replaced = new Map<string, EntryRow>();
    for (const [key, row] of rows) {
      if (row.link === null || row.link === "") continue;
      const claim = claimOf(row.feed, row.link);
      if ((claims.get(claim) ?? 0) !== 1) continue;
      const older = stored.get(claim);
      if (older === undefined || older.length !== 1) continue;
      replaced.set(key, older[0]);
    }
    return replaced;
  }

  async entry(itemId: string): Promise<EntryRow | null> {
    return this.db.get<EntryRow>("entries", itemId);
  }

  /**
   * One page of a stream, newest first.
   *
   * The continuation is opaque on purpose — a caller that parsed it would be
   * depending on how pages are cut today.
   */
  async queryEntries(query: EntryQuery = {}): Promise<EntryPage> {
    const count = query.count ?? DEFAULT_PAGE;
    if (!Number.isFinite(count) || count < 1) {
      throw new LocalStorageError(`A page of ${String(query.count)} articles is not a page`);
    }

    if (query.feeds !== undefined && query.feeds.length === 0) {
      return { entries: [] };
    }

    const wanted = query.feeds === undefined ? null : new Set(query.feeds);
    const rows = (await this.db.all<EntryRow>("entries")).filter((row) => {
      // A row the feed re-issued under a new id is history, not the article:
      // the list follows the row that superseded it.
      if ((row.superseded_by ?? null) !== null) return false;
      if (wanted !== null && !wanted.has(row.feed)) return false;
      if (query.starred === true && row.starred !== 1) return false;
      if (query.read === true && row.read !== 1) return false;
      if (query.read === false && row.read === 1) return false;
      if (query.excludeRead === true && row.read === 1) return false;
      return true;
    });

    rows.sort(newestFirst);

    const cursor =
      query.continuation === undefined ? null : decodeContinuation(query.continuation);
    const start = cursor === null ? 0 : rows.findIndex((row) => newestFirst(row, cursor) > 0);
    if (start === -1) return { entries: [] };

    const page = rows.slice(start, start + count);
    const hasMore = rows.length > start + page.length;
    const last = page[page.length - 1];
    return hasMore && last !== undefined
      ? { entries: page, continuation: encodeContinuation(last) }
      : { entries: page };
  }

  /**
   * Marks items read or unread.
   *
   * An id that is not stored is refused instead of ignored: a mark this layer
   * accepts and cannot keep would come back as unread on the next page, which is
   * the one outcome the seam forbids. In local mode the UI can only mark what it
   * was shown, so an unknown id means the view is stale and should be reloaded.
   */
  async setRead(itemIds: readonly string[], read: boolean): Promise<void> {
    await this.setFlag(itemIds, "read", read);
  }

  async setStarred(itemIds: readonly string[], starred: boolean): Promise<void> {
    await this.setFlag(itemIds, "starred", starred);
  }

  private async setFlag(
    itemIds: readonly string[],
    column: "read" | "starred",
    value: boolean,
  ): Promise<void> {
    const ids = [...new Set(itemIds)];
    if (ids.length === 0) return;

    const rows = await this.db.getMany<EntryRow>("entries", ids);
    const found = new Set(rows.map((row) => row.key));
    const missing = ids.filter((id) => !found.has(id));
    if (missing.length > 0) {
      const shown = missing.slice(0, 3).join(", ");
      throw new LocalStorageError(
        `Cannot mark ${missing.length} article${missing.length === 1 ? "" : "s"} as ` +
          `${value ? "" : "not "}${column}: nothing with the id ${shown}` +
          `${missing.length > 3 ? " (and more)" : ""} is stored on this device`,
      );
    }

    // A row the feed re-issued under a new id still carries the article's
    // history; a mark written for the id a pane was drawn with has to land on
    // the row the list shows, or the reader's read mark goes nowhere.
    const successors = rows
      .map((row) => row.superseded_by ?? null)
      .filter((key): key is string => key !== null);
    const flagged = new Map(rows.map((row) => [row.key, row]));
    for (const row of await this.db.getMany<EntryRow>("entries", successors)) {
      flagged.set(row.key, row);
    }

    await this.db.write(
      [...flagged.values()].map((row) => ({
        type: "put" as const,
        table: "entries" as const,
        row: { ...row, [column]: value ? 1 : 0 },
      })),
    );
  }

  /**
   * The one pass over the stored-post index: forget what the reader asked to
   * forget, and remember each grave so the next feed poll cannot restore it.
   *
   * Options default to the safe answer — keep everything — so a caller that only
   * knows a new setting value cannot accidentally clear the library by omitting
   * a flag. `now` is injectable so the suite can pin a date and test both sides
   * of the age boundary without waiting a day.
   */
  async pruneEntries(
    options: EntryRetentionPolicy & { keep?: Iterable<string>; now?: number } = {
      dropRead: false,
      maxAgeDays: 0,
    },
  ): Promise<EntryPruned> {
    const dropRead = options.dropRead === true;
    const maxAgeDays = options.maxAgeDays ?? 0;
    if (!dropRead && !(maxAgeDays > 0)) return { dropped: 0, byRead: 0, byAge: 0 };

    const now = options.now ?? seconds();
    const rows = await this.db.all<EntryRow>("entries");
    const records: EntryRetentionRecord[] = rows.map((row) => ({
      itemId: row.key,
      read: row.read === 1,
      starred: row.starred === 1,
      superseded: (row.superseded_by ?? null) !== null,
      published: row.published,
      storedAt: row.stored_at,
    }));
    const plan = planEntryRetention(records, {
      dropRead,
      maxAgeDays,
      nowSeconds: now,
      ...(options.keep === undefined ? {} : { keep: options.keep }),
    });
    if (plan.drop.length === 0) return { dropped: 0, byRead: 0, byAge: 0 };

    const byKey = new Map(rows.map((row) => [row.key, row]));
    const writes: WriteOperation[] = [];
    for (const key of plan.drop) {
      writes.push({ type: "delete", table: "entries", key });
      writes.push({ type: "delete", table: "extractions", key });
      writes.push({
        type: "put",
        table: "pruned_entries",
        row: { key, feed: byKey.get(key)?.feed ?? null, pruned_at: now },
      });
    }
    await this.db.write(writes);
    return { dropped: plan.drop.length, byRead: plan.byRead, byAge: plan.byAge };
  }

  /**
   * The two flags of every stored article, in one pass.
   *
   * Device sync asks a question about the whole library at once — which marks
   * have changed since the last agreement — and answering it a page at a time
   * would mean reading the same column once per page of a library that is
   * thousands of rows. Nothing else here needs every row's flags, so this is the
   * only query that returns them without the articles around them.
   */
  async entryFlags(): Promise<Pick<EntryRow, "key" | "read" | "starred" | "stored_at">[]> {
    return (await this.db.all<EntryRow>("entries"))
      // A superseded row's marks have already moved to the row that replaced
      // it, and carrying both would put two records for one article in the
      // document.
      .filter((row) => (row.superseded_by ?? null) === null)
      .map((row) => ({
        key: row.key,
        read: row.read,
        starred: row.starred,
        stored_at: row.stored_at,
      }));
  }

  /**
   * Unread totals per feed, in one pass.
   *
   * Also the newest stored article in each feed, which the counts endpoint
   * reports alongside the number and the sidebar uses to order by recency.
   */
  async counts(): Promise<FeedCount[]> {
    const counts = new Map<string, FeedCount>();
    for (const row of await this.db.all<EntryRow>("entries")) {
      // A superseded row is not an unread article, and counting it would make
      // the sidebar disagree with the list that hides it.
      if ((row.superseded_by ?? null) !== null) continue;
      const current = counts.get(row.feed) ?? {
        feedUrl: row.feed,
        count: 0,
        newestPublished: null,
      };
      if (row.read !== 1) current.count += 1;
      if (current.newestPublished === null || row.published > current.newestPublished) {
        current.newestPublished = row.published;
      }
      counts.set(row.feed, current);
    }
    return [...counts.values()];
  }

  /* -------------------------------------------------------------------------
   * Extraction results
   * ----------------------------------------------------------------------- */

  /**
   * Records what fetching the article's own page came to.
   *
   * A failure is stored as deliberately as a success: the app can then say it
   * tried, when, and why not, instead of silently re-fetching the same stubborn
   * page every time the post is opened.
   *
   * A success is a kept body: it carries the headline, the byline and the length
   * the pane's `chooseBody` weighs, so the row can answer for the post on its own
   * after a restart. `bytes` is the UTF-8 size of the body — what the device
   * actually spends, not a character count that under-reports every accented
   * line — and `used_at` starts at the same moment: a body nobody has read yet is
   * the newest thing in the library, not the oldest.
   */
  async saveExtraction(input: ExtractionInput): Promise<ExtractionSaved> {
    const error = input.error?.trim() ?? "";
    if (input.html === null && error === "") {
      throw new LocalStorageError(
        `Nothing to record for ${input.itemId}: an extraction needs a body or a reason it failed`,
      );
    }

    const previous = await this.bytesOf(input.itemId);
    const at = seconds();
    const row: ExtractionRow = {
      key: input.itemId,
      status: input.html === null ? "failed" : "ok",
      html: input.html,
      error: error === "" ? null : error,
      extracted_at: at,
      title: input.title ?? null,
      byline: input.byline ?? null,
      text_length: input.textLength ?? null,
      bytes: input.html === null ? 0 : byteLength(input.html),
      used_at: input.html === null ? null : at,
    };
    await this.db.write([{ type: "put", table: "extractions", row }]);
    const bytes = row.bytes ?? 0;
    return { bytes, delta: bytes - previous, added: previous === 0 && bytes > 0 };
  }

  /** A remembered failure, in one call. */
  async recordExtractionFailure(itemId: string, reason: string): Promise<void> {
    await this.saveExtraction({ itemId, html: null, error: reason });
  }

  async extraction(itemId: string): Promise<ExtractionRow | null> {
    return this.db.get<ExtractionRow>("extractions", itemId);
  }

  /* -------------------------------------------------------------------------
   * Kept bodies, and the budget they live under
   * ----------------------------------------------------------------------- */

  /**
   * Notes that a kept body was just read.
   *
   * Least-recently-used is only true if reading counts, and reading is exactly
   * what a stored body is for: a post opened every morning must outlive a post
   * fetched once in March. The whole row is written because the seam has no way
   * to update one column — a body is a few kilobytes and an open costs one
   * write, which is nothing against the request it saves.
   *
   * Silently does nothing for a post with no stored body: a touch is a fact
   * about a row, never a reason to create one.
   */
  async touchExtraction(itemId: string, at: number = seconds()): Promise<void> {
    const row = await this.db.get<ExtractionRow>("extractions", itemId);
    if (row === null || row.status !== "ok" || row.html === null) return;
    await this.db.write([
      { type: "put", table: "extractions", row: { ...row, used_at: at } },
    ]);
  }

  /**
   * Every kept body, as the budget sees it: size and last use, no text.
   *
   * The row still carries its `html`, because the seam has no column projection —
   * so this is the expensive read of the pair and callers should hold the answer
   * rather than ask often. `bodyUsage()` is the cheap question.
   */
  async bodies(): Promise<BodyRecord[]> {
    const rows = await this.db.all<ExtractionRow>("extractions");
    const kept: BodyRecord[] = [];
    for (const row of rows) {
      if (row.status !== "ok" || row.html === null) continue;
      kept.push({
        itemId: row.key,
        bytes: row.bytes ?? byteLength(row.html),
        usedAt: row.used_at ?? row.extracted_at,
        storedAt: row.extracted_at,
      });
    }
    return kept;
  }

  /** How many bodies are kept, and what they cost. */
  async bodyUsage(): Promise<BodyUsage> {
    const kept = await this.bodies();
    let bytes = 0;
    for (const body of kept) bytes += body.bytes;
    return { count: kept.length, bytes };
  }

  /**
   * Deletes bodies past the age limit and then enough to get back under the
   * byte ceiling.
   *
   * `before` is a cutoff in seconds (`extracted_at`): a kept body fetched at or
   * before then is cleared even when there is plenty of room, which is the
   * optional age the reader chooses. `keep` is what must survive either pass —
   * the posts a pane is drawing right now, and the one just written — and when
   * honouring it leaves the library over the limit, the answer says `overLimit`
   * rather than deleting the article on screen.
   *
   * Only `extractions` rows go: a body is a copy, and deleting one never touches
   * the subscription, the post or the fact that it was read.
   */
  async pruneBodies(
    limitBytes: number,
    options: { keep?: Iterable<string>; before?: number } = {},
  ): Promise<BodyPruned> {
    const kept = await this.bodies();
    const old = new Set(
      options.before === undefined
        ? []
        : planBodyAge(kept, {
            beforeSeconds: options.before,
            ...(options.keep === undefined ? {} : { keep: options.keep }),
          }),
    );
    const survivors = kept.filter((body) => !old.has(body.itemId));
    const plan = planBodyEviction(survivors, {
      limitBytes,
      keep: options.keep,
    });
    const drop = [...old, ...plan.drop];
    if (drop.length > 0) {
      await this.db.write(
        drop.map((key) => ({ type: "delete" as const, table: "extractions" as const, key })),
      );
    }
    let initial = 0;
    for (const body of kept) initial += Math.max(0, body.bytes);
    const dropped = new Set(drop);
    const remaining = kept
      .filter((body) => !dropped.has(body.itemId))
      .reduce((sum, body) => sum + Math.max(0, body.bytes), 0);
    return {
      dropped: drop.length,
      byAge: old.size,
      freed: initial - remaining,
      count: kept.length - drop.length,
      bytes: remaining,
      overLimit: remaining > Math.max(0, limitBytes),
    };
  }

  /** What one stored body costs, or 0 when there is none. */
  private async bytesOf(itemId: string): Promise<number> {
    const row = await this.db.get<ExtractionRow>("extractions", itemId);
    if (row === null || row.status !== "ok" || row.html === null) return 0;
    return row.bytes ?? byteLength(row.html);
  }

  /* -------------------------------------------------------------------------
   * Kept pictures, and the budget they live under
   * ----------------------------------------------------------------------- */

  /**
   * Records a picture this device fetched, and what it cost.
   *
   * Two rows in one transaction: the metadata the budget reads, and the bytes it
   * never needs. A write that left the metadata without the bytes would be a
   * picture the cache promises and cannot draw, so they land together or not at
   * all.
   *
   * `bytes` is the UTF-8 size of the base64 payload — the disk this device spends
   * on the picture, which is about a third more than the file itself. `used_at`
   * starts at the same moment as `fetched_at`: a picture just fetched is the
   * newest thing held, not the oldest.
   */
  async saveImage(input: ImageInput): Promise<ImageSaved> {
    if (input.data === "") {
      throw new LocalStorageError(`Nothing to keep for ${input.key}: a picture needs bytes`);
    }
    const previous = await this.imageBytes(input.key);
    const at = seconds();
    const bytes = byteLength(input.data);
    const row: ImageRow = {
      key: input.key,
      url: input.url,
      variant: input.variant,
      mime: input.mime,
      width: input.width,
      height: input.height,
      bytes,
      fetched_at: at,
      used_at: at,
    };
    await this.db.write([
      { type: "put", table: "images", row },
      { type: "put", table: "image_data", row: { key: input.key, data: input.data } },
    ]);
    return { bytes, delta: bytes - previous, added: previous === 0 && bytes > 0 };
  }

  /**
   * One kept picture, row and bytes together.
   *
   * A row whose payload has gone (a library written by a version that kept the
   * metadata and not the bytes) is a miss rather than half a picture: the cache
   * then fetches it again, which is exactly what it does when nothing is kept.
   */
  async keptImage(key: string): Promise<KeptImage | null> {
    const row = await this.db.get<ImageRow>("images", key);
    if (row === null) return null;
    const data = await this.db.get<ImageDataRow>("image_data", key);
    if (data === null || data.data === "") return null;
    return {
      url: row.url,
      variant: row.variant,
      mime: row.mime ?? "",
      width: row.width ?? 0,
      height: row.height ?? 0,
      bytes: row.bytes,
      data: data.data,
    };
  }

  /**
   * Notes that a kept picture was just drawn.
   *
   * Least-recently-used is only true if drawing counts: a thumbnail a reader
   * scrolls past every morning must outlive one fetched once in March. Does
   * nothing for a key with no picture — a touch is a fact about a row, never a
   * reason to create one.
   */
  async touchImage(key: string, at: number = seconds()): Promise<void> {
    const row = await this.db.get<ImageRow>("images", key);
    if (row === null) return;
    await this.db.write([{ type: "put", table: "images", row: { ...row, used_at: at } }]);
  }

  /**
   * Every kept picture, as the budget sees it: size and last use, no bytes.
   *
   * This is the cheap half of the pair — `images` holds no payload, so the pass
   * that decides what to delete never reads a megabyte of base64 to count it.
   */
  async pictures(): Promise<PictureRecord[]> {
    const rows = await this.db.all<ImageRow>("images");
    const kept: PictureRecord[] = [];
    for (const row of rows) {
      kept.push({
        key: row.key,
        bytes: row.bytes,
        usedAt: row.used_at ?? row.fetched_at,
        storedAt: row.fetched_at,
      });
    }
    return kept;
  }

  /** How many pictures are kept, and what they cost. */
  async imageUsage(): Promise<PictureUsage> {
    const kept = await this.pictures();
    let bytes = 0;
    for (const picture of kept) bytes += picture.bytes;
    return { count: kept.length, bytes };
  }

  /**
   * Deletes pictures until the library is back under `limitBytes`.
   *
   * Least recently drawn first, and only as many as the ceiling needs. `keep` is
   * what must survive this pass — the pictures a pane is drawing right now, and
   * the one just written — and when honouring it leaves the library over the
   * limit the answer says `overLimit` rather than taking the picture on screen.
   *
   * Both rows go for every key: a metadata row without its bytes is a picture the
   * cache would promise and fail to draw. Nothing else is touched — a picture is
   * a copy, and deleting one never changes a feed, a post or a read mark.
   */
  async pruneImages(
    limitBytes: number,
    options: { keep?: Iterable<string> } = {},
  ): Promise<PicturePruned> {
    const kept = await this.pictures();
    const plan = planPictureEviction(kept, { limitBytes, keep: options.keep });
    if (plan.drop.length > 0) {
      const operations: WriteOperation[] = [];
      for (const key of plan.drop) {
        operations.push({ type: "delete", table: "images", key });
        operations.push({ type: "delete", table: "image_data", key });
      }
      await this.db.write(operations);
    }
    return {
      dropped: plan.drop.length,
      freed: plan.freed,
      count: kept.length - plan.drop.length,
      bytes: plan.remaining,
      overLimit: plan.overLimit,
      keys: [...plan.drop],
    };
  }

  /** What one stored picture costs, or 0 when there is none. */
  private async imageBytes(key: string): Promise<number> {
    const row = await this.db.get<ImageRow>("images", key);
    return row === null ? 0 : row.bytes;
  }

  /* -------------------------------------------------------------------------
   * Reading position
   * ----------------------------------------------------------------------- */

  /**
   * Remembers where the reader had got to in a stream.
   *
   * The offset is clamped rather than refused: a scroll position can overshoot
   * when the last pane shrinks under it, and that is not a reason to lose the
   * place. A value that is not a number at all is a different thing — a bug —
   * and is reported.
   */
  async savePosition(streamId: string, position: { itemId: string; offset: number }): Promise<void> {
    if (!Number.isFinite(position.offset)) {
      throw new LocalStorageError(
        `Cannot remember where ${streamId} was scrolled to: ${String(position.offset)} is not a position`,
      );
    }

    const row: PositionRow = {
      key: streamId,
      item_id: position.itemId,
      offset: Math.min(1, Math.max(0, position.offset)),
      updated_at: seconds(),
    };
    await this.db.write([{ type: "put", table: "positions", row }]);
  }

  async position(streamId: string): Promise<ReadingPosition | null> {
    const row = await this.db.get<PositionRow>("positions", streamId);
    return row === null
      ? null
      : { itemId: row.item_id, offset: row.offset, updatedAt: row.updated_at };
  }

  async close(): Promise<void> {
    await this.db.close();
  }
}
