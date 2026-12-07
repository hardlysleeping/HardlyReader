/**
 * Removing a feed or a category, and getting it back.
 *
 * Removing is **hiding now, unsubscribing later**. Pressing remove takes the row
 * out of the sidebar and writes one record here; nothing is sent to the server,
 * so the subscription — and with it the feed's posts and read state — survives
 * the window. Restore drops the record and the row reappears exactly as it was.
 * Delete for good, or the window running out, sends the unsubscribe and only
 * then drops the record.
 *
 * The alternative was tried on paper and refused: unsubscribe first, then
 * "restore" by re-subscribing. Both backends throw the entries away with the
 * subscription, so a restore that way hands back a feed with its whole history
 * unread. A restore that silently loses history is worse than no restore, so the
 * thirty days are paid for by a feed still being crawled.
 *
 * Nothing here touches a store, a server or a DOM: records in, records out, so
 * the unit harness can hold the window and the wording to their rules.
 */

/** Thirty days. Long enough to notice, short enough that nothing rots. */
export const REMOVAL_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * How many records one account may keep.
 *
 * A record is small, but it travels in the account's preferences, and that
 * document is written whole on every change. Sixty-four is far more than a
 * reader accumulates in a month of clicking; the oldest goes first.
 */
export const MAX_REMOVED = 64;

export type RemovedKind = "feed" | "category";

export interface RemovedEntry {
  kind: RemovedKind;
  /** The stream id for a feed, the label for a category. */
  id: string;
  title: string;
  /** A feed's own address and mark, so the restore list can draw a row. */
  url?: string;
  iconUrl?: string;
  /** The label it was filed under, so a restore puts it back there. */
  folder?: string;
  /**
   * For a category: the feeds that were inside it, space-separated.
   *
   * Ids never contain a space, and a space is the one separator that keeps this
   * a *string*. The account's preferences carry four levels of nesting, and a
   * record already sits at the third; an array of ids at the fourth is dropped
   * by that bound, which would erase the whole record rather than one field.
   */
  feeds?: string;
  /**
   * A category's answer to "what happens to its feeds".
   *
   * `unfile` leaves them subscribed and moves them to Uncategorized; `remove`
   * unsubscribes them. Absent on a feed record, whose fate is its own.
   */
  fate?: "unfile" | "remove";
  /** When the row left the sidebar, ms. Drives the thirty days. */
  removedAt: number;
  /** Set once the server has been told, so a second device never re-sends. */
  sentAt?: number;
}

const KINDS: readonly string[] = ["feed", "category"];

function text(value: unknown, max = 512): string | null {
  return typeof value === "string" && value !== "" && value.length <= max ? value : null;
}

function stamp(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.round(value) : null;
}

/** The key a record is filed under: one feed and one category per id. */
export function removalKey(entry: RemovedEntry): string {
  return `${entry.kind}:${entry.id}`;
}

/**
 * Whatever a stored document held, as records this build can draw.
 *
 * One unreadable field costs that field, never the record — a restore that has
 * lost a title still has the id, and the id is what the sidebar needs. Only a
 * record with no id or no date is dropped, because those two are the ones that
 * decide *what* comes back and *whether* it is still waiting.
 */
export function parseRemoved(raw: unknown): RemovedEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: RemovedEntry[] = [];
  for (const value of raw) {
    if (typeof value !== "object" || value === null || Array.isArray(value)) continue;
    const entry = value as Record<string, unknown>;
    const kind = text(entry.kind);
    const id = text(entry.id);
    const removedAt = stamp(entry.removedAt);
    if (kind === null || !KINDS.includes(kind) || id === null || removedAt === null) continue;
    const record: RemovedEntry = {
      kind: kind as RemovedKind,
      id,
      title: text(entry.title) ?? id,
      removedAt,
    };
    const url = text(entry.url, 2048);
    if (url !== null) record.url = url;
    const iconUrl = text(entry.iconUrl, 2048);
    if (iconUrl !== null) record.iconUrl = iconUrl;
    const folder = text(entry.folder);
    if (folder !== null) record.folder = folder;
    const feeds = text(entry.feeds, 2048);
    if (feeds !== null) record.feeds = feeds;
    if (entry.fate === "unfile" || entry.fate === "remove") record.fate = entry.fate;
    const sentAt = stamp(entry.sentAt);
    if (sentAt !== null && sentAt >= removedAt) record.sentAt = sentAt;
    if (out.some((known) => removalKey(known) === removalKey(record))) continue;
    out.push(record);
    if (out.length >= MAX_REMOVED) break;
  }
  return out;
}

