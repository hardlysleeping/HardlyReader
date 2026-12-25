/**
 * What this device keeps of its library, and when it lets go.
 *
 * Two different things are kept on a device, and they have separate answers:
 *
 * - **The stored posts** (`entries`) are the local library's index. A poll
 *   writes what a feed says, and the list reads it back without a server. By
 *   default nothing is ever cleared; a reader may ask for posts once read to be
 *   forgotten, for posts older than a number of days to be forgotten, or both.
 * - **Saved text** (`extractions`) is the full article a device fetched and
 *   kept beside the post. Its space ceiling is enforced by `lib/bodies.ts`; this
 *   file adds the optional age at which a copy is cleared even when there is
 *   plenty of room.
 *
 * The policy only: no store, no network, no clock. A clock is passed in, which
 * is what lets the suite pin "now" and argue with the boundary.
 */

/** One day, in the seconds every stamp in the store uses. */
export const DAY_SECONDS = 86_400;

/**
 * The ages the settings offer, in days. Zero means keep everything — the
 * default — and is one of the choices rather than an absence of one so the
 * panel's row is a decision the reader can see and change back.
 */
export const AGE_CHOICES_DAYS: readonly number[] = [0, 7, 30, 90, 365];

export function isRetentionDays(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && AGE_CHOICES_DAYS.includes(value);
}

/** "Never", "7 days", "1 year" — the words a row prints for an age. */
export function ageDaysWords(days: number, zero = "Never"): string {
  if (days === 0) return zero;
  if (days === 1) return "1 day";
  if (days === 365) return "1 year";
  return `${days} days`;
}

/* ---------------------------------------------------------------------------
 * Stored posts
 * ------------------------------------------------------------------------- */

export interface EntryRetentionPolicy {
  /** Forget a post once it has been marked read. Off by default. */
  dropRead: boolean;
  /** Forget posts older than this many days; 0 (the default) keeps everything. */
  maxAgeDays: number;
}

export const ENTRY_RETENTION_DEFAULT: EntryRetentionPolicy = {
  dropRead: false,
  maxAgeDays: 0,
};

export const ENTRY_RETENTION_KEY = "hardlyreader.retention.v1";

export function parseEntryRetention(value: unknown): EntryRetentionPolicy {
  const raw =
    value !== null && typeof value === "object" ? (value as Record<string, unknown>) : {};
  return {
    dropRead: raw.dropRead === true,
    maxAgeDays: isRetentionDays(raw.maxAgeDays) ? raw.maxAgeDays : ENTRY_RETENTION_DEFAULT.maxAgeDays,
  };
}

/** The stored choice, or the default when nothing usable is saved. */
export function readEntryRetention(): EntryRetentionPolicy {
  if (typeof localStorage === "undefined") return { ...ENTRY_RETENTION_DEFAULT };
  try {
    const raw = localStorage.getItem(ENTRY_RETENTION_KEY);
    if (raw === null) return { ...ENTRY_RETENTION_DEFAULT };
    return parseEntryRetention(JSON.parse(raw));
  } catch {
    return { ...ENTRY_RETENTION_DEFAULT };
  }
}

export function writeEntryRetention(policy: EntryRetentionPolicy): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(
      ENTRY_RETENTION_KEY,
      JSON.stringify({
        dropRead: policy.dropRead === true,
        maxAgeDays: isRetentionDays(policy.maxAgeDays) ? policy.maxAgeDays : 0,
      }),
    );
  } catch {
    // Best effort: the choice still applies for this session.
  }
}

/** One stored post, as the policy sees it. */
export interface EntryRetentionRecord {
  readonly itemId: string;
  readonly read: boolean;
  readonly starred: boolean;
  /** A row a feed re-issued under a new id is history, not a post to clear. */
  readonly superseded: boolean;
  /** Seconds. */
  readonly published: number;
  /** Seconds. */
  readonly storedAt: number;
}

export interface EntryRetentionOptions {
  readonly dropRead: boolean;
  readonly maxAgeDays: number;
  readonly nowSeconds: number;
  /** Posts a pane is showing or an article is open on: never cleared. */
  readonly keep?: Iterable<string>;
}

export interface EntryRetentionPlan {
  readonly drop: readonly string[];
  readonly byRead: number;
  readonly byAge: number;
}

/**
 * Which stored posts to forget.
 *
 * Three protections, in order of how obviously they must hold:
 *
 * - **A starred post is kept.** A star is the reader saying "keep this"; a
 *   retention setting that deleted it would be the one row nobody expects to
 *   lose.
 * - **A superseded row is kept.** It is not the article — it is the id the feed
 *   used to give it, and its body and marks already followed the live row.
 * - **What is open stays.** A post a pane is drawing is not cleared mid-sentence.
 *
 * Age is measured from the post's publication date, falling back to the day this
 * device first stored it when the feed had no date. That is what "older than 30
 * days" means to a reader: the post is old, not merely stored a while ago.
 */
export function planEntryRetention(
  records: readonly EntryRetentionRecord[],
  options: EntryRetentionOptions,
): EntryRetentionPlan {
  const safe = new Set(options.keep ?? []);
  const maxAgeSeconds = Math.max(0, options.maxAgeDays) * DAY_SECONDS;
  const cutoff = options.nowSeconds - maxAgeSeconds;
  const drop: string[] = [];
  let byRead = 0;
  let byAge = 0;

  for (const record of records) {
    if (record.starred || record.superseded) continue;
    if (safe.has(record.itemId)) continue;
    if (options.dropRead && record.read) {
      drop.push(record.itemId);
      byRead += 1;
      continue;
    }
    if (maxAgeSeconds > 0) {
      const stamp = record.published > 0 ? record.published : record.storedAt;
      if (stamp <= cutoff) {
        drop.push(record.itemId);
        byAge += 1;
      }
    }
  }

  return { drop, byRead, byAge };
}

/* ---------------------------------------------------------------------------
 * Saved text
 * ------------------------------------------------------------------------- */

/** Records for the age pass: the id and when the copy was fetched. */
export interface BodyAgeRecord {
  readonly itemId: string;
  readonly storedAt: number;
}

/**
 * Which saved bodies are past their age.
 *
 * Measured from when the copy was fetched (`extracted_at`), which is what the
 * age of a cached article is; a body read again recently is still a copy from
 * its original fetch. `keep` — the article a pane is drawing — always survives.
 */
export function planBodyAge(
  records: readonly BodyAgeRecord[],
  options: { beforeSeconds: number; keep?: Iterable<string> },
): string[] {
  if (!Number.isFinite(options.beforeSeconds)) return [];
  const safe = new Set(options.keep ?? []);
  const drop: string[] = [];
  for (const record of records) {
    if (safe.has(record.itemId)) continue;
    if (record.storedAt <= options.beforeSeconds) drop.push(record.itemId);
  }
  return drop;
}
