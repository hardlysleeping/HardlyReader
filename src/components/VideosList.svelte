<script lang="ts">
/**
 * Video posts, in the posts pane.
 *
 * One row per post carrying a direct clip, across every visible feed: poster (or
 * a play glyph when the feed gave none), headline, feed and age. Pressing a row
 * selects that post in the reader; on a phone it also advances to the article.
 */

import type { StreamItem } from "../api/freshrss";
import { relativeTime } from "../lib/format";
import { videoOf } from "../lib/video";
import { layout } from "../state/layout.svelte";
import { mobileNav } from "../state/mobile-nav.svelte";
import { reader } from "../state/reader.svelte";
import { videos } from "../state/videos.svelte";

function open(item: StreamItem): void {
  reader.select(item);
  if (layout.device === "phone") mobileNav.show(3);
}
</script>

<section class="videos" data-pane="posts" aria-label="Videos">
  <header class="head">
    <h1>Videos</h1>
    <span class="count">{videos.count} {videos.count === 1 ? "video" : "videos"}</span>
  </header>

  <div class="items" data-scroll-axis="y">
    {#if videos.loading && videos.items.length === 0}
      <p class="note">Looking for posts with video…</p>
    {:else if videos.error !== null}
      <p class="note bad">{videos.error}</p>
    {:else if videos.items.length === 0}
      <p class="note">
        Nothing with a direct video in the recent window. A post appears here when its feed carries
        the clip itself, not a link to a page.
      </p>
    {:else}
      {#each videos.items as item (item.id)}
        {@const clip = videoOf(item)}
        <button
          class="line"
          class:active={reader.selectedId === item.id}
          onclick={() => open(item)}
        >
          <span class="poster">
            {#if clip?.poster}
              <img
                src={clip.poster}
                alt=""
                loading="lazy"
                decoding="async"
                referrerpolicy="no-referrer"
              />
            {:else}
              <svg class="play" viewBox="0 0 24 24" aria-hidden="true"><path
                  d="M8 5.5v13l10-6.5z"
                /></svg>
            {/if}
          </span>
          <span class="body">
            <span class="title">{item.title || "(untitled)"}</span>
            <span class="meta">
              {item.origin?.title ?? ""} · {relativeTime(item.timestampUsec, item.published)}
            </span>
          </span>
        </button>
      {/each}
    {/if}
  </div>
</section>

<style>
  .videos {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-width: 0;
    background: var(--bg);
  }

  .head {
    display: flex;
    align-items: baseline;
    gap: 8px;
    flex-wrap: wrap;
    padding: 14px 16px 10px;
    border-bottom: 1px solid var(--edge-soft);
  }

  .head h1 {
    margin: 0;
    font-size: 13px;
    font-weight: 600;
    letter-spacing: 0.02em;
  }

  .count {
    margin-left: auto;
    font-size: 11px;
    color: var(--muted);
  }

  .items {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 12px 0 12px;
  }

  .note {
    margin: 0;
    padding: 16px;
    font-size: 12.5px;
    line-height: 1.45;
    color: var(--muted);
  }

  .note.bad {
    color: var(--danger, #d06a6a);
  }

  .line {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    width: 100%;
    padding: 11px 16px;
    border: 0;
    border-bottom: 1px solid var(--border-soft);
    background: none;
    color: inherit;
    font: inherit;
    text-align: left;
    cursor: pointer;
  }

  .line:hover,
  .line.active {
    background: color-mix(in srgb, var(--accent) 6%, transparent);
  }

  .poster {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex: none;
    width: 96px;
    aspect-ratio: 16 / 9;
    overflow: hidden;
    border-radius: 4px;
    background: var(--surface);
  }

  .poster img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .play {
    width: 22px;
    height: 22px;
    fill: currentColor;
    color: var(--muted);
  }

  .body {
    display: flex;
    flex-direction: column;
    gap: 5px;
    min-width: 0;
  }

  .title {
    font-size: 13.5px;
    line-height: 1.35;
    color: var(--text);
  }

  .meta {
    font-size: 11px;
    color: var(--muted);
  }
</style>
