<script lang="ts">
  /**
   * The text this device keeps, as the Settings section draws it.
   *
   * Three answers, one ceiling, and two sentences that a reader has to be able to
   * find: what "ahead" costs them, and who sees the request. The latter is not
   * fine print to be discovered later — fetching a body puts this device's own
   * address in the publisher's log, and a library on this device has no server in
   * between to take that address instead. So it is drawn here, in the same
   * section, in words rather than in a link.
   *
   * The section appears only for a library on this device (`showsSavedText`): a
   * reader whose articles live on a server has no ceiling and nothing to keep,
   * and a row that would do nothing is worse than no row.
   */
  import {
    BODY_BUDGET_CHOICES_MB,
    BODY_KEEP_LABELS,
    BODY_KEEP_MODES,
    BODY_KEEP_TITLES,
    describeBodies,
  } from "../lib/bodies";
  import {
    PICTURE_BUDGET_CHOICES_MB,
    PICTURE_KEEP_LABELS,
    PICTURE_KEEP_MODES,
    PICTURE_KEEP_TITLES,
    describePictures,
  } from "../lib/images";
  import { AGE_CHOICES_DAYS, ageDaysWords } from "../lib/retention";
  import { bodies } from "../state/bodies.svelte";
  import { pictures } from "../state/pictures.svelte";
  import { retention } from "../state/retention.svelte";

  /** Bytes, as the three buttons name them. */
  const MIB = 1024 * 1024;

  /**
   * The three answers, with their words, built in the script rather than read out
   * of the markup: the panel renders through Svelte's server target in a suite,
   * and a helper used only inside a template is elided before it gets there.
   */
  const keepChoices = BODY_KEEP_MODES.map((mode) => ({
    mode,
    label: BODY_KEEP_LABELS[mode],
    title: BODY_KEEP_TITLES[mode],
  }));

  const budgetChoices = BODY_BUDGET_CHOICES_MB;

  /** The same three shapes for the pictures, whose words are their own. */
  const pictureChoices = PICTURE_KEEP_MODES.map((mode) => ({
    mode,
    label: PICTURE_KEEP_LABELS[mode],
    title: PICTURE_KEEP_TITLES[mode],
  }));

  const pictureBudgets = PICTURE_BUDGET_CHOICES_MB;

  /** "Never", "7 days", "30 days", "90 days", "1 year" — one list for both ages. */
  const ageChoices = AGE_CHOICES_DAYS.map((days) => ({
    days,
    label: ageDaysWords(days, "Never"),
  }));

  /** "12 articles, 1.2 MB of 24 MB" — or that nothing is kept yet. */
  const keptText = $derived(
    describeBodies({ count: bodies.count, bytes: bodies.bytes }, bodies.limit),
  );

  /** "204 pictures, 12 MB of 200 MB" — the same sentence one row down. */
  const pictureText = $derived(
    describePictures({ count: pictures.count, bytes: pictures.bytes }, pictures.limit),
  );
</script>

