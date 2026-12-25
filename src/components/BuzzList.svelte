<script lang="ts">
/**
 * The stories, in the posts pane.
 *
 * One row per story: the headline one of the feeds wrote, how many feeds are
 * carrying it, and how long ago it moved. Pressing a row opens the coverage —
 * the same story as each feed told it — and pressing a line in that opens the
 * post itself, which is the reader's own selection and nothing Buzz invented.
 *
 * Buzz never writes a headline. The title is the representative article's own,
 * chosen by the engine as the one closest to everything else in the story, so
 * what you read in the row is something a feed actually published.
 */

import BuzzCoverage from "./BuzzCoverage.svelte";
import { buzz } from "../state/buzz.svelte";
import { layout } from "../state/layout.svelte";
import { mobileNav } from "../state/mobile-nav.svelte";

let { nested = false }: { nested?: boolean } = $props();

/** "just now", "40m", "6h", "3d" — coarse on purpose: this is age, not a clock. */
function ageOf(at: number, now: number = Date.now()): string {
  const minutes = Math.max(0, Math.round((now - at) / 60000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.round(hours / 24)}d`;
}


</script>

<section class="buzz" class:nested data-pane="posts" aria-label="Buzz">
  {#if !nested}
    <header class="head">
      <h1>Buzz</h1>
      {#if buzz.topic !== null}
        <span class="where">{buzz.topic.name}</span>
      {/if}
      <span class="count">{buzz.count} {buzz.count === 1 ? "story" : "stories"}</span>
    </header>
  {/if}

  <div class="items" data-scroll-axis="y">
    {#if buzz.loading && buzz.stories.length === 0}
      <p class="note">Looking for stories more than one feed is telling…</p>
    {:else if buzz.error !== null}
      <p class="note bad">{buzz.error}</p>
    {:else if buzz.stories.length === 0}
      <p class="note">
        Nothing several feeds are carrying right now.
        {#if buzz.topic !== null}
          That is this topic's window, not every feed's — <button
            class="link"
            onclick={() => void buzz.selectTopic(null)}>show everything</button
          >.
        {:else}
          Buzz needs two different feeds telling the same story; a quiet hour has none.
        {/if}
      </p>
    {:else}
      {#each buzz.stories as story (story.id)}
        {@const open = buzz.storyId === story.id}
        <div class="story" class:open>
          <!-- A story opens in the third pane, not inside its own row: coverage is
               four tellings of one event, and that is something to read beside the
               list rather than a disclosure under it. Pressing the open story
               again puts the pane back. -->
          <button
            class="line"
            aria-expanded={open}
            onclick={() => {
              buzz.select(open ? null : story.id);
              if (!nested && !open && layout.device === "phone") mobileNav.show(3);
            }}
          >
            <span class="title">{story.title}</span>
            <span class="meta">
              <b>{story.sourceCount} sources</b>
              {#if story.recentSources > 1}
                · {story.recentSources} recently
              {/if}
              · {ageOf(story.newest)}
            </span>
          </button>
          {#if nested && open}
            <BuzzCoverage nested />
          {/if}
        </div>
      {/each}
    {/if}
  </div>
</section>

<style>
  .buzz {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-width: 0;
    background: var(--bg);
  }

  .buzz.nested {
    height: auto;
    background: none;
  }

  .buzz.nested .items {
    overflow: visible;
    padding: 0;
  }

  .buzz.nested .line {
    padding-left: 34px;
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

  .where {
    font-size: 12px;
    color: var(--text-dim);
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

  .link {
    padding: 0;
    border: 0;
    background: none;
    color: var(--accent);
    font: inherit;
    cursor: pointer;
  }

  .story {
    border-bottom: 1px solid var(--border-soft);
  }

  .story.open {
    background: color-mix(in srgb, var(--accent) 6%, transparent);
  }

  .line {
    display: flex;
    flex-direction: column;
    gap: 5px;
    width: 100%;
    padding: 11px 16px;
    border: 0;
    background: none;
    color: inherit;
    font: inherit;
    text-align: left;
    cursor: pointer;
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

  .meta b {
    color: var(--text-dim);
    font-weight: 600;
  }





</style>
