<script lang="ts">
  /**
   * The phone's sliding stack, as a container.
   *
   * Three panes, one screen wide each, laid side by side and moved with
   * `translateX` rather than by changing the grid's tracks. That is the whole
   * difference from the desktop layout: the panes do not resize, so a pane does
   * not relayout while it travels — the content is drawn at the width it will
   * end at and the transform only moves it, which is the cheap half of what a
   * track animation costs (see the note on `tracks()` in `Main.svelte`).
   *
   * It is the *same* components the columns are made of — `Sidebar`,
   * `ArticleList`, `ReaderPane` — so the list keeps its rows, its scroll and its
   * place, and a post is opened by the same code whether it is on a phone or in
   * the third column of a desktop window.
   *
   * This component is mounted only while the stack is being drawn (see
   * `slidesInPortrait`). Portrait with the `single` preference and every
   * landscape or desktop frame keep the grid in `Main.svelte` exactly as it
   * was, which is what lets the one-pane walk stay untouched.
   */
  import { onMount } from "svelte";

  import ArticleList from "./ArticleList.svelte";
  import BuzzList from "./BuzzList.svelte";
  import VideosList from "./VideosList.svelte";
  import BuzzCoverage from "./BuzzCoverage.svelte";
  import { buzz } from "../state/buzz.svelte";
  import { videos } from "../state/videos.svelte";
  import ReaderPane from "./ReaderPane.svelte";
  import Sidebar from "./Sidebar.svelte";
  import { motionEase, motionMs } from "../lib/panes";
  import { isTauri } from "../lib/platform";
  import { layout } from "../state/layout.svelte";
  import { reader } from "../state/reader.svelte";
  import { chrome } from "../state/chrome.svelte";
  import { EDGE, offsetFor, type MobileNavState, type MobilePane } from "../state/mobile-nav.svelte";

  let {
    nav,
    /**
     * The frame itself, handed up as it mounts and taken back as it goes.
     *
     * The layout's ResizeObserver watches the pane container, and this is that
     * element while the stack is what is drawn: without it a phone in the stack
     * would stop reporting its width on the way into landscape, and the mode
     * would stay at one column — the desktop three-pane layout would never
     * arrive after a rotation. A callback rather than a bindable prop because
     * what the parent wants is a measurement of an element it does not own, and
     * a written-back prop is the kind of thing that fails silently.
     */
    onframe,
    onClose,
    onLock,
  }: {
    nav: MobileNavState;
    onframe?: (element: HTMLElement | null) => void;
    onClose?: () => void;
    onLock?: () => void;
  } = $props();

  let frameEl = $state<HTMLElement | null>(null);

  $effect(() => {
    const element = frameEl;
    onframe?.(element);
    return () => {
      if (element !== null) onframe?.(null);
    };
  });

  /**
   * The pane in front. Read through a getter so the effect below is plain.
   */
  const showing = $derived(nav.showing);

  /**
   * The reader's level, followed.
   *
   * Only a *change* of it is acted on, and that is deliberate: a feed being
   * picked changes the stream, not whether an article is open, so the feeds
   * overlay is left in front and another feed can be picked. Choosing a post is
   * a change, and the article that was chosen comes to the front — including
   * when the reader was already article-deep and the list was peeking over the
   * old one.
   */
  let wasReading = reader.selectedId !== null;

  $effect(() => {
    const reading = reader.selectedId !== null;
    if (reading === wasReading) return;
    wasReading = reading;
    if (reading) {
      nav.landOnArticle();
      return;
    }
    nav.syncReading(false);
  });

  onMount(() => {
    // A stack opened with a post already on screen starts on the article, not
    // on a list the reader is not looking at.
    nav.syncReading(reader.selectedId !== null);

    window.addEventListener("popstate", onPopState);
    const stopBack = watchAndroidBack();

    return () => {
      window.removeEventListener("popstate", onPopState);
      stopBack();
    };
  });

  /**
   * One layer outward, as every back gesture asks for it.
   *
   * The stack answers the layers it owns and says so; at the root it says
   * `app`, and whatever pressed back decides what that means. The article is
   * closed through the reader, because closing it is the reader's business and
   * the base follows on its own (`syncReading`).
   *
   * This is the only place the stack consumes a back press, and it is the same
   * `nav.back()` the bar's step and the system key call: one decision, so the
   * gesture and the button cannot disagree about which layer is next.
   */
  function stepOut(): boolean {
    const step = nav.back();
    if (step === "article") {
      reader.closeReader();
      return true;
    }
    if (step === "overlay") return true;
    // A feed unfolded in the tree is a layer you went into, so it is a layer
    // back goes out of — before the panes, after the article. The swipe and the
    // system key take it the same way (owner, 2026-11-07: "I want my swipe
    // gesture for going back to also work for collapsing the feed I'm on in one
    // pane view").
    if (reader.expandedFeedId !== null) {
      reader.setExpandedFeed(null);
      return true;
    }
    return false;
  }

  /* ------------------------------------------------------------------ *
   * Android's back button
   *
   * Registering a handler takes the shell's default behaviour over, so the root
   * case has to be answered here too: the webview's own history if it has any,
   * and otherwise the app leaves, which is what the key does on Android when
   * there is nowhere left to go inside the app.
   * ------------------------------------------------------------------ */
  function watchAndroidBack(): () => void {
    if (!isTauri()) return () => {};
    let gone = false;
    let unregister: (() => void) | null = null;
    void (async () => {
      try {
        const { onBackButtonPress, exit } = await import("@tauri-apps/api/app");
        const listener = await onBackButtonPress(({ canGoBack }) => {
          if (stepOut()) return;
          if (canGoBack) {
            window.history.back();
            return;
          }
          void exit(0);
        });
        if (gone) {
          void listener.unregister();
          return;
        }
        unregister = () => void listener.unregister();
      } catch {
        // No shell to ask: the gesture and the bar are still there.
      }
    })();
    return () => {
      gone = true;
      unregister?.();
      unregister = null;
    };
  }

  /**
   * One history entry, armed while the stack has a layer to unwind.
   *
   * A browser — and the Android webview behind a shell that does not report its
   * back key — answers the system gesture with `history.back()`. The stack
   * spends that press on its own outermost layer and arms another while there
   * is one left, so back walks article → posts → app rather than leaving the
   * page from wherever you are. Exactly one entry is held: the press and the
   * re-arm are one each, and a stack with nothing left in front holds none, so
   * the next press is the app's.
   */
  let armed = false;

  $effect(() => {
    if (nav.depth === 0 || armed) return;
    armed = true;
    window.history.pushState({ hardlyreader: "stack" }, "");
  });

  function onPopState(): void {
    if (!armed) return;
    armed = false;
    stepOut();
  }

  /* ------------------------------------------------------------------ *
   * The edge swipe
   *
   * A gesture that starts against the left edge, travels mostly sideways, and
   * is deliberate. Everything else is not this component's: a vertical drag is
   * the reader's scroll, a pull down from the top is pull-to-refresh, and the
   * scroll-to-advance at the end of a post is the article's own. Nothing here
   * calls `preventDefault`, so a gesture this component does not claim keeps
   * doing exactly what it did before the stack existed — and the edge band is
   * narrow for the same reason: 28px is where the system's own back gesture
   * lives, and nowhere else.
   * ------------------------------------------------------------------ */
  let swipe: { x: number; y: number; at: number } | null = null;

  function ontouchstart(event: TouchEvent): void {
    // Off in Settings means the gesture is not armed at all: nothing is recorded,
    // so nothing can be claimed on the way out.
    if (!chrome.gestures.paneSwipe) {
      swipe = null;
      return;
    }
    if (event.touches.length !== 1) {
      swipe = null;
      return;
    }
    const touch = event.touches[0];
    // Not near the edge: not ours. Left `null` rather than recorded-and-ignored
    // so a gesture that starts mid-screen can never be claimed on its way out.
    if (touch.clientX > EDGE) {
      swipe = null;
      return;
    }
    swipe = { x: touch.clientX, y: touch.clientY, at: Date.now() };
  }

  function ontouchend(event: TouchEvent): void {
    const start = swipe;
    swipe = null;
    if (start === null || event.changedTouches.length !== 1) return;
    const touch = event.changedTouches[0];
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    // A thumb, not a twitch; sideways, not a diagonal scroll; and a gesture,
    // not a hold.
    if (Math.abs(dx) < 64) return;
    if (Math.abs(dx) < Math.abs(dy) * 1.6) return;
    if (Date.now() - start.at > 800) return;
    // Rightwards is the back direction — the one the system's own gesture and
    // the bar's step take — so it is the same step: one layer out, and at the
    // root the pane behind comes forward, which is what `stepOut` leaves to the
    // caller when it says `app`.
    //
    // From an article this closes the article, exactly as the bar's `‹` does.
    // It used to slide the posts over it instead — a peek that kept the article
    // open behind the list — which was a second answer to the same press, and
    // the one thing this layer must not have. Back is the article's own close
    // everywhere else in the app; the gesture is no longer the exception.
    if (dx > 0) {
      if (!stepOut()) nav.openPrevious();
      return;
    }
    // Leftwards pushes an open overlay back out to what it covered; with no
    // overlay it is the mirror of the back swipe and re-enters the article just
    // left (or the first post), so posts → article answers a left swipe too.
    if (nav.closeOverlay()) return;
    if (reader.selectedId === null) void reader.reenter();
  }

  /** The panes, in the order the layout numbers them. */
  const panes: MobilePane[] = [1, 2, 3];
