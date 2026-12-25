<script lang="ts">
  /**
   * The phone's title bar: where you are, one step out, and Sync.
   *
   * The desktop bar is a toolbar — it holds a drawer toggle, the account, the
   * layout switch, two panels and Sync, because a window has the width for all
   * of them. A phone does not, and a bar that answers a narrow screen by hiding
   * half of itself behind a hamburger is a toolbar pretending to be a title bar.
   * So this one is hierarchical, which is what a phone's chrome has always been:
   *
   * - **Feeds** — the wordmark, and nothing to the left of it, because there is
   *   nothing behind the feeds.
   * - **Posts** — a back squircle and the stream's own name (the category, the filter).
   * - **Article** — a back squircle and the post's title.
   *
   * The left control is one step outward, and it is the *same* step every other
   * way out takes: the stack's `mobileNav.back()`, which is what the edge swipe
   * and Android's back key call. No local navigation state, no second copy of
   * the decision — if this button and the gesture could ever disagree, one of
   * them would be wrong.
   *
   * Everything that is not navigation is behind one gear: the consolidated
   * settings sheet, which already holds Reading, Layout, Accounts, Sync and
   * About. No new menu and no new panel — and a gear, because `•••` is what a
   * phone uses for "more of this row", which is not what this opens.
   *
   * Day and night sits beside it, on the same side of the bar and one press
   * away. It used to live in the sidebar's strip under the search field, where
   * a whole-screen change was one thumb-width from the search field and two
   * from the lock; the bar is where a phone keeps the things that change the
   * whole screen.
   *
   * Sync stays out in the open at the trailing edge, because it is the one
   * control here that means "ask the server". It answers a finished sync the
   * way the desktop bar does: a tick for a moment, then the arrows again — see
   * the effect below.
   *
   * Presentation only: the reader, the layout and the nav store, and the same
   * `refresh()`, the same settings sheet, the same `back()`. It draws 36px of
   * visible height plus whatever the status bar needs, which `app.css` pays for
   * with `--safe-top` — see the phone block there. 36 rather than 42: a title
   * bar on a phone holds one line of text and three glyphs, and the 42 it used
   * to hold was a desktop toolbar's height, which on a phone reads as a gap
   * between the clock and the app rather than as a bar.
   *
   * It is also the phone's *only* bar. The sliding stack used to draw a second,
   * 42px strip of its own while a pane was slid over another; that state is a
   * depth this bar can already name (`atRoot`), so the strip is gone and the
   * one step out lives here — one strip, one step, one place to look.
   */
  import type { Snippet } from "svelte";
  import { accountFailureReadout, syncDescription, syncReadout, writesReadout } from "../lib/sync-progress";
  import { layout } from "../state/layout.svelte";
  import { chrome } from "../state/chrome.svelte";
  import { mobileNav, slidesInPortrait } from "../state/mobile-nav.svelte";
  import { reader } from "../state/reader.svelte";
  import { articleSwitch } from "../state/article-switch.svelte";
  import ReadingControls from "./ReadingControls.svelte";
  import SettingsPanel from "./SettingsPanel.svelte";
  import AccountsPanel from "./AccountsPanel.svelte";
  import { accounts } from "../state/accounts.svelte";
  import { headerLabel } from "../lib/service-name";
  
  let {
    subtitle = "",
    server = "",
    onsignout,
    onaddaccount,
    controls,
  }: {
    /** The account's display name, for the settings sheet's Accounts section. */
    subtitle?: string;
    /** The server this window is signed in to, exactly as it was entered. */
    server?: string;
    /** Sign out of every account on this device. */
    onsignout?: () => void;
    /** Sign a second account in without touching the one in use. */
    onaddaccount?: () => void;
    /**
     * The arrangement controls the desktop bar draws — the pane switch, and the
     * fold beside it.
     *
     * The same snippet, so the phone cannot offer a different set of shapes from
     * the window. It is passed in rather than imported because the switch is the
     * view's: it knows which modes this screen can honour, and the bar does not.
     */
    controls?: Snippet;
  } = $props();

  /**
   * Whether the sliding stack is what is on screen.
   *
   * Asked the same way the view asks it, so the header cannot describe a pane
   * that is not drawn. A phone in portrait with the walk instead of the stack
   * still gets this header — there is one bar either way — but its levels are
   * the walk's two, not the stack's three.
   */
  const slideStack = $derived(
    slidesInPortrait({
      device: layout.device,
      portrait: layout.upright,
      mode: layout.mobilePortraitMode,
    }),
  );

  /**
   * Which pane is in front, in the stack's own numbers.
   *
   * The stack answers for itself. The walk has two levels, and they are the
   * stack's first and third — the feeds, and an article open over them — because
   * in one column a feed opens its posts underneath itself instead of into a
   * pane of their own. A landscape phone draws the three columns, where nothing
   * is "in front"; the bar there is a title bar, and the wordmark is the honest
   * answer.
   */
  const depth = $derived.by((): 1 | 2 | 3 => {
    if (slideStack) return mobileNav.showing;
    if (layout.mode === 1 && reader.selectedId !== null) return 3;
    return 1;
  });

  /**
   * Whether there is anything behind the pane in front.
   *
   * The stack's own `depth` counts the layers it has an answer for, so a stack
   * resting on the posts with the feeds slid over them is depth 1 — there is
   * somewhere to go back to, even though the feeds are the shallower pane. This
   * is the question the *bar* asks: draw the wordmark only when there is nothing
   * behind, draw the step out when there is. Asking `depth === 1` instead made
   * the feeds-over-posts state draw the wordmark and no way out, which is why
   * the stack used to carry a second, 42px strip of its own for exactly that
   * state; folding that strip into this bar is what this derived is for.
   *
   * The walk has two levels and no stack, so its root is unchanged: no article
   * open is the feeds.
   */
  const atRoot = $derived(slideStack ? mobileNav.depth === 0 : depth === 1);

  /**
   * Whether the article is the pane in front.
   *
   * That is the one depth where the bar answers a per-post question instead of
   * the server one: the full-article switch moves up from the bottom toolbar
   * and takes Sync's seat at the trailing edge. In a stack the overlay can put
   * a list back over an open article, so this is the shown depth rather than
   * `reader.selectedId !== null` — the switch belongs to the article only while
   * the article is what is on screen.
   */
  const articleTop = $derived(depth === 3);

  /**
   * Whether the arrangement switch is hidden because it has nothing to ask.
   *
   * A phone in portrait with one pane has no column count to choose and no
   * feeds column to fold; the switch was a row of six dead seats on the article
   * bar, taking the width the per-article switch and the text controls need.
   * The view still passes the snippet (the same one the desktop bar draws), and
   * the bar simply does not render it in this one state.
   */
  const hideArrangement = $derived(articleTop && layout.mode === 1);

  /**
   * What the left control goes back to, named for the accessible label.
   *
   * Read from the nav rather than assumed from the depth number: a shallower
   * pane can be slid *over* a deeper one — the feeds over the posts, the posts
   * over an article — and there `back` lands on the pane underneath rather than
   * one step further out. A control announced as "Feeds" that goes to the
   * article is worse than no naming at all.
   */
  const backTo = $derived.by((): "Feeds" | "Posts" | "Article" => {
    // The walk's one step out of an article is the feeds it came from.
    if (!slideStack) return "Feeds";
    // An overlay dismisses to the pane it was slid over, which is the base.
    if (mobileNav.overlayPane !== null) return mobileNav.basePane === 3 ? "Article" : "Posts";
    // Nothing over the base: the article's step out is the posts.
    return "Posts";
  });

  /**
   * What the top of the screen names.
   *
   * The sync service, when this device is signed in to one — FreshRSS, Miniflux,
   * or the host when the prefix is not one a product owns. A local library has
   * no service to name, so it keeps the app's own name. The address is the
   * tooltip: the bar has room for a word, not for a URL.
   */
  const serviceName = $derived(
    headerLabel({
      serverUrl: server,
      apiPath: accounts.active?.apiPath ?? null,
      local: server === "" || server === "On this device",
    }),
  );

  /** The account panel behind the name; `bind:this` so the press can open it. */
  let accountsPanel = $state<AccountsPanel | null>(null);

  /**
   * The pane you are in, named — not the one you came from.
   *
   * The feeds slid over the posts are the feeds, whatever stream the list
   * underneath is showing; an article is its own title; the posts are the
   * stream's name (the category, the filter).
   */
  const title = $derived.by(() => {
    if (slideStack && mobileNav.overlayPane === 1) return "Feeds";
    return depth === 3 ? (reader.selected?.title ?? reader.activeTitle) : reader.activeTitle;
  });

  /**
   * One step outward.
   *
   * `back()` is the whole operation: it closes an overlay, reports the article
   * for the reader to close, and says `app` when the stack has nothing left.
   * That last answer is not a reason to do nothing — at the root the step
   * outward is opening the pane behind, which is exactly what the right-swipe
   * does — so it becomes `openPrevious()`. In the walk there is one level, and
   * leaving it is the reader's own `closeReader()`.
   */
  function back(): void {
    if (!slideStack) {
      // The walk's one step out of an unfolded feed is folding it, not leaving
      // the screen it is drawn in.
      if (reader.expandedFeedId !== null) {
        reader.setExpandedFeed(null);
        return;
      }
      reader.closeReader();
      return;
    }
    const step = mobileNav.back();
    if (step === "article") {
      reader.closeReader();
      return;
    }
    if (step === "app") mobileNav.openPrevious();
  }

  /** The settings sheet, which is the same one the desktop bar opens. */
  let settingsOpen = $state(false);

  /** The Aa panel, so its trigger and its rows are the desktop bar's own. */
  let readingControls = $state<{ openPanel: () => void; closePanel: () => void } | undefined>();

  const refreshing = $derived(reader.sync.active);
  const readout = $derived(syncReadout(reader.sync));

  /**
   * The full-article switch, named as both a state and an action.
   *
   * The glyph the bottom toolbar carries (`¶`) is a puzzle piece without a
   * label; on the top bar there is room for the words, so the seat says what
   * pressing it will do and what state the article is in. While a fetch is in
   * flight the label itself becomes the progress feedback, and an article with
   * no page to fetch says so instead of sitting there as a dead press.
   */
  const toggleText = $derived(
    !articleSwitch.available
      ? "No full article"
      : articleSwitch.fetching
        ? "Loading…"
        : articleSwitch.showingArticle
          ? "Feed text"
          : "Full article",
  );
  const toggleLabel = $derived(
    !articleSwitch.available
      ? "No full article available for this post"
      : articleSwitch.fetching
        ? "Loading the full article…"
        : articleSwitch.showingArticle
          ? "Show what the feed sent"
          : "Load the full article",
  );
  /** Unsent marks, in the sync readout's slot: one place on a phone bar, not two. */
  const waiting = $derived(writesReadout(reader.writes, reader.sync.active));
  /** Accounts a fan-out sync could not reach: one of them failing is not the sync failing. */
  const unreachable = $derived(accountFailureReadout(reader.accountErrors, reader.sync.active));
  const description = $derived(syncDescription(reader.sync));

  /**
   * The bar answers a finished sync the way the desktop bar answers one: one
   * thin ring on its own edge, in the sync colour, gone in a third of a second,
   * and a tick in place of the arrows for a moment after.
   *
   * The turning arrows this bar used to draw were the desktop bar's older
   * answer, and on a phone they read as a control that had stopped rather than
   * one that had finished: the same mark, in the same place, only now still.
   * A tick cannot be mistaken for either.
   */
  let pulse = $state(false);
  let justFinished = $state(false);
  let tickTimer: ReturnType<typeof setTimeout> | null = null;

  let wasActive = reader.sync.active;
  $effect(() => {
    const activeNow = reader.sync.active;
    if (wasActive && !activeNow) {
      wasActive = false;
      pulse = true;
      justFinished = true;
      if (tickTimer !== null) clearTimeout(tickTimer);
      tickTimer = setTimeout(() => {
        tickTimer = null;
        justFinished = false;
      }, 1200);
    } else if (!wasActive && activeNow) {
      wasActive = true;
      justFinished = false;
      if (tickTimer !== null) {
        clearTimeout(tickTimer);
        tickTimer = null;
      }
    }
  });

  $effect(() => () => {
    if (tickTimer !== null) clearTimeout(tickTimer);
  });

  /** What the control says it is, which is also what it just did. */
  const syncLabel = $derived(justFinished ? "Synced" : description);

  /** The reader owns the sync; this button only asks for it. */
  async function refresh() {
    await reader.refresh();
  }