<div class="row">
  <span class="key">Saved text</span>
  <div class="seg" role="group" aria-label="What article text this device keeps">
    {#each keepChoices as choice (choice.mode)}
      <button
        class="segbtn"
        class:on={bodies.mode === choice.mode}
        aria-pressed={bodies.mode === choice.mode}
        title={choice.title}
        onclick={() => bodies.setMode(choice.mode)}>{choice.label}</button>
    {/each}
  </div>
</div>

<p class="hint">
  Saved text is the article itself, kept beside the post on this device, so it
  opens with no network and reads the same tomorrow. <strong>Ahead</strong> also
  prepares the posts just after the one you are reading. Off is the default: the
  feed's own text is always here either way, and nothing is fetched behind your
  back.
</p>

<div class="row">
  <span class="key">Space for text</span>
  <div class="seg" role="group" aria-label="How much article text this device keeps">
    {#each budgetChoices as mb (mb)}
      <button
        class="segbtn"
        class:on={bodies.limit === mb * MIB}
        aria-pressed={bodies.limit === mb * MIB}
        title={`Keep up to ${mb} MB of article text, clearing the least recently read when it is full`}
        onclick={() => bodies.setLimit(mb * MIB)}>{mb} MB</button>
    {/each}
  </div>
</div>

<p class="hint" role="status">{keptText}</p>

<div class="row">
  <span class="key">Forget old text</span>
  <div class="seg" role="group" aria-label="When saved article text is cleared from this device">
    {#each ageChoices as choice (choice.days)}
      <button
        class="segbtn"
        class:on={bodies.maxAgeDays === choice.days}
        aria-pressed={bodies.maxAgeDays === choice.days}
        title={choice.days === 0
          ? "Keep saved text until the space is needed"
          : `Clear saved text fetched more than ${ageDaysWords(choice.days, "never")} ago`}
        onclick={() => bodies.setMaxAgeDays(choice.days)}>{choice.label}</button>
    {/each}
  </div>
</div>

<p class="hint">
  Never is the default: saved text stays until the space ceiling needs it. Picking
  an age clears older copies at the next refresh, even when there is room.
</p>

{#if bodies.note}
  <p class="hint" role="status">{bodies.note}</p>
{/if}

<!-- Pictures: their own row, their own words, their own ceiling. The list's
     thumbnails are what a scroll costs, so "Thumbnails" is the answer that pays
     and the one a fresh device starts on; "Everything" adds the article's own
     lead picture. Off keeps no copy — the pictures are still drawn, straight
     from the publisher, every time. -->
<div class="row">
  <span class="key">Saved pictures</span>
  <div class="seg" role="group" aria-label="What pictures this device keeps">
    {#each pictureChoices as choice (choice.mode)}
      <button
        class="segbtn"
        class:on={pictures.mode === choice.mode}
        aria-pressed={pictures.mode === choice.mode}
        title={choice.title}
        onclick={() => pictures.setMode(choice.mode)}>{choice.label}</button>
    {/each}
  </div>
</div>

<p class="hint">
  Saved pictures are kept at the size the pane draws them — a thumbnail for the
  post list, the article's own picture at the width of the column — so a feed
  read once scrolls back with no requests. Off keeps no copy: every draw fetches
  the picture from the publisher again, exactly as it always did.
</p>

<div class="row">
  <span class="key">Space for pictures</span>
  <div class="seg" role="group" aria-label="How many picture bytes this device keeps">
    {#each pictureBudgets as mb (mb)}
      <button
        class="segbtn"
        class:on={pictures.limit === mb * MIB}
        aria-pressed={pictures.limit === mb * MIB}
        title={`Keep up to ${mb} MB of pictures, clearing the least recently drawn when it is full`}
        onclick={() => pictures.setLimit(mb * MIB)}>{mb} MB</button>
    {/each}
  </div>
</div>

<p class="hint" role="status">{pictureText}</p>

{#if pictures.note}
  <p class="hint" role="status">{pictures.note}</p>
{/if}

<!-- The library's own index: the posts the list reads from, separate from the
     saved copy of the article. Nothing is forgotten by default — a fresh device
     keeps everything — and a star always survives either choice. -->
<p class="hint">
  <strong>Posts on this device.</strong> The feed list and the post list are read
  from an index kept on this device. Nothing is forgotten unless you choose one
  of the two rules below; a starred post is never forgotten.
</p>

<div class="row">
  <span class="key">Read posts</span>
  <div class="seg" role="group" aria-label="When this device forgets posts you have read">
    <button
      class="segbtn"
      class:on={!retention.dropRead}
      aria-pressed={!retention.dropRead}
      title="Keep a post after it has been marked read"
      onclick={() => retention.setDropRead(false)}>Keep</button>
    <button
      class="segbtn"
      class:on={retention.dropRead}
      aria-pressed={retention.dropRead}
      title="Forget a post once it has been marked read, keeping starred posts"
      onclick={() => retention.setDropRead(true)}>After read</button>
  </div>
</div>

<div class="row">
  <span class="key">Old posts</span>
  <div class="seg" role="group" aria-label="When old posts are forgotten from this device">
    {#each ageChoices as choice (choice.days)}
      <button
        class="segbtn"
        class:on={retention.maxAgeDays === choice.days}
        aria-pressed={retention.maxAgeDays === choice.days}
        title={choice.days === 0
          ? "Keep every post"
          : `Forget posts published more than ${ageDaysWords(choice.days, "never")} ago`}
        onclick={() => retention.setMaxAgeDays(choice.days)}>{choice.label}</button>
    {/each}
  </div>
</div>

<p class="hint">
  The two rules are applied when this device refreshes its feeds, and when you
  pick one here. A forgotten post stays forgotten: the next poll does not bring
  it back as new.
</p>

{#if retention.note}
  <p class="hint" role="status">{retention.note}</p>
{/if}

<p class="hint">
  A saved body is fetched from the publisher's own page, so the request carries
  this device's address into that publisher's log. A reader with a server has
  that server in front of them; a library on this device has nothing in between.
</p>

<p class="hint">
  A saved picture comes from the same server, once, at the size the pane draws
  it — and only for a post the list or the article is actually showing. Nothing
  is fetched for a feed you have not scrolled to.
</p>

<p class="hint">
  Text and pictures stay on the device that fetched them: the sync file carries
  feeds, read marks, stars, preferences and positions, never articles or
  pictures.
</p>

<style>
  .row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 5px 0;
  }

  .key {
    flex: 1 1 auto;
    min-width: 0;
    color: var(--text-dim);
  }

  /* Three short answers side by side; a phone's sheet is narrow, so they wrap
     rather than squeezing into a row of unreadable slivers. */
  .seg {
    display: flex;
    flex-wrap: wrap;
    gap: 3px;
    justify-content: flex-end;
  }

  .segbtn {
    padding: 2px 8px;
    border: 1px solid var(--border-soft);
    border-radius: 6px;
    background: transparent;
    color: var(--text-dim);
    font: inherit;
    font-size: 11px;
    cursor: pointer;
  }

  .segbtn.on {
    border-color: var(--accent);
    color: var(--accent);
  }

  .hint {
    margin: 2px 0 6px;
    color: var(--muted);
    font-size: 11px;
    line-height: 1.5;
  }

  .hint strong {
    color: var(--text-dim);
    font-weight: 600;
  }
</style>
