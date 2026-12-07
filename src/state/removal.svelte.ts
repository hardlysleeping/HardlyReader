/**
 * The reader's removals: what is waiting to be forgotten, for one account.
 *
 * One record per removed feed or category, keyed by the account like every other
 * account-owned fact (see `lib/account-key`). The record travels with the
 * account's preferences (`removed` in `prefs-sync`), so a feed removed on the
 * phone is gone from the desk's sidebar too — and a record made on a library
 * that lives on this device stays here, because there is no other device to
 * tell.
 *
 * Nothing here sends anything. The store hides and remembers; `reader` decides
 * when the unsubscribe goes out and calls back when it has.
 */

import { readAccountValue, writeAccountValue, type AccountIdentity } from "../lib/account-key";
import {
  addRemoval,
  hiddenCategoryLabels,
  hiddenFeedIds,
  parseRemoved,
  removalKey,
  withoutRemoval,
  dueRemovals,
  type RemovedEntry,
  type RemovedKind,
} from "../lib/removal";

const BASE = "hardlyreader.removed.v1";

/** The stored form: one array, so the account's document stays one key deep. */
function wire(records: RemovedEntry[]): Record<string, unknown> {
  return { records: records.map((entry) => ({ ...entry })) };
}

export class RemovalState {
  /** Newest first. */
  records = $state<RemovedEntry[]>([]);

  /** Which account's records are loaded. Not reactive: it only guards a reload. */
  #scopeKey: string | null = null;

  #scope: AccountIdentity | null = null;

  /**
   * Point the store at one account.
   *
   * Called from `reader.start()`, which is where the account becomes known. A
   * device with no account (a library that has not been opened yet) keeps an
   * empty list rather than the previous account's.
   */
  setScope(scope: AccountIdentity | null): void {
    const key = scope === null ? null : `${scope.serverUrl}|${scope.email}`;
    if (key === this.#scopeKey) return;
    this.#scopeKey = key;
    this.#scope = scope;
    this.records = this.#read();
  }

  /** Whether a row is currently hidden by a record. */
  hides(kind: RemovedKind, id: string): boolean {
    return this.records.some((entry) => removalKey(entry) === `${kind}:${id}`);
  }

  /** Every feed id hidden right now, directly or through a removed category. */
  get feedIds(): Set<string> {
    return hiddenFeedIds(this.records);
  }

  /** Every category label hidden right now. */
  get categoryLabels(): Set<string> {
    return hiddenCategoryLabels(this.records);
  }

  /** The records whose thirty days are up and that nothing has sent for yet. */
  due(now = Date.now()): RemovedEntry[] {
    return dueRemovals(this.records, now);
  }

  /** Remember a removal. Replacing an existing record for the same row. */
  add(entry: RemovedEntry): void {
    this.records = addRemoval(this.records, entry);
    this.#write();
  }

  /** Drop a record: the row comes back, because nothing ever left. */
  forget(kind: RemovedKind, id: string): RemovedEntry | null {
    const gone = this.records.find((entry) => removalKey(entry) === `${kind}:${id}`) ?? null;
    if (gone === null) return null;
    this.records = withoutRemoval(this.records, kind, id);
    this.#write();
    return gone;
  }

  /** The `removed` namespace value. */
  snapshot(): Record<string, unknown> {
    return wire(this.records);
  }

  /**
   * Take the account's records.
   *
   * A value with no `records` array leaves this device alone: an older client
   * that has never heard of the namespace must not erase a removal by writing
   * nothing. An empty array *is* a value — the other device restored everything —
   * and is adopted as such.
   */
  adopt(value: Record<string, unknown>): void {
    if (!Array.isArray(value.records)) return;
    this.records = parseRemoved(value.records);
    this.#write();
  }

  #read(): RemovedEntry[] {
    if (this.#scope === null || typeof localStorage === "undefined") return [];
    try {
      const raw = readAccountValue(localStorage, BASE, this.#scope);
      if (raw === null) return [];
      const parsed: unknown = JSON.parse(raw);
      return parseRemoved(parsed);
    } catch {
      return [];
    }
  }

  #write(): void {
    if (this.#scope === null || typeof localStorage === "undefined") return;
    try {
      writeAccountValue(localStorage, BASE, this.#scope, JSON.stringify(wire(this.records)));
    } catch {
      // Storage full or blocked: the records still hold for this session, and
      // the account's copy is the durable one.
    }
  }
}

export const removal = new RemovalState();