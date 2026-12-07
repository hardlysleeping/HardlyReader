<script lang="ts">
  /**
   * Recently removed, as the Settings section draws it.
   *
   * A removal is a record, not a deletion: for thirty days the feed is still
   * subscribed and the category's feeds are still filed, so Restore is the same
   * thing as never having removed it. This is the one place that says so, and
   * the one place a reader can change their mind — the sidebar has no room for a
   * trash zone on a 390 px screen.
   *
   * Two answers per row, because there are two intentions: put it back, or stop
   * waiting and remove it now. "Delete for good" is the only control here that
   * writes to the server, and it says so in its own line.
   */
  import {
    describeRemoval,
    feedCountWords,
    feedsOf,
    removalKey,
    type RemovedEntry,
  } from "../lib/removal";
  import { reader } from "../state/reader.svelte";
  import { removal } from "../state/removal.svelte";

  /** Re-read on every record change so "3 days ago" is not frozen at mount. */
  let now = $state(Date.now());
  $effect(() => {
    removal.records;
    now = Date.now();
  });

  /** One row's write in flight, keyed so only that row shows it busy. */
  let busy = $state<string | null>(null);

  const rows = $derived(removal.records);

  /** What a category row adds under the line: its size and what it will do. */
  function categoryNote(entry: RemovedEntry): string {
    const count = feedCountWords(feedsOf(entry).length);
    return entry.fate === "remove"
      ? `${count} · its feeds are unsubscribed when the window ends`
      : `${count} · its feeds stay subscribed and move to Uncategorized`;
  }

  async function deleteForGood(entry: RemovedEntry): Promise<void> {
    const key = removalKey(entry);
    if (busy !== null) return;
    busy = key;
    try {
      await reader.deleteRemovalForGood(entry.kind, entry.id);
    } finally {
      busy = null;
    }
  }
</script>

{#if rows.length === 0}
  <p class="empty">
    Nothing removed. A feed or category you remove waits here for thirty days, and
    Restore puts it back exactly as it was.
  </p>
{:else}
  <ul class="list">
    {#each rows as entry (removalKey(entry))}
      <li class="entry">
        <span class="mark" aria-hidden="true">
          {#if entry.iconUrl}
            <img src={entry.iconUrl} alt="" loading="lazy" referrerpolicy="no-referrer" />
          {:else if entry.kind === "category"}
            <svg viewBox="0 0 16 16"><path d="M2 4.2c0-.7.6-1.2 1.2-1.2h3l1.3 1.6h4.3c.7 0 1.2.6 1.2 1.2v6c0 .7-.6 1.2-1.2 1.2H3.2c-.7 0-1.2-.6-1.2-1.2Z" /></svg>
          {:else}
            <svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="5.2" /><path d="M2.8 8h10.4M8 2.8c1.8 2 1.8 8.4 0 10.4M8 2.8c-1.8 2-1.8 8.4 0 10.4" /></svg>
          {/if}
        </span>
        <span class="text">
          <span class="title">{entry.title}</span>
          <span class="note">{describeRemoval(entry, now)}{entry.kind === "category" ? ` · ${categoryNote(entry)}` : ""}</span>
        </span>
        <span class="actions">
          <button
            class="action restore"
            disabled={busy !== null}
            onclick={() => reader.restoreRemoval(entry.kind, entry.id)}>Restore</button>
          <button
            class="action danger"
            disabled={busy !== null}
            title="Unsubscribe now rather than waiting out the thirty days"
            onclick={() => void deleteForGood(entry)}>{busy === removalKey(entry) ? "Removing…" : "Delete for good"}</button>
        </span>
      </li>
    {/each}
  </ul>
  <p class="hint">
    Restore brings the row back where it was, with its posts and read state intact.
    Delete for good unsubscribes now. Either way, a feed's thirty days buys an
    honest restore, not a re-subscribe that would return everything unread.
  </p>
{/if}

<style>
  .empty {
    margin: 4px 0;
    color: var(--muted);
    font-size: 12px;
    line-height: 1.5;
  }

  .list {
    display: flex;
    flex-direction: column;
    gap: 2px;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .entry {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 0;
    border-top: 1px solid var(--border-soft);
  }

  .entry:first-child {
    border-top: 0;
  }

  .mark {
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 18px;
    height: 18px;
    color: var(--text-dim);
  }

  .mark img {
    width: 16px;
    height: 16px;
    border-radius: 3px;
    object-fit: cover;
  }

  .mark svg {
    width: 15px;
    height: 15px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.2;
    stroke-linejoin: round;
  }

  .text {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 1px;
  }

  .title {
    overflow: hidden;
    color: var(--text);
    font-size: 13px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .note {
    color: var(--muted);
    font-size: 11px;
    line-height: 1.35;
  }

  .actions {
    flex: 0 0 auto;
    display: flex;
    gap: 4px;
  }

  .action {
    padding: 3px 8px;
    border: 1px solid var(--border-soft);
    border-radius: 6px;
    background: transparent;
    color: var(--text-dim);
    font: inherit;
    font-size: 11px;
    cursor: pointer;
  }

  .action:hover:not(:disabled) {
    border-color: var(--border);
    color: var(--text);
  }

  .action:disabled {
    opacity: 0.55;
    cursor: default;
  }

  .action.danger:hover:not(:disabled) {
    border-color: var(--danger, #c4553f);
    color: var(--danger, #c4553f);
  }

  .hint {
    margin: 8px 0 2px;
    color: var(--muted);
    font-size: 11px;
    line-height: 1.5;
  }
</style>