</script>

<div
  class="stack"
  style:--slide-ms={`${motionMs(layout.motion)}ms`}
  style:--slide-ease={motionEase(layout.motion)}
>
  <!-- No second bar, and no floating button either. The one step out of a slid
       pane is the phone bar's own left control (`PhoneHeader`), which reads the
       same `mobileNav` and therefore names the same destination. The strike
       that used to live here took 42px off the pane whenever a layer opened and
       gave the screen two back controls in the same column; the bar can already
       describe this state (`atRoot` is false whenever `depth` is 1 or more). -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="frame" bind:this={frameEl} {ontouchstart} {ontouchend}>
    {#each panes as pane (pane)}
      <!-- Every layer is mounted, always: the pane behind the one in front is
           what the slide uncovers, and a layer built at the end of a gesture
           would arrive empty. Hidden ones are `inert`, so the tab order and the
           screen reader follow the pane that is actually in front. -->
      <section
        class="layer stack-scroller"
        class:front={showing === pane}
        class:behind={pane < showing}
        class:ahead={pane > showing}
        style:transform={`translateX(${offsetFor(showing, pane)}%)`}
        style:z-index={3 - Math.abs(pane - showing)}
        aria-hidden={showing !== pane}
        inert={showing !== pane}
      >
        {#if pane === 1}
          <!-- No inline posts here: the posts are pane two, and a feed tap opens
               them into their own layer rather than unfolding them under the
               row. -->
          <Sidebar inlinePosts={false} />
        {:else if pane === 2}
          {#if buzz.active}
            <BuzzList />
          {:else if videos.active}
            <VideosList />
          {:else}
            <ArticleList />
          {/if}
        {:else}
          {#if buzz.coverageOpen && reader.selectedId === null}
            <BuzzCoverage />
          {:else}
            <ReaderPane {onClose} {onLock} />
          {/if}
        {/if}
      </section>
    {/each}
  </div>
</div>

<style>
  .stack {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 0;
    overflow: hidden;
  }

  .frame {
    position: relative;
    flex: 1;
    min-height: 0;
    overflow: hidden;
  }

  /* One pane wide each, and moved rather than resized: the layer occupies the
     frame and the transform is what puts it where it belongs. `translateX` is a
     percentage of the layer's own width, which is the frame's, so the same
     offsets hold on any phone.

     `stack-scroller` (in app.css, phones only) is the home-indicator inset: it
     pads this layer's bottom, so the layer's own background paints the strip
     under the indicator and the pane inside it stops above it. On the layer and
     not on `.frame` for exactly that reason — padding on the frame would shrink
     the layer's containing block and leave the page colour in the strip. */
  .layer {
    position: absolute;
    inset: 0;
    display: flex;
    min-width: 0;
    overflow: hidden;
    /* Panes slide side by side, never over each other, so a thinned layer shows
       the ground rather than the pane it replaced. */
    background: var(--pane-fill, var(--bg));
    transition: transform var(--slide-ms, 0ms) var(--slide-ease, ease);
  }

  .layer > :global(*) {
    flex: 1 1 auto;
    min-width: 0;
    min-height: 0;
  }

  /* The pane behind the one in front is a sliver at the left edge: it is the
     affordance for the edge swipe, and dimmed so it reads as behind rather than
     as a second column. The pane ahead is off screen; dimming it as well costs
     nothing and keeps the shadow arithmetic in one place. */
  .layer.behind::after,
  .layer.ahead::after {
    content: "";
    position: absolute;
    inset: 0;
    background: rgb(0 0 0 / 0.24);
    pointer-events: none;
  }

  .layer.front::after {
    content: none;
  }

  /* A layer that is not in front is not a surface: it cannot be touched, it is
     not in the tab order, and `inert` says the same thing to assistive tech.
     This is what stops a tap aimed at the pane in front landing on the one
     behind it while the slide is still running. */
  .layer:not(.front) {
    pointer-events: none;
  }

  /* Asked for no motion: the layer changes in one frame, which is a cut, not a
     broken slide. */
  @media (prefers-reduced-motion: reduce) {
    .layer {
      transition: none;
    }
  }
</style>
