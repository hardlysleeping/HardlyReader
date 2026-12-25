/**
 * What the library on this device forgets, and when.
 *
 * Saved text has a ceiling (`state/bodies.svelte.ts`); the posts themselves are
 * the index the list reads from. This singleton is the reader's answer for the
 * index: whether a post is forgotten once it has been marked read, and whether
 * posts older than a number of days are forgotten. Both are off by default —
 * a fresh device keeps everything — and both are stored as one plain device key
 * (`hardlyreader.retention.v1`, read and written by `lib/retention.ts`).
 *
 * The pass runs in three places: after a feed refresh (`LocalBackend.fetchNew`),
 * when the reader changes a choice here, and when a library is bound at launch.
 * It never touches a star, never touches superseded rows, and remembers each
 * post it forgot so the next poll cannot bring it back as new.
 */
import type { ReaderProfile } from "../api/profile";
import type { LocalStore } from "../api/local/store";
import {
  ageDaysWords,
  isRetentionDays,
  readEntryRetention,
  writeEntryRetention,
} from "../lib/retention";

/** Whether Settings draws the library-retention rows: only for a device library. */
export function showsLibraryRetention(profile: ReaderProfile | null): boolean {
  return profile !== null && profile.kind === "local";
}

export class RetentionState {
  /** Forget a post once it has been marked read. Off by default. */
  dropRead = $state(false);

  /** Forget posts older than this many days; 0 keeps everything. */
  maxAgeDays = $state(0);

  /** One line after a pass cleared something. */
  note = $state<string | null>(null);

  private library = $state.raw<LocalStore | null>(null);

  /** What a pane is drawing right now; supplied by the view that binds. */
  private onScreen: () => Iterable<string> = () => [];

  /** Read the stored choice; safe with no storage (a server render, Node). */
  load(): void {
    const policy = readEntryRetention();
    this.dropRead = policy.dropRead;
    this.maxAgeDays = policy.maxAgeDays;
  }

  /** Point the pass at a library, or detach it for a server's library. */
  bind(store: LocalStore | null, onScreen: () => Iterable<string> = () => []): void {
    this.library = store;
    this.onScreen = onScreen;
    this.note = null;
    if (store !== null) void this.apply();
  }

  setDropRead(value: boolean): void {
    const next = value === true;
    if (this.dropRead === next) return;
    this.dropRead = next;
    this.note = null;
    this.save();
    void this.apply();
  }

  setMaxAgeDays(days: number): void {
    if (!isRetentionDays(days) || this.maxAgeDays === days) return;
    this.maxAgeDays = days;
    this.note = null;
    this.save();
    void this.apply();
  }

  /** Run the policy once against the open library. */
  async apply(): Promise<void> {
    const library = this.library;
    if (library === null) return;
    if (!this.dropRead && this.maxAgeDays <= 0) return;
    try {
      const result = await library.pruneEntries({
        dropRead: this.dropRead,
        maxAgeDays: this.maxAgeDays,
        keep: this.onScreen(),
      });
      if (result.dropped === 0) return;
      const what = result.dropped === 1 ? "1 old post" : `${result.dropped} old posts`;
      const why =
        result.byAge > 0 && this.maxAgeDays > 0
          ? `older than ${ageDaysWords(this.maxAgeDays, "the age limit")} or already read`
          : "already marked read";
      this.note = `Forgot ${what} — ${why}.`;
    } catch {
      // Maintenance is best effort; a store that cannot answer leaves the
      // library exactly as it was, and the next refresh tries again.
    }
  }

  private save(): void {
    writeEntryRetention({ dropRead: this.dropRead, maxAgeDays: this.maxAgeDays });
  }
}

export const retention = new RetentionState();