/** The list with one record added, newest first, capped. */
export function addRemoval(list: RemovedEntry[], entry: RemovedEntry): RemovedEntry[] {
  const key = removalKey(entry);
  return [entry, ...list.filter((known) => removalKey(known) !== key)].slice(0, MAX_REMOVED);
}

/** The list without one record. */
export function withoutRemoval(list: RemovedEntry[], kind: RemovedKind, id: string): RemovedEntry[] {
  const key = `${kind}:${id}`;
  return list.filter((known) => removalKey(known) !== key);
}

/** One record, or null. */
export function findRemoval(list: RemovedEntry[], kind: RemovedKind, id: string): RemovedEntry | null {
  const key = `${kind}:${id}`;
  return list.find((known) => removalKey(known) === key) ?? null;
}

/** The feed ids a category record kept, in the order they were filed. */
export function feedsOf(entry: RemovedEntry): string[] {
  if (entry.feeds === undefined) return [];
  return entry.feeds.split(" ").filter((id) => id !== "");
}

/** Every feed id currently hidden. */
export function hiddenFeedIds(list: RemovedEntry[]): Set<string> {
  const out = new Set<string>();
  for (const entry of list) {
    if (entry.kind === "feed") out.add(entry.id);
    else for (const id of feedsOf(entry)) out.add(id);
  }
  return out;
}

/** Every category label currently hidden. */
export function hiddenCategoryLabels(list: RemovedEntry[]): Set<string> {
  const out = new Set<string>();
  for (const entry of list) if (entry.kind === "category") out.add(entry.id);
  return out;
}

/** Whether the window has run out and nothing has been sent for this record. */
export function isDue(entry: RemovedEntry, now: number): boolean {
  return entry.sentAt === undefined && now - entry.removedAt >= REMOVAL_WINDOW_MS;
}

/** The records whose window has run out. */
export function dueRemovals(list: RemovedEntry[], now: number): RemovedEntry[] {
  return list.filter((entry) => isDue(entry, now));
}

/** Whole days the record has been waiting; 0 on the day it was made. */
export function daysWaiting(entry: RemovedEntry, now: number): number {
  return Math.max(0, Math.floor((now - entry.removedAt) / DAY_MS));
}

/** Whole days left before the unsubscribe is sent; 0 on the last day. */
export function daysLeft(entry: RemovedEntry, now: number): number {
  return Math.max(0, Math.ceil(REMOVAL_WINDOW_MS / DAY_MS) - daysWaiting(entry, now));
}

/** "Removed today", "Removed yesterday", "Removed 12 days ago". */
export function removedAgo(entry: RemovedEntry, now: number): string {
  const days = daysWaiting(entry, now);
  if (days === 0) return "Removed today";
  if (days === 1) return "Removed yesterday";
  return `Removed ${days} days ago`;
}

/**
 * How long is left, in the words the row uses.
 *
 * Said as days left rather than as a date: a date asks the reader to do
 * arithmetic, and the thing they want to know is "have I got time".
 */
export function removalExpiry(entry: RemovedEntry, now: number): string {
  const left = daysLeft(entry, now);
  if (left === 0) return "Removed for good today";
  if (left === 1) return "1 day left";
  return `${left} days left`;
}

/** The one line under a record's name. */
export function describeRemoval(entry: RemovedEntry, now: number): string {
  if (entry.sentAt !== undefined) return "Removed from the server";
  return `${removedAgo(entry, now)} · ${removalExpiry(entry, now)}`;
}

/** "1 feed" / "12 feeds", for the labels that offer to act on a count. */
export function feedCountWords(count: number): string {
  return count === 1 ? "1 feed" : `${count} feeds`;
}