</script>

<header class="phone-header">
  {#if pulse}
    <span class="pulse" aria-hidden="true" onanimationend={() => (pulse = false)}></span>
  {/if}
  {#if atRoot}
    <!-- The root: what you are syncing with, and no control to the left of it.

         The name is a button, because the one thing worth reaching for from the
         top of the screen is the other accounts: pressing it lists who is signed
         in on this device, switches between them, and offers another. It is the
         same panel the desktop bar opens — one list, two frames. -->
    <button
      type="button"
      class="wordmark as-button"
      title={server === "" || server === "On this device" ? "On this device" : server}
      aria-haspopup="dialog"
      onclick={() => accountsPanel?.openAccounts()}
    >{serviceName}</button>
  {:else}
    <button
      type="button"
      class="step"
      class:tap44={true}
      onclick={back}
      aria-label={`Back to the ${backTo.toLowerCase()}`}
      title={`Back to the ${backTo.toLowerCase()}`}
    >
      <svg class="back-glyph" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M14.5 5.5 8 12l6.5 6.5" />
      </svg>
    </button>
    <!-- The pane you are in, named — except for an article, which names itself.
         A post's own headline is the first thing under this bar and the biggest
         thing on the page; repeating it here cost a second full line of the
         title for nothing, and left the words to fight the progress readout for
         the width. The step out still says where back goes, so the bar still
         answers "where am I" in the one word that is not already on screen.

         A list has no headline of its own, so the stream's name stays here — and
         the pane stops drawing it on a phone for the same reason, one line
         down. -->
    {#if depth !== 3}
      <span class="where" title={title}>{title}</span>
    {/if}
  {/if}

  <span class="spacer"></span>

  <!-- The arrangement, then the text: the two settings a reader reaches for
       while reading, out of the sheet and in the bar. The pane switch is the
       view's own snippet — the same one the desktop bar draws — so a phone
       offers exactly the shapes its screen can honour. -->
  {#if controls && !hideArrangement}
    {@render controls()}
  {/if}

  <!-- The Aa panel: text size, leading, alignment and the thumbnails, the same
       rows the desktop bar opens. Opening it puts the sheet away, because two
       panels on one screen is one too many. -->
  <ReadingControls bind:this={readingControls} onopen={() => (settingsOpen = false)} />

  <!-- A feed, added from the bar. The form is the sidebar's — one form, one
       place it lives — so this asks for it rather than drawing a second one. -->
  <button
    type="button"
    class="more add"
    class:tap44={true}
    onclick={() => chrome.askAddFeed()}
    aria-label="Add a feed"
    title="Add a feed"
  >
    <svg class="plus" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
  </button>

  <!-- Day and night, one press from the gear it changes the look of. -->
  <!-- The day / night switch lives beside the search field now (see
       `Sidebar`): a bar of three controls that move you between panes, and the
       switch where the list it changes begins. -->

  <!-- One door to everything that is not navigation. It opens the sheet the
       desktop bar opens from its menu row, so Reading, Layout, Accounts, Sync
       and About are the same controls with the same state. -->
  <button
    type="button"
    class="more"
    class:tap44={true}
    onclick={() => (settingsOpen = true)}
    aria-label="Settings and accounts"
    aria-haspopup="dialog"
    aria-expanded={settingsOpen}
    title="Settings and accounts"
  >
    <svg class="gear" viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="3.2" />
      <path
        d="M19.1 14.6a1.6 1.6 0 0 0 .3 1.8l.1.1a1.9 1.9 0 1 1-2.7 2.7l-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5v.2a1.9 1.9 0 1 1-3.8 0v-.1a1.6 1.6 0 0 0-1-1.5 1.6 1.6 0 0 0-1.8.3l-.1.1a1.9 1.9 0 1 1-2.7-2.7l.1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.5-1h-.2a1.9 1.9 0 1 1 0-3.8h.1a1.6 1.6 0 0 0 1.5-1 1.6 1.6 0 0 0-.3-1.8l-.1-.1a1.9 1.9 0 1 1 2.7-2.7l.1.1a1.6 1.6 0 0 0 1.8.3h.1a1.6 1.6 0 0 0 1-1.5v-.2a1.9 1.9 0 1 1 3.8 0v.1a1.6 1.6 0 0 0 1 1.5 1.6 1.6 0 0 0 1.8-.3l.1-.1a1.9 1.9 0 1 1 2.7 2.7l-.1.1a1.6 1.6 0 0 0-.3 1.8v.1a1.6 1.6 0 0 0 1.5 1h.2a1.9 1.9 0 1 1 0 3.8h-.1a1.6 1.6 0 0 0-1.5 1z"
      />
    </svg>
  </button>

  {#if waiting}
    <!-- Unsent marks, in the sync readout's slot on this bar. Silent when the queue
         is empty: the phone bar has room for what is happening, not for a status. -->
    <span class="queued" title={waiting.title}>
      <span class="readout">{waiting.text}</span>
    </span>
  {:else if unreachable}
    <!-- An account that did not answer, in the same slot: the sync happened for the
         others, so the button cannot say it failed. Names and reasons are the title. -->
    <span class="queued failed" title={unreachable.title}>
      <span class="readout">{unreachable.text}</span>
    </span>
  {:else if refreshing}
    <!-- The count and the percentage, for as long as the sync lasts, in the same
         words the desktop bar uses. It sits beside the button rather than over
         the title: the number is read while the list is read. -->
    <span
      class="progress"
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={reader.sync.total}
      aria-valuenow={reader.sync.done}
      aria-valuetext={description}
      title={description}
    >
      <span class="readout">{readout}</span>
    </span>
  {/if}

  {#if articleTop}
    <!-- The article's own switch, in Sync's trailing seat: the one per-post
         control that changes what is on screen, in the place a thumb already
         reaches. Pressing it answers immediately through the store the pane
         reports to, so the label changes with the fetch and the seat fills when
         the full article is showing. -->
    <button
      type="button"
      class="toggle"
      class:tap44={true}
      class:on={articleSwitch.showingArticle}
      class:busy={articleSwitch.fetching}
      class:unavailable={!articleSwitch.available}
      disabled={!articleSwitch.available || articleSwitch.fetching}
      aria-pressed={articleSwitch.showingArticle}
      aria-busy={articleSwitch.fetching}
      aria-label={toggleLabel}
      title={toggleLabel}
      onclick={() => articleSwitch.toggle()}
    >{toggleText}</button>
  {:else}
    <!-- Trailing edge at every other depth, as it is on the desktop bar: the
         one control that asks the server, in the sync colour, with the two
         arrows that turn while it works. Sync stays out of the article's way —
         the article bar has no room for both it and the per-post switch. -->
    <button
      type="button"
      class="sync"
      class:tap44={true}
      class:busy={refreshing}
      class:done={justFinished}
      onclick={refresh}
      disabled={refreshing}
      aria-label={syncLabel}
      title={syncLabel}
    >
      {#if justFinished}
        <svg class="glyph tick" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M5 12.5 10.2 17.7 19 7.5" />
        </svg>
      {:else}
        <svg class="glyph" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M20.5 12a8.5 8.5 0 0 1-14.8 5.7" />
          <path d="M3.5 12a8.5 8.5 0 0 1 14.8-5.7" />
          <path d="M18.3 2.9v3.8h-3.8" />
          <path d="M5.7 21.1v-3.8h3.8" />
        </svg>
      {/if}
    </button>
  {/if}
</header>

<!-- Outside the bar, like the desktop header's: both dialogs are fixed overlays
     over the whole app, and the bar's own box is not where a dialog belongs.

     The accounts panel used to be drawn inside the header, which is
     `overflow: hidden` and, on a phone, carries the navigation material — a
     filter, and a filter makes the element a containing block for its fixed
     children. The panel was therefore clipped to the 36px bar and sat *under*
     the feeds: pressing the wordmark opened nothing anyone could see or press.
     It lives here with the settings sheet, which was moved out for the same
     reason. -->
<AccountsPanel
  bind:this={accountsPanel}
  subtitle={subtitle}
  {server}
  {onaddaccount}
  {onsignout}
/>

<SettingsPanel
  bind:open={settingsOpen}
  name={subtitle}
  {server}
  {onaddaccount}
  {onsignout}
/>

<style>
  /* 40px of visible bar: 36px was three pixels of air above and below a 30px
     control, which on a glass bar read as the glyphs touching the hairline
     under them. Five each side is the least that reads as a margin. The status
     bar's own height is padding, paid by `app.css` from `--safe-top`, so the
     surface behind the clock is still the header's.

     The fill and the hairline are not set here. On a phone this bar is a piece
     of the navigation material — translucent, blurred, one hairline — and that
     material, with both of its fallbacks, is declared once under the root phone
     switch in `app.css` (see "The material: navigation only"). What is left in
     this rule is a solid paint for the one frame before `data-device` is
     published; the phone rule overrides it at a higher specificity. */
  .phone-header {
    position: relative;
    display: flex;
    align-items: center;
    gap: 6px;
    flex: 0 0 auto;
    /* The same 40px of content, measured from where the padding puts it: the
       bar sits `--status-lift` higher than the raw inset (see `app.css`), and
       its height has to agree or `overflow: hidden` clips the controls. */
    height: calc(max(0px, calc(var(--safe-top) - var(--status-lift))) + 40px);
    /* Nothing painted here: the top of the screen is the page's own colour, so
       the bar and the status region are one surface with no edge between them. */
    background: none;
    overflow: hidden;
  }

  /* On its side the bar is the top of the screen: no status-bar strip above it,
     the same 40px of controls, and the rest of the height is the panes. */
  @media (orientation: landscape) {
    .phone-header {
      height: 40px;
    }
  }

  /* The root's title: the app's name, at the weight the desktop brand has. */
  .wordmark {
    /* A bar is a row of controls first and a title second: a long name shortens,
       and no control is ever the thing that leaves the bar. */
    flex: 0 1 auto;
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    font-size: 17px;
    font-weight: 650;
    letter-spacing: -0.01em;
  }

  /* The name is a control now, not a caption: it opens the accounts. Drawn as
     the type it was, with a press area around it rather than a border — a button
     chrome in the middle of a title bar is a second thing competing with the
     real controls. */
  .wordmark.as-button {
    display: inline-flex;
    align-items: center;
    height: 30px;
    margin: 0 0 0 -6px;
    padding: 0 8px 0 6px;
    border: 0;
    border-radius: 8px;
    background: none;
    color: inherit;
    font: inherit;
    font-size: 17px;
    font-weight: 650;
    letter-spacing: -0.01em;
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
  }

  .wordmark.as-button:active {
    /* `--fill` was used here and defined nowhere, so this declaration was
       invalid and the press painted nothing. */
    background: var(--hover);
    transform: scale(0.97);
  }

  /* One step out: a bordered squircle with the back glyph inside, matching the
     other seats on the bar. The destination is kept in the accessible label and
     tooltip rather than drawn as a word beside the arrow. */
  .step {
    display: inline-flex;
    flex: 0 0 auto;
    align-items: center;
    justify-content: center;
    width: 30px;
    height: 30px;
    padding: 0;
    border: 1px solid color-mix(in srgb, var(--text-dim) 28%, var(--border));
    border-radius: 10px;
    background: none;
    color: var(--text-dim);
    font: inherit;
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
    transition:
      color 120ms ease,
      background 120ms ease,
      border-color 120ms ease,
      transform 80ms ease;
  }

  .step:hover,
  .step:focus-visible {
    color: var(--text);
    background: var(--hover);
    border-color: color-mix(in srgb, var(--text-dim) 55%, var(--border));
  }

  .step:active {
    transform: scale(0.95);
  }

  .back-glyph {
    display: block;
    width: 18px;
    height: 18px;
    fill: none;
    stroke: currentColor;
    stroke-width: 2.3;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  /* The pane you are in. It gives up characters before anything else moves, so
     a long post title cannot push Sync off the bar. */
  .where {
    flex: 0 1 auto;
    min-width: 0;
    overflow: hidden;
    color: var(--text-dim);
    font-size: 15px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .spacer {
    flex: 1 1 0;
    min-width: 0;
  }

  /* The quiet door: the same size as Sync, so a thumb finds it, and none of its
     colour — it changes nothing about what is on screen. */
  .plus {
    width: 15px;
    height: 15px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.9;
    stroke-linecap: round;
  }

  .more {
    display: inline-flex;
    flex: 0 0 auto;
    align-items: center;
    justify-content: center;
    width: 30px;
    height: 30px;
    padding: 0;
    border: 1px solid transparent;
    border-radius: 10px;
    background: none;
    color: var(--text-dim);
    font: inherit;
    font-size: 14px;
    letter-spacing: 1px;
    line-height: 1;
    cursor: pointer;
  }

  .gear {
    display: block;
    width: 17px;
    height: 17px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.7;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  .more:hover,
  .more:focus-visible,
  .more[aria-expanded="true"] {
    color: var(--text);
    background: var(--hover);
  }

  /* The passed-in arrangement switch is a desktop control: 26px buttons in a
      bordered group. On a 40px bar it keeps its size and loses the border, so the
     bar reads as one row of glyphs rather than a row with a widget in it. */
  .phone-header :global(.switch) {
    height: 30px;
    align-items: stretch;
    padding: 0;
    border-color: transparent;
    background: none;
  }

  /* The Aa row is three 26px seats in the desktop bar; on a phone they are the
     text controls a thumb reaches for while reading, so in this bar they take
     the same 30px seat as Sync, add feed and the gear. */
  .phone-header :global(.reading) {
    gap: 4px;
  }

  .phone-header :global(.reading .step),
  .phone-header :global(.reading .more) {
    width: 30px;
    height: 30px;
  }

  /* The full-article switch in the article's top bar. A worded pill rather than
     a second puzzle glyph: the seat has room for "Full article" / "Feed text",
     and a label that changes with the press is the clearest feedback a tap can
     get without moving the layout. */
  .toggle {
    display: inline-flex;
    flex: 0 1 auto;
    align-items: center;
    justify-content: center;
    height: 30px;
    max-width: 96px;
    margin-left: 2px;
    padding: 0 9px;
    border: 1px solid color-mix(in srgb, var(--accent) 34%, var(--border));
    border-radius: 10px;
    background: none;
    color: var(--text-dim);
    font: inherit;
    font-size: 11.5px;
    font-weight: 600;
    line-height: 1;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
    transition:
      color 120ms ease,
      background 120ms ease,
      border-color 120ms ease,
      transform 80ms ease;
  }

  .toggle:hover:not(:disabled),
  .toggle:focus-visible:not(:disabled) {
    color: var(--text);
    background: var(--hover);
    border-color: color-mix(in srgb, var(--accent) 55%, var(--border));
  }

  .toggle.on {
    color: var(--accent-text, var(--accent));
    border-color: color-mix(in srgb, var(--accent) 62%, transparent);
    background: color-mix(in srgb, var(--accent) 12%, transparent);
  }

  .toggle.busy {
    color: var(--accent-text, var(--accent));
  }

  .toggle:active:not(:disabled) {
    transform: scale(0.95);
  }

  .toggle:disabled {
    cursor: default;
    opacity: 0.55;
  }

  .sync {
    display: inline-flex;
    flex: 0 0 auto;
    align-items: center;
    justify-content: center;
    width: 30px;
    height: 30px;
    margin-left: 2px;
    padding: 0;
    border: 1px solid color-mix(in srgb, var(--tone-sync) 28%, var(--border));
    border-radius: 10px;
    background: none;
    color: var(--tone-sync);
    font: inherit;
    line-height: 1;
    cursor: pointer;
    transition:
      color 120ms ease,
      background 120ms ease,
      border-color 120ms ease,
      transform 80ms ease;
  }

  /* The other seats on this bar already answer a press: `.step` and `.more`
     fold :focus-visible into their hover, and the wordmark takes a fill. Sync
     was the one that stayed still, on the bar where a thumb lands hardest. */
  .sync:hover:not(:disabled),
  .sync:focus-visible:not(:disabled) {
    background: color-mix(in srgb, var(--tone-sync) 12%, transparent);
    border-color: color-mix(in srgb, var(--tone-sync) 60%, transparent);
  }

  .sync:active:not(:disabled) {
    transform: scale(0.95);
  }

  .sync:disabled {
    cursor: default;
    opacity: 0.9;
  }

  .glyph {
    display: block;
    width: 16px;
    height: 16px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.9;
    stroke-linecap: round;
    overflow: visible;
  }

  .glyph.tick {
    stroke-width: 2.3;
  }

  /* A finished sync: the same ring the band draws on a lock or an unlock, in
     the sync colour, on the bar's own edge. */
  .pulse {
    position: absolute;
    inset: 0;
    pointer-events: none;
    --pulse-tone: var(--tone-sync);
    animation: hrs-bar-pulse 360ms ease-out both;
  }

  .progress {
    display: inline-flex;
    flex: 0 1 auto;
    align-items: center;
    min-width: 0;
    margin-left: 2px;
  }

  .queued {
    display: inline-flex;
    flex: 0 1 auto;
    align-items: center;
    min-width: 0;
    margin-left: 2px;
  }

  /* An account that did not answer: the same quiet slot, in the warning ink the app
     already uses for something that went wrong and can be put right. */
  .queued.failed {
    color: var(--warn, #d08770);
  }

  .queued .readout {
    color: var(--muted);
  }

  .readout {
    flex: 0 0 auto;
    color: color-mix(in srgb, var(--tone-sync) 55%, var(--muted));
    font-size: 10px;
    font-variant-numeric: tabular-nums;
    line-height: 1;
    white-space: nowrap;
  }

  @media (prefers-reduced-motion: reduce) {
    .pulse {
      animation: none;
      box-shadow: inset 0 -2px 0 color-mix(in srgb, var(--tone-sync) 45%, transparent);
    }
  }
</style>
