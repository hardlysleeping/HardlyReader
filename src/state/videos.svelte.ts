/**
 * Videos: the sidebar's row, and the posts Pane 2 draws.
 *
 * One posts list of video posts across all visible feeds, mirroring Buzz's
 * shape: the same recent window (500 items), filtered to direct clips through
 * `videoOf`, and temporary UI state that never moves `reader.activeStream` and
 * is never saved.
 */

import type { StreamItem } from "../api/freshrss";
import { READING_LIST } from "../api/freshrss";
import { VIDEO_MAX_ITEMS, videoOf } from "../lib/video";
import { reader } from "./reader.svelte";

/** A window older than this is refetched when Videos is looked at again. */
const STALE_MS = 5 * 60 * 1000;

export class VideosState {
  /** True while Pane 2 draws posts with direct video. */
  active = $state(false);
  items = $state<StreamItem[]>([]);
  loading = $state(false);
  error = $state<string | null>(null);

  #loadedAt = 0;
  /** A load that has been superseded must not paint. */
  #generation = 0;
  #abort: AbortController | null = null;

  /** How many video posts are in the window, for the sidebar's row. */
  get count(): number {
    return this.items.length;
  }

  /** Open Videos and load the window. */
  async open(): Promise<void> {
    this.active = true;
    await this.#reload();
  }

  /** Shut Videos. Nothing else to undo. */
  close(): void {
    this.#abort?.abort();
    this.#abort = null;
    this.#generation += 1;
    this.active = false;
    this.items = [];
    this.loading = false;
    this.error = null;
  }

  /** A sync landed: reload if the window is stale. */
  refreshIfStale(at: number = Date.now()): void {
    if (!this.active) return;
    if (this.#loadedAt !== 0 && at - this.#loadedAt < STALE_MS) return;
    void this.#reload();
  }

  async #reload(): Promise<void> {
    const generation = ++this.#generation;
    this.#abort?.abort();
    const abort = new AbortController();
    this.#abort = abort;
    this.loading = true;
    this.error = null;
    try {
      const items = await reader.recentItems(READING_LIST, VIDEO_MAX_ITEMS, {
        signal: abort.signal,
      });
      if (generation !== this.#generation) return;
      const visible = this.#visibleFeedIds();
      this.items = items.filter((item) => {
        const id = item.origin?.streamId;
        return id !== undefined && visible.has(id) && videoOf(item) !== null;
      });
      this.#loadedAt = Date.now();
    } catch (failure) {
      if (generation !== this.#generation) return;
      this.error = failure instanceof Error ? failure.message : "Videos could not be loaded";
      this.items = [];
    } finally {
      if (generation === this.#generation) this.loading = false;
    }
  }

  /** Every feed id the sidebar is showing: hidden and locked categories are out. */
  #visibleFeedIds(): Set<string> {
    const ids = new Set<string>();
    for (const group of reader.categories) {
      for (const feed of group.feeds) ids.add(feed.id);
    }
    return ids;
  }
}

export const videos = new VideosState();
