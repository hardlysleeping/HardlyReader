<script lang="ts">
  import type { StreamItem } from "../api/freshrss";
  import { isRead, isStarred } from "../api/freshrss";
  import { authorOf, bylineOf, bylineTitle, feedNameOf } from "../lib/byline";
  import { plainPreview, relativeTime } from "../lib/format";
  import { layout } from "../state/layout.svelte";
  import { cropVariant, imagesOf, panelsOf, thumbnailOf, type ThumbSource } from "../lib/thumb";
  import RowCurve from "./RowCurve.svelte";
  import InlineArticle from "./InlineArticle.svelte";
  import {
    filterWords,
    isFilterOff,
    nextReadFilter,
    nextStarFilter,
    READ_FILTER_LABELS,
    READ_FILTER_TITLES,
    STAR_FILTER_LABELS,
    STAR_FILTER_TITLES,
  } from "../lib/article-filter";
  import {
    CARD_WINDOW,
    CARD_SIZE_LABELS,
    CARD_SIZE_TITLES,
    CARD_SIZES,
    GRID_COLUMN_MAX,
    GRID_COLUMN_MIN,
    gridColumnValue,
    GRID_COLUMNS_DEFAULT,
    LIST_VIEWS,
    LIST_VIEW_LABELS,
    LIST_VIEW_TITLES,
    gridIsSquare,
    gridTemplate,
    isListView,
    picturePlacement,
    showsPreview,
    turnCorners,
    type ListView,
  } from "../lib/list-view";
  import { near } from "../lib/near-view";
  import { scrollPagination } from "../lib/scroll-pagination";
  import { CARD_SPRING, cardSpring } from "../lib/card-spring";
  import { canFitWindow, fitCardToWindow, fitWindowTo, screenSize } from "../lib/window-fit";
  import { openExternal } from "../lib/open-external";
  import { isExternalHttp } from "../lib/sanitize";
  import { tabbed, tabbedAccounts, type Tabbed } from "../lib/date-tabs";
  import { pullDown } from "../lib/pull";
  import { armsLongPress, LongPressTracker, realTimers } from "../lib/contextmenu";
  import { framesOf } from "../lib/carousel";
  import { carousel } from "../state/carousel.svelte";
  import { pullLabels } from "../lib/gestures";
  import { chrome } from "../state/chrome.svelte";
  import {
    GESTURE_GAP_MS,
    LIST_GESTURE_GAP_MS,
    SETTLE_MS,
    accumulate,
    isNewGesture,
    progressOf,
    shouldAdvance,
    thresholdFor,
  } from "../lib/scroll-advance";
  import { articleQueue, candidateFor } from "../lib/extract-queue";
  import { ledger } from "../lib/extract-ledger";
  import { wantsFullText } from "../lib/full-text";
  import { bodies } from "../state/bodies.svelte";
  import { picture as drawPicture, pictures as pictureCache } from "../state/pictures.svelte";
  import { reader, type ReaderState } from "../state/reader.svelte";
  import ListControls from "./ListControls.svelte";
  import { reading } from "../state/reading.svelte";
  import { MARKER_PATH, pinWords } from "../lib/theme";
  import { thumbnailFirst } from "../lib/images";

  /**
   * `nested` renders this list as a block under its feed row instead of as a
   * column of its own — the one-pane feed list, and the phone.
   *
   * Same component, same rows, same star and read toggles, same four views and
   * the same header: the one-pane posts used to be a second, smaller
   * implementation with a title, a time and a picture, which is why a phone had
   * no way to star a post and no way to change how the posts were drawn.
   */
  let {
    onOpen,
    nested = false,
    store = reader,
  }: {
    onOpen?: () => void;
    nested?: boolean;
    /**
     * The reader this column draws.
     *
     * The account's own by default, so every existing caller is unchanged. A
     * split hands its pane's reader in here: same rows, same views, same star
     * and read toggles, and the posts the pane is holding rather than the
     * sidebar's.
     */
    store?: ReaderState;
  } = $props();

  /**
   * The post's opening words. A row shows a line or two under the headline; a
   * card has a whole picture's worth of width and three or four lines of room
   * under it, so the same stub of text there was a card that looked like a row
   * with a picture stuck on top. The card takes a longer cut of the same text.
   */
  function summary(item: StreamItem, limit = 160): string {
    return plainPreview(item.summary?.content ?? item.content?.content, limit);
  }

  /*
   * The picture a row shows, worked out once per post. Regexes over the body
   * HTML are cheap but not free, and a list re-renders on every scroll tick
   * and read mark, so the answer is remembered against the item object itself.
   */
  const thumbnails = new WeakMap<StreamItem, string | null>();

  function thumbnail(item: StreamItem): string | null {
    const known = thumbnails.get(item);
    if (known !== undefined) return known;
    const found = thumbnailOf(item as ThumbSource).url;
    thumbnails.set(item, found);
    return found;
  }

  /** A hotlinked picture that fails is dropped, not left as a broken box. */
  let broken = $state<string[]>([]);

  /**
   * A post's pictures, when it has more than one.
   *
   * Comics Kingdom publishes a strip as separate "Panel 1", "Panel 2" images
   * and a webcomic can be a page of several; either way the card used to show
   * the first and hide the rest. Cards now flip through them instead of opening
   * the post. A single-picture post is not in this map at all.
   */
  const pictureLists = new WeakMap<StreamItem, string[]>();

  function pictures(item: StreamItem): string[] {
    if (view !== "cards") return [];
    const known = pictureLists.get(item);
    if (known !== undefined) return known;
    const panels = panelsOf(item as ThumbSource);
    const found = panels.length > 1 ? panels : imagesOf(item as ThumbSource);
    const list = found.length > 1 ? found : [];
    pictureLists.set(item, list);
    return list;
  }

  /**
   * How wide each of a card's pictures is, against the widest one in the post.
   *
   * A syndicated strip often draws its panels at different pixel widths —
   * two of them might be 997 and 933 — so fitting each to the card's width drew the
   * narrower panel at a slightly larger scale and the comic jumped in size when
   * flipped. Scaling every picture by the same factor keeps one zoom for the
   * whole strip; the narrower panel is simply narrower on the card.
   */
  let stripScales = $state<Record<string, { widest: number; widths: number[] }>>({});
  const measuredStrips = new Set<string>();

  function measureStrip(item: StreamItem, list: string[]): void {
    if (measuredStrips.has(item.id)) return;
    measuredStrips.add(item.id);
    void Promise.all(
      list.map(
        (src) =>
          new Promise<number | null>((resolve) => {
            const probe = new Image();
            probe.referrerPolicy = "no-referrer";
            probe.onload = () => resolve(probe.naturalWidth || null);
            probe.onerror = () => resolve(null);
            probe.src = src;
          }),
      ),
    ).then((widths) => {
      const known = widths.filter((width): width is number => width !== null);
      if (known.length === 0) return;
      const widest = Math.max(...known);
      stripScales = {
        ...stripScales,
        [item.id]: { widest, widths: widths.map((width) => width ?? widest) },
      };
    });
  }

  /** Which picture of the post is showing; a post is at its first until flipped. */
  let pages = $state<Record<string, number>>({});

  function pageOf(item: StreamItem, count: number): number {
    return Math.min(Math.max(pages[item.id] ?? 0, 0), count - 1);
  }

  /**
   * Dragging a card sideways turns its pictures.
   *
   * The pointer has to travel horizontally further than it travels vertically
   * before this counts as a swipe, or scrolling the list would turn pages. A
   * swipe also has to swallow the click that follows it: the card is one big
   * button, and finishing a drag over the picture must not open the post.
   */
  const SWIPE_START = 12;
  const SWIPE_TURN = 36;
  let dragging: { x: number; y: number; sideways: boolean } | null = null;
  let swipeAt = 0;

  function dragStart(event: PointerEvent, count: number): void {
    if (count < 2 || (event.pointerType === "mouse" && event.button !== 0)) return;
    dragging = { x: event.clientX, y: event.clientY, sideways: false };
  }

  function dragMove(event: PointerEvent): void {
    if (dragging === null) return;
    const dx = event.clientX - dragging.x;
    const dy = event.clientY - dragging.y;
    if (!dragging.sideways) {
      if (Math.abs(dx) < SWIPE_START && Math.abs(dy) < SWIPE_START) return;
      // Mostly vertical: this is the list scrolling, not a page turn.
      if (Math.abs(dx) <= Math.abs(dy)) {
        dragging = null;
        return;
      }
      dragging.sideways = true;
    }
    event.preventDefault();
  }

  function dragEnd(event: PointerEvent, item: StreamItem, count: number): void {
    const moved = dragging;
    dragging = null;
    if (moved === null || !moved.sideways) return;
    const dx = event.clientX - moved.x;
    if (Math.abs(dx) < SWIPE_TURN) return;
    flip(event, item, count, dx < 0 ? 1 : -1);
    swipeAt = Date.now();
  }

  /**
   * The swipe, as an action rather than handler attributes: the row is a plain
   * element holding the card's button, and listeners say what they are without
   * asking the row to claim a role it does not have.
   */
  function swipePages(node: HTMLElement, initial: { item: StreamItem; count: number }) {
    let params = initial;
    const down = (event: PointerEvent) => dragStart(event, params.count);
    const move = (event: PointerEvent) => dragMove(event);
    const up = (event: PointerEvent) => dragEnd(event, params.item, params.count);
    const cancel = () => {
      dragging = null;
    };
    node.addEventListener("pointerdown", down);
    node.addEventListener("pointermove", move);
    node.addEventListener("pointerup", up);
    node.addEventListener("pointercancel", cancel);
    return {
      update(next: { item: StreamItem; count: number }) {
        params = next;
      },
      destroy() {
        node.removeEventListener("pointerdown", down);
        node.removeEventListener("pointermove", move);
        node.removeEventListener("pointerup", up);
        node.removeEventListener("pointercancel", cancel);
      },
    };
  }

  /**
   * What the pull says, in the words of the answer it was given.
   *
   * Read here rather than in the action so the capsule cannot promise one thing
   * and do another: the label and the callback are the same setting.
   */
  const pullWords = $derived(pullLabels(chrome.gestures.pull));

  /** A click within a moment of a swipe is the end of that swipe, not a tap. */
  function openedByTap(item: StreamItem, event?: MouseEvent): void {
    if (Date.now() - swipeAt < 400) return;
    if (gridPressHeld) {
      gridPressHeld = false;
      return;
    }
    // A grid tile is a picture over its words: the picture opens the viewer,
    // while the title and body under it open the post. A tap anywhere outside
    // the picture (and a keyboard press, which has no picture target) opens
    // the post, so the words always mean the article.
    if (view === "grid" && event) {
      const target = event.target instanceof Element ? event.target.closest(".lead") : null;
      if (target !== null && openPictures(item)) return;
    }
    open(item);
  }

  /**
   * The fullscreen viewer, over the posts this list is drawing.
   *
   * The frames are taken at the press rather than queried by the viewer, so the
   * walk is exactly what the grid shows — same filter, same order, same posts —
   * and star/read go through this list's reader, not the account's.
   */
  function openPictures(item: StreamItem): boolean {
    const items = store.listItems;
    const frames = framesOf(items, (post) => pixelOf(post));
    return carousel.show(store, frames, item.id);
  }

  /** A tile's own picture, worked out once per post like the row's. */
  function pixelOf(item: StreamItem): string | null {
    return thumbnail(item);
  }

  /**
   * A long press on a grid tile is the post, as it always was.
   *
   * The tracker is the sidebar's: same delay, same tolerance, same "a drag
   * cancels it" rule, so a held tile cannot mean two things at once.
   */
  let gridPress: LongPressTracker | null = null;
  let gridPressHeld = false;

  function onTilePointerDown(event: PointerEvent, item: StreamItem): void {
    if (view !== "grid") return;
    if (!armsLongPress(event.pointerType)) return;
    gridPressHeld = false;
    gridPress?.cancel();
    gridPress = new LongPressTracker(
      () => {
        gridPressHeld = true;
        open(item);
      },
      realTimers,
      chrome.gestures.longPressMs,
    );
    gridPress.start({
      pointerType: event.pointerType,
      clientX: event.clientX,
      clientY: event.clientY,
    });
  }

  function onTilePointerMove(event: PointerEvent): void {
    gridPress?.move({ pointerType: event.pointerType, clientX: event.clientX, clientY: event.clientY });
  }

  function onTilePointerUp(): void {
    gridPress?.cancel();
  }

  /**
   * Step the card's pictures without opening the post.
   *
   * The card is one big button, so a click on a clicker has to stop there or
   * flipping a strip would open the article instead.
   */
  function keyFlip(event: KeyboardEvent, item: StreamItem, count: number, step: number): void {
    if (event.key !== "Enter" && event.key !== " ") return;
    flip(event, item, count, step);
  }

  function flip(event: Event, item: StreamItem, count: number, step: number): void {
    event.preventDefault();
    event.stopPropagation();
    pages = { ...pages, [item.id]: (pageOf(item, count) + step + count) % count };
  }

  function fail(id: string): void {
    broken = [...broken, id];
  }

  /**
   * A picture sharpened to full size that the publisher then refuses falls back
   * to the crop the feed named: a small comic beats no comic.
   */
  let downgraded = $state<Record<string, string>>({});

  function shown(url: string): string {
    return downgraded[url] ?? url;
  }

  function refuse(item: StreamItem, event: Event, url: string): void {
    const crop = cropVariant(url);
    if (crop !== null && downgraded[url] === undefined) {
      downgraded = { ...downgraded, [url]: crop };
      return;
    }
    if (event.currentTarget instanceof HTMLImageElement) event.currentTarget.src = "";
    fail(item.id);
  }

  /**
   * The filters are global on purpose: they are how you are reading, so they
   * follow you into every feed rather than being re-set on each one.
   */
  function clearFilters() {
    reading.setReadFilter("off");
    reading.setStarFilter("off");
  }

  /** The shape of this column, global for the same reason as the filter. */
  const view = $derived(reading.listView);

  /**
   * How far this view's rows turn.
   *
   * Two stored radii, one drawn: the pill's right-hand corners when the rows are
   * pills, the foot's bottom corners when they turn at the foot. Read here rather
   * than in the stylesheet because the list is the only element that can carry
   * it, and a custom property is what lets one slider reach every row.
   */
  const rowTurn = $derived(reading.rowsEnd === "half" ? reading.curveHalf : reading.curvePill);

  /**
   * The four radii the rows turn, in the direction the reader asked for.
   *
   * Computed once and handed to CSS as custom properties, so the row and the accent painted over it
   * cannot disagree about where the curve is — they are the same four numbers, and the vertical one
   * is clamped to half the row (see `turnCorners`).
   */
  const corners = $derived(
    turnCorners(
      reading.rowsEnd === "half" ? "foot" : "pill",
      rowTurn,
      reading.turnSide,
      reading.turnEdge,
    ),
  );

  /**
   * Which date tabs are shut.
   *
   * A tab is a thing you put away, so this is only what the reader closed: the
   * default is everything open, and a key that is not in here is unfolded.
   */
  let closedTabs = $state(new Set<string>());

  /** The date tabs the reader shut, by key. Toggling copies: a Set in place is not a change. */
  function toggleTab(key: string) {
    const next = new Set(closedTabs);
    if (!next.delete(key)) next.add(key);
    closedTabs = next;
  }

  /**
   * What the list draws: the posts, with a month and a week tab before the runs
   * they cover.
   *
   * Only the list view folds its dates — the regular rows, the cards and the
   * grid are read by the shape of what is in them, and a tab between two cards
   * would break the page of them. Every other view gets the bare posts.
   */
  // More than one account in the column: each gets a heading, with its own months and
  // weeks under it. One account draws exactly what it always drew — the headings are
  // for telling accounts apart, and there is nothing to tell apart.
  const sections = $derived(store.listSections);

  const entries = $derived<Tabbed<StreamItem>[]>(
    view === "list"
      ? sections.length > 0
        ? tabbedAccounts(sections, closedTabs)
        : tabbed(store.listItems, closedTabs)
      : store.listItems.map((item) => ({ kind: "post" as const, item })),
  );


  /**
   * Which rows are close to the viewport. Only those draw a picture.
   *
   * The list has to stay instant when its view changes, and the one thing a view
   * change does that costs real time is hand the engine a screenful of photos it
   * has never decoded: the cards markup holds an `<img>`, so choosing Cards
   * created every picture in the list at once. In the native window that was
   * enough to stop it answering at all.
   */
  let nearIds = $state<Record<string, boolean>>({});

  /*
   * Cards that have been asked to load ahead of being scrolled to.
   *
   * The observer only calls a row near when it comes within 400px of the port,
   * which a card taller than the pane never is: step onto one of those and you
   * landed on a blank card that then filled in. Stepping knows exactly which
   * card is next, so it can say so first — and only the next one or two are
   * ever held, so a long feed does not load forty full-size pictures.
   */
  let aheadIds = $state<Record<string, true>>({});

  /** Load the pictures of the posts that come after this one. */
  function prefetchFrom(id: string | undefined): void {
    const items = store.listItems;
    const index = items.findIndex((candidate) => candidate.id === id);
    if (index < 0) {
      aheadIds = {};
      return;
    }
    const next: Record<string, true> = {};
    for (const step of [1, 2]) {
      const item = items[index + step];
      if (!item) continue;
      next[item.id] = true;
      warm(item);
    }
    aheadIds = next;
  }

  const loadNow = (id: string): boolean => nearIds[id] === true || aheadIds[id] === true;

  /**
   * The posts a step ahead, prepared while the reader is still on this one.
   *
   * The list already warms the pictures of the next card or two; this is the same
   * idea for the article itself. `extractFor()` remembers the page it fetched, so
   * a post prepared here opens its article rather than the feed's summary — and
   * nothing waits for it: the plan is set and the press that follows finds the
   * page on hand, or fetches it exactly as it would have.
   *
   * It starts past the open post, or at the first post near the viewport when
   * nothing is open, so scrolling the list does not leave three prepared posts a
   * screenful behind. The queue never prepares the post being read — the pane is
   * already fetching that one — and `wantsFullText()` is the pane's own answer to
   * "would this post's page be shown at all", asked here so a feed put back on its
   * own text costs no request.
   */
  $effect(() => {
    const items = store.listItems;
    const open =
      store.selectedId === null
        ? -1
        : items.findIndex((item) => item.id === store.selectedId);
    // Past the post in hand — the pane is already fetching that one — or at the
    // first post on screen when nothing is open. A list too short to have
    // measured anything yet starts at the top, which is what is on screen then.
    const start = open >= 0 ? open + 1 : Math.max(0, items.findIndex((item) => nearIds[item.id] === true));
    // "Ahead" in Settings → Aa → Saved text is the reader saying they want the
    // posts they are about to reach already on disk. It is the same queue and the
    // same rule — it just also counts as an answer for a post whose text the
    // feed already sent whole, because there is no other way to keep a body than
    // to fetch the page it lives on.
    const accountWide = reading.extract || bodies.ahead;
    const byId = new Map(items.map((item) => [item.id, item]));
    articleQueue.prepare(
      items.map((item) =>
        candidateFor(item.id, item.alternate?.[0]?.href ?? item.canonical?.[0]?.href ?? ""),
      ),
      start,
      (candidate) => {
        const item = byId.get(candidate.id);
        if (item === undefined) return false;
        const feedId = item.origin?.streamId ?? null;
        return wantsFullText({
          post: ledger.choice(candidate.id),
          feed: store.feedExtract(feedId),
          accountWide,
          remembered: store.feedTruncated(feedId),
          // The feed's own markup, unsanitised: this decides one fetch, and
          // `looksTruncated()` reads words and a marker, neither of which
          // sanitising changes. Sanitising ten posts per step is not worth that
          // nothing.
          html: item.content?.content ?? item.summary?.content ?? "",
        });
      },
    );
  });

  /**
   * Start the fetch the card will want, so arriving there is not a blank.
   *
   * It goes through the picture cache rather than through a bare `Image`: a
   * picture warmed here is fetched once, downscaled to the row's box and kept, so
   * the scroll that arrives at the card draws it from this device — and the
   * second scroll to the same card costs nothing at all.
   */
  function warm(item: StreamItem): void {
    const strip = pictures(item);
    const first = strip.length > 0 ? strip : [thumbnail(item) ?? ""];
    // Thumbnails first: a strip's next panel is one flip away and costs ten
    // kilobytes, where a lead picture costs a megabyte and is not drawn until the
    // post is opened. The order and the cap are the policy's, not this file's.
    const wishes = thumbnailFirst(
      first.map((url) => ({ url: shown(url), variant: "thumb" as const })),
    );
    for (const wish of wishes) pictureCache.preload(wish.url, wish.variant);
  }
  const markNear = (id: string, isNear: boolean): void => {
    if ((nearIds[id] === true) === isNear) return;
    if (isNear) nearIds[id] = true;
    else delete nearIds[id];
  };

  /** The scroll port the rows are measured against. */
  let itemsEl = $state<HTMLElement | null>(null);

  /* A card that fits the pane is stepped by the notch: one push, one card.
   * A card taller than the pane is a page, and a page is read like an article
   * — the wheel scrolls it, and only a push past the edge it is heading for
   * turns to the next card. Stepping those made a page and a half of comic
   * unreachable by wheel: every notch teleported the whole card past.
   *
   * The two gestures need different quiet windows. A wheel notching over a
   * card that fits has to be told apart from a slow two-finger scroll, which
   * sends its deltas hundreds of milliseconds apart (`LIST_GESTURE_GAP_MS`).
   * The pull at a page's edge is the article pane's, and it fills over many
   * deltas of one push, so it uses the article's own gap (`GESTURE_GAP_MS`). */
  let listWheelAt = Number.NaN;
  let listStepSpent = false;
  let stepTimer: ReturnType<typeof setTimeout> | null = null;

  /** Wheel travel accumulated past the edge of a card taller than the pane. */
  let listPull = $state(0);
  let listPullTimer: ReturnType<typeof setTimeout> | null = null;
  /** The same effort the article pane uses, so one setting shapes both. */
  const listThreshold = $derived(thresholdFor(reading.scrollEffort));

  /** Let go of a half-made pull: the line fades and the next push starts fresh. */
  function resetListPull(): void {
    if (listPullTimer !== null) {
      clearTimeout(listPullTimer);
      listPullTimer = null;
    }
    if (listPull !== 0) listPull = 0;
  }

  /** The rows, in order, as elements carrying their post's id. */
  function cardRows(): HTMLElement[] {
    const el = itemsEl;
    if (!el) return [];
    return Array.from(el.querySelectorAll<HTMLElement>(".row[data-id]"));
  }

  /**
   * The box the cards are actually scrolled in.
   *
   * As a pane of its own this list is its own port, and `itemsEl` is it. Nested
   * under a feed row — the one-pane layout, where the list hangs under the feed
   * it belongs to — the list is only a block: it has `overflow: visible`, no
   * height of its own and no scrollbar, and the sidebar's feed box is what
   * moves. Measuring and scrolling `itemsEl` there measured the whole column as
   * if it were a pane the height of its content, so every card "fit" and the
   * wheel took the delta for a step and then wrote the scroll to an element that
   * cannot scroll — which is why the wheel did nothing at all in one-pane cards
   * while the drag, which moves the sidebar itself, still worked. The nearest
   * scrollable ancestor is the port in that case.
   */
  function scrollPort(): HTMLElement | null {
    const el = itemsEl;
    if (el === null || !nested) return el;
    let loose: HTMLElement | null = null;
    for (let p = el.parentElement; p !== null; p = p.parentElement) {
      const overflowY = getComputedStyle(p).overflowY;
      if (overflowY !== "auto" && overflowY !== "scroll") continue;
      if (p.scrollHeight > p.clientHeight + 1) return p;
      loose ??= p;
    }
    return loose ?? el;
  }

  /**
   * The card in the middle of the pane: the one being read.
   *
   * The nearest card to the middle, by the distance from the pane's middle to
   * the card's own middle — not "the first card whose bottom is past the
   * middle". Those two disagree exactly when the middle falls in a gap between
   * two cards, and there it is not a toss-up: the first-bottom test answers with
   * the card *below* the middle, which is the next one along, not the one you
   * are looking at. Since a wheel step is `current + 1`, being one card out here
   * lands two cards along — the skip — every time the column settled a few
   * pixels off centre, which it does whenever a picture resizes under it after
   * the thread has already been centred.
   */
  function currentCard(): HTMLElement | null {
    const el = scrollPort();
    if (!el) return null;
    const middle = el.getBoundingClientRect().top + el.clientHeight / 2;
    let best: HTMLElement | null = null;
    let bestDistance = Infinity;
    for (const row of cardRows()) {
      const box = row.getBoundingClientRect();
      // A card the middle of the pane falls inside is the card being read, and
      // it answers first. Cards are not one size — a comic's card is as tall as
      // its page — so "nearest centre" is a poor tie-break: standing at the
      // bottom of a tall card, its own centre and the next card's are the same
      // distance from the middle, and the step went backwards or forwards
      // depending on which won a rounding. The covering test has one answer.
      if (box.top <= middle && box.bottom >= middle) return row;
      const distance = Math.abs(box.top + box.height / 2 - middle);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = row;
      }
    }
    return best;
  }

  /** A card that fits the pane, so the whole of it is on screen at once. */
  function cardFits(row: HTMLElement): boolean {
    const el = scrollPort();
    if (!el) return false;
    return row.getBoundingClientRect().height <= el.clientHeight + 1;
  }

  /**
   * Whether the card's picture has landed. A post without one counts: its card
   * is the height of its words and that height is the whole truth about it.
   *
   * A card with a picture mounts at the height of its words and grows to the
   * height of its page when the picture decodes, so between those two moments
   * it measures as a card that fits — and a card that fits is turned by the
   * notch. That would turn a page the reader had not read yet, which is the
   * jump this whole branch exists to stop. Until the picture is there the notch
   * belongs to the column, and scrolling the card into view is what loads it.
   */
  function pictureLanded(row: HTMLElement): boolean {
    const img = row.querySelector<HTMLImageElement>(".lead img");
    return img === null || (img.complete && img.naturalHeight > 0);
  }

  /**
   * Whether the card in the middle is too tall for the pane.
   *
   * Snapping is a promise that letting go finishes the gesture: the card you
   * were halfway through becomes the card you are on. That promise is wrong for
   * a strip taller than the pane, where letting go mid-comic must stay
   * mid-comic. So the column drops scroll snapping while one of those is in the
   * middle and takes it back when the next card fits. The CSS reads this off a
   * data attribute; the value only changes when it has to.
   */
  let tallCard = $state(false);
  let snapFrame = 0;
  /**
   * The card the pane is holding in the middle.
   *
   * Read posts are dimmed by 0.48 everywhere — a list of comics that were all
   * read, as a back-catalogue is, is then a list of dim cards. The one in the
   * middle is the one being read, so it keeps its full weight and the dimming
   * around it says which card that is.
   */
  let heldId = $state<string | null>(null);

  /**
   * The last step the column has placed.
   *
   * The key map's ↓/↑ step the post in hand, and in Cards the post in hand is a
   * card — a step that selected the next post and left the column where it was
   * showed its headline somewhere below the fold, which is a step the reader
   * cannot see. So a step is answered by `landOn` — the same placement the wheel
   * uses — and a *click* is not: `select()` is what a row press does too, and a
   * column that re-centred itself under the pointer would be moving away from
   * what the reader just picked.
   *
   * The counter is what tells the two apart, and remembering the last one placed
   * keeps this to once per step rather than once per paint: `landOn` writes
   * `scrollTop`, which fires a scroll event, and a scroll event that re-centred
   * would be a column fighting itself.
   */
  let lastStep = 0;

  /**
   * Put the stepped-to card in the middle, exactly as a wheel step does.
   *
   * A step is *consumed* once the column can act on it, never before: a step
   * whose card has not been rendered yet is still owed, so the effect waits for
   * the rows (`store.items.length`) rather than dropping it. A step taken in
   * another view is consumed, because there was no card to place.
   */
  $effect(() => {
    const seq = store.stepSeq;
    void view;
    void store.items.length;
    if (seq === lastStep) return;
    if (view !== "cards") {
      lastStep = seq;
      return;
    }
    const id = store.selectedId;
    if (id === null) {
      lastStep = seq;
      return;
    }
    // A launch restore is applying the place the reader left, and a restore is
    // not a step: it keeps its own offset.
    if (resumeAt !== null) return;
    const el = itemsEl;
    if (!el) return;
    const card = el.querySelector<HTMLElement>(`.row[data-id="${CSS.escape(id)}"]`);
    if (!card) return;
    lastStep = seq;
    if (card === currentCard()) return;
    landOn(card);
    syncSnap();
  });

  /** Set while a fit is landing, so a double press is one resize. */
  let fitting = false;
  /** The shortest window the app is allowed to be — `minHeight` in tauri.conf. */
  const FIT_FLOOR_H = 480;

  /**
   * Fit the window to the comic on screen — a press, not a mode.
   *
   * A card draws its picture across the pane at the picture's own shape, so the
   * pane's width is the only thing that decides how big a page is: this asks for
   * the width at which the page's height fills the screen, capped by the
   * picture's own pixels (scaled by the share of the pane it is drawn across)
   * and by the room the monitor has, and then for the height that width needs.
   * The feeds pane's width is subtracted, never touched.
   *
   * It is a button rather than a lit control because a lit one had to decide
   * what to do when the stream moved under it, and every answer was a window
   * resize the reader did not ask for: a stream of comics resized the window
   * once per card, and the resize that answered it asked for another. One press,
   * one answer, and nothing moves the window but the reader.
   */
  /**
   * The sliver of the card above and below the one being fitted.
   *
   * A window sized to the card exactly says "this is the whole stream"; the
   * reader then has no way to tell whether that was the last post or the
   * hundredth. Room for the neighbours — the same number the sheet fades by —
   * says there is more in both directions, and the card still fits whole.
   */
  const CARD_PEEK = 24;

  async function fitToComic(): Promise<void> {
    if (fitting || view !== "cards") return;
    const el = itemsEl;
    const card = currentCard();
    if (!el || !card) return;
    const img = card.querySelector<HTMLImageElement>(".lead img");
    if (!img) return;
    if (img.naturalWidth === 0 || img.naturalHeight === 0) {
      // Its shape is not known until it lands; ask again then.
      img.addEventListener("load", () => void fitToComic(), { once: true });
      return;
    }
    fitting = true;
    try {
      const screen = await screenSize();
      if (!screen) return;
      const feeds = document.querySelector<HTMLElement>('[data-pane="feeds"]');
      const pane1 = feeds ? Math.round(feeds.getBoundingClientRect().width) : 0;
      // Everything in the window that is not the posts pane: the gutter, and in
      // three-pane mode the article pane too. Left alone, whatever it is.
      const rest = Math.max(0, Math.round(window.innerWidth - pane1 - el.clientWidth));
      const header = document.querySelector<HTMLElement>('[data-pane="posts"] .list-header');
      const chrome =
        card.offsetHeight - Math.round(img.getBoundingClientRect().height) +
        (header ? Math.round(header.getBoundingClientRect().height) : 0);
      const pane2 = el.clientWidth;
      // How much of the pane the picture is drawn across. One picture is the
      // whole width; a post that carries several shows one panel at a time, and
      // each is drawn narrower than the pane so the pages share one zoom.
      const share = Math.min(
        1,
        Math.max(0.1, img.getBoundingClientRect().width / Math.max(1, pane2)),
      );
      // The window grows in height only, by what the card is short of, and never
      // past the screen — the pane's width is left exactly as it is, because a
      // wider pane draws the picture taller, not smaller. `fitCardToWindow` holds
      // the arithmetic and `comic-fit.mjs` pins it.
      const fit = fitCardToWindow({
        paneWidth: pane2,
        share,
        natural: img.naturalWidth / img.naturalHeight,
        chrome,
        windowHeight: window.innerHeight,
        screenHeight: screen.height,
        peek: CARD_PEEK,
        floor: FIT_FLOOR_H,
      });
      if (fit === null) return;
      await fitWindowTo(pane1 + rest + fit.paneWidth, fit.height);
    } finally {
      // A resize moves the cards under the port, which is a scroll away from
      // asking for the same fit again. One fit per settling is enough.
      setTimeout(() => (fitting = false), 400);
    }
  }

  function syncSnap(): void {
    const card = view === "cards" ? currentCard() : null;
    tallCard = !!card && !cardFits(card);
    const el = scrollPort();
    if (card && tallCard && el) {
      const port = el.getBoundingClientRect();
      const box = card.getBoundingClientRect();
      heldFrac = Math.min(Math.max((port.top - box.top) / Math.max(box.height, 1), 0), 1);
    } else {
      heldFrac = 0;
    }
    const next = card?.dataset.id ?? null;
    if (next === heldId) return;
    heldId = next;
  }

  /** Listen beside snapping, never replace or cancel its scroll/input handlers. */
  function nextPageOnScroll(el: HTMLElement) {
    return scrollPagination(el, {
      port: scrollPort() ?? el,
      state: () => ({
        context: JSON.stringify([store.profile?.slug, store.activeStream, store.multiAccount, view]),
        count: store.items.length,
        hasMore: store.hasMore,
        loading: store.loadingList || store.loadingMore,
        blocked: resumeAt !== null || fitting || panFrom !== null || dragging !== null ||
          document.documentElement.classList.contains("feed-dragging"),
      }),
      load: () => store.loadMore(),
    });
  }

  function onCardsScroll(): void {
    if (itemsEl !== null) store.rememberScroll("list", itemsEl.scrollTop);
    if (view !== "cards" || snapFrame) return;
    snapFrame = requestAnimationFrame(() => {
      snapFrame = 0;
      syncSnap();
    });
  }

  /** How quiet the touch scroll has to be before the card settle begins. */
  const CARD_SETTLE_QUIET_MS = 80;

  let cardSettleRaf = 0;
  let cardSettleTimer: ReturnType<typeof setTimeout> | null = null;

  function cancelCardSettle(): void {
    if (cardSettleRaf !== 0) {
      cancelAnimationFrame(cardSettleRaf);
      cardSettleRaf = 0;
    }
    if (cardSettleTimer !== null) {
      clearTimeout(cardSettleTimer);
      cardSettleTimer = null;
    }
  }

  function prefersReducedMotion(): boolean {
    return (
      typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches
    );
  }

  function coarsePointer(): boolean {
    return typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
  }

  /**
   * Finish a thumb's scroll on the card that fits.
   *
   * Native touch snap landed on the centre with the browser's own curve, which
   * read as a hard pull back to the middle. The coarse-pointer stylesheet turns
   * snap off for finger scrolling; this puts the nearest card that fits the pane
   * in the middle over an underdamped spring instead — quick, leaving from rest,
   * with a small overshoot and settle. A card taller than the pane keeps its
   * free scroll, exactly as it did when snap was dropped for a tall card.
   */
  function settleTouchCard(): void {
    const el = scrollPort();
    if (el === null || view !== "cards") return;
    const card = currentCard();
    if (card === null || !cardFits(card)) {
      syncSnap();
      return;
    }
    const port = el.getBoundingClientRect();
    const box = card.getBoundingClientRect();
    const place = box.top - port.top + el.scrollTop;
    const max = Math.max(0, el.scrollHeight - el.clientHeight);
    const target = Math.min(
      max,
      Math.max(0, place - (el.clientHeight - box.height) / 2),
    );
    const from = el.scrollTop;
    const distance = target - from;
    if (Math.abs(distance) < 1 || prefersReducedMotion()) {
      el.scrollTop = target;
      syncSnap();
      return;
    }
    const started = performance.now();
    const spec = CARD_SPRING;
    const step = (now: number): void => {
      const elapsed = now - started;
      if (elapsed >= spec.maxMs) {
        el.scrollTop = target;
        cardSettleRaf = 0;
        syncSnap();
        return;
      }
      const next = Math.min(
        max,
        Math.max(0, from + distance * cardSpring(elapsed, spec)),
      );
      el.scrollTop = next;
      cardSettleRaf = requestAnimationFrame(step);
    };
    cardSettleRaf = requestAnimationFrame(step);
  }

  /**
   * The finger's scroll, then the spring settle once momentum has stopped.
   *
   * Touch scrolling stays the platform's own compositor pan; this only listens
   * for the gesture ending and for the scroll events momentum keeps sending,
   * and starts the settle after they go quiet. A new touch, wheel or placement
   * cancels it, so the reader always owns the column while their hand is on it.
   */
  function cardTouch(el: HTMLElement) {
    let port: HTMLElement | null = null;
    let touching = false;
    let moved = false;
    let startTop = 0;
    let lastY = 0;

    const armSettle = (): void => {
      if (cardSettleTimer !== null) clearTimeout(cardSettleTimer);
      cardSettleTimer = setTimeout(() => {
        cardSettleTimer = null;
        settleTouchCard();
      }, CARD_SETTLE_QUIET_MS);
    };

    const onPortScroll = (): void => {
      if (cardSettleRaf !== 0) return;
      if (touching) {
        moved = true;
        return;
      }
      if (cardSettleTimer !== null) armSettle();
    };

    const bindPort = (): void => {
      const next = scrollPort();
      if (next === port) return;
      if (port !== null) port.removeEventListener("scroll", onPortScroll);
      port = next;
      if (port !== null) port.addEventListener("scroll", onPortScroll, { passive: true });
    };

    const onTouchStart = (event: TouchEvent): void => {
      if (!coarsePointer() || view !== "cards") return;
      cancelCardSettle();
      bindPort();
      touching = true;
      moved = false;
      startTop = port?.scrollTop ?? 0;
      lastY = event.touches[0]?.clientY ?? 0;
    };

    const onTouchMove = (event: TouchEvent): void => {
      if (!touching) return;
      const y = event.touches[0]?.clientY ?? lastY;
      if (Math.abs(y - lastY) > 2) moved = true;
      lastY = y;
      if (port !== null && Math.abs(port.scrollTop - startTop) > 1) moved = true;
    };

    const onTouchEnd = (): void => {
      if (!touching) return;
      touching = false;
      if (port !== null && Math.abs(port.scrollTop - startTop) > 1) moved = true;
      if (moved) armSettle();
    };

    bindPort();
    el.addEventListener("touchstart", onTouchStart, { passive: true });
    el.addEventListener("touchmove", onTouchMove, { passive: true });
    el.addEventListener("touchend", onTouchEnd, { passive: true });
    el.addEventListener("touchcancel", onTouchEnd, { passive: true });
    return {
      destroy() {
        cancelCardSettle();
        if (port !== null) port.removeEventListener("scroll", onPortScroll);
        el.removeEventListener("touchstart", onTouchStart);
        el.removeEventListener("touchmove", onTouchMove);
        el.removeEventListener("touchend", onTouchEnd);
        el.removeEventListener("touchcancel", onTouchEnd);
      },
    };
  }

  /** The list offset being put back, until the rows are tall enough to reach it. */
  let resumeAt = $state<number | null>(null);

  // A launch reopens the stream where it was left, so the rows under the port
  // are the ones that were being looked at.
  $effect(() => {
    const top = store.listScrollRestore;
    if (top === null) return;
    store.clearScrollRestore("list");
    resumeAt = top;
  });

  // The port can only be scrolled as far as its rows are tall, and the first
  // page arrives after the paint, so the offset is re-applied as rows land. It
  // stays pending until it sticks: a scroll by hand gives it up instead, because
  // then the reader is somewhere of their choosing.
  $effect(() => {
    void store.items.length;
    const want = resumeAt;
    const el = itemsEl;
    if (el === null || want === null) return;
    el.scrollTop = want;
    if (Math.abs(el.scrollTop - want) <= 1) resumeAt = null;
  });

  function dropResume(): void {
    resumeAt = null;
  }

  /**
   * How far into the card in the middle the reader is, 0 to 1.
   *
   * A card that fits is read from its middle, so its place is not a fraction of
   * anything. A page taller than the pane is read by scrolling it, and *that* is
   * a place: resize the window twice and you want the same line of the comic in
   * front of you, not the same number of pixels down the column.
   */
  let heldFrac = 0;

  let resizeTimer: ReturnType<typeof setTimeout> | null = null;
  let resizeFrame = 0;

  /**
   * A resize moves every card under the port, and the column is not told.
   *
   * A card's picture is as wide as the pane and as tall as its own shape, so
   * changing the window's width changes the height of every card in the stream
   * at once. The port keeps its scroll position in pixels and fires no scroll
   * event, which left the reader wherever those pixels now happened to land —
   * usually the middle of a different card — with the snapping still set for a
   * card whose height no longer existed. This puts the card being read back
   * where it was, and asks the snap state again.
   */
  function settleResize(): void {
    if (resizeTimer !== null) clearTimeout(resizeTimer);
    // Cards re-lay-out over a frame or two, and a pane being dragged does it
    // once per step: wait for the last one instead of placing the card against
    // a height that is about to change again.
    resizeTimer = setTimeout(() => {
      resizeTimer = null;
      cancelAnimationFrame(resizeFrame);
      resizeFrame = requestAnimationFrame(() => {
        const el = itemsEl;
        if (!el || view !== "cards") return;
        const card = heldId
          ? el.querySelector<HTMLElement>(`.row[data-id="${CSS.escape(heldId)}"]`)
          : currentCard();
        if (!card) return;
        if (cardFits(card)) {
          landOn(card);
        } else {
          const port = el.getBoundingClientRect();
          const box = card.getBoundingClientRect();
          el.scrollTop = box.top - port.top + el.scrollTop + heldFrac * box.height;
        }
        syncSnap();
      });
    }, 90);
  }

  /** The port's own size: a window resize, a dragged splitter, a rotated phone. */
  function cardResize(el: HTMLElement) {
    let seen = { w: el.clientWidth, h: el.clientHeight };
    const observer = new ResizeObserver(() => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (w === seen.w && h === seen.h) return;
      seen = { w, h };
      settleResize();
    });
    observer.observe(el);
    // The window is the reader's own hand, so a fit follows it in both
    // directions. The splitter is not: a fit that undid the drag would be a
    // control arguing with the reader.
    return {
      destroy() {
        observer.disconnect();
        if (resizeTimer !== null) clearTimeout(resizeTimer);
        cancelAnimationFrame(resizeFrame);
      },
    };
  }

  // A view switch or a new stream puts different cards under the same scroll
  // port, and neither fires a scroll event of its own. A resize is `cardResize`.
  $effect(() => {
    void view;
    void store.items.length;
    if (view !== "cards") {
      cancelCardSettle();
      tallCard = false;
      heldId = null;
      return;
    }
    const frame = requestAnimationFrame(syncSnap);
    return () => cancelAnimationFrame(frame);
  });

  /**
   * Step one card and bring it to the middle of the pane.
   *
   * Scrolling the list moves the list. It does not open anything: a post opens
   * when it is clicked, so stepping through cards never drags you into the
   * article, and on a phone — where there is one pane and opening a post leaves
   * the list — it does not take you off the list at all.
   */
  function stepCard(direction: 1 | -1): void {
    const rows = cardRows();
    if (rows.length === 0) return;
    const current = currentCard() ?? rows[0];
    const index = Math.max(rows.indexOf(current), 0);
    const target = rows[Math.min(Math.max(index + direction, 0), rows.length - 1)];
    if (!target || target === current) return;
    // Its picture starts loading before the scroll moves, not after it lands.
    prefetchFrom(target.dataset.id ?? undefined);
    landOn(target);
    syncSnap();
  }

  /**
   * Put a card in the middle of the pane, so the ones either side of it stay
   * half in view and the column reads as a strip you are moving along rather
   * than a page you are jumping to.
   *
   * A card taller than the pane cannot be centred without cutting its top,
   * which for a comic is the end you have to start from, so that one is aligned
   * to the top instead and read by scrolling it.
   */
  function centreCard(card: HTMLElement): void {
    cancelCardSettle();
    const el = scrollPort();
    if (!el) return;
    const port = el.getBoundingClientRect();
    const box = card.getBoundingClientRect();
    const offset = box.top - port.top;
    // Snapping is a separate opinion about where the column should stop, and on
    // a programmatic scroll it is an opinion the browser can act on twice: the
    // position is set, and then the snap engine picks the nearest snap point to
    // *that*, which after a step is a card further on. The thread knows where it
    // put the card, so the column is released from snapping for the length of
    // the step and takes it back when the thread is quiet.
    if (!el.classList.contains("stepping")) {
      el.classList.add("stepping");
      if (stepTimer !== null) clearTimeout(stepTimer);
      stepTimer = setTimeout(() => {
        el.classList.remove("stepping");
        stepTimer = null;
      }, SETTLE_MS);
    }
    // Absolute, not `+=`: the position is written as the card's own place in the
    // column, so whatever happened to the scroll between the gesture and this
    // call cannot be inherited. With a relative step, a scroll the webview
    // applied on its own account — the native wheel it may still run alongside
    // this handler, or the snap engine's second opinion — moved the landing a
    // card further on, in whichever direction the wheel went.
    const place = box.top - port.top + el.scrollTop;
    el.scrollTop =
      box.height > el.clientHeight ? place : place - (el.clientHeight - box.height) / 2;
    watchPlaced(card);
  }

  /**
   * The card the column last put in place, and a watch on its box.
   *
   * A card's height is not known when the step is made: the picture mounts as
   * the card comes near and the card grows from the height of its words to the
   * height of its page. On a feed whose comics are not one size that growth is
   * the difference between "fits the pane" and "taller than the pane", so the
   * card the step landed on could end up half under the pane's edge with its
   * top cut off. Watching the placed card and re-placing it once it has its
   * real height makes the landing say the same thing whatever the picture did
   * — centred when it fits, its top at the pane's edge when it does not.
   */
  let placedCard: HTMLElement | null = null;
  let placedTop = 0;
  let placedHeight = 0;
  let placeWatch: ResizeObserver | null = null;
  /**
   * Set the moment the reader touches the column — a wheel delta, a finger, a
   * drag. From then on the column is theirs until the next placement: a picture
   * that finishes loading under their hand must not re-place the card they are
   * already moving away from. Timestamps were not enough — a resize callback
   * lands before the scroll it is racing has been applied, so "the column has
   * not moved" was true at the instant it was about to.
   */
  let columnTouched = false;

  function watchPlaced(card: HTMLElement): void {
    placedCard = card;
    columnTouched = false;
    placedTop = scrollPort()?.scrollTop ?? 0;
    placedHeight = card.getBoundingClientRect().height;
    if (typeof ResizeObserver === "undefined") return;
    placeWatch ??= new ResizeObserver(() => onPlacedResize());
    // Re-observing delivers one immediate callback; `placedHeight` is what
    // makes that callback a no-op instead of a placement that re-arms the
    // watch — an observer that re-places on the callback its own `observe()`
    // just produced holds the column at one card for ever.
    placeWatch.disconnect();
    placeWatch.observe(card);
  }

  /**
   * The placed card changed height — its picture arrived, or a later one did.
   *
   * Only while the column is still where the step put it: a reader who has
   * scrolled since owns the column, and re-placing a card under their hand is
   * the fighting the rest of this file is careful to avoid.
   */
  function onPlacedResize(): void {
    const card = placedCard;
    const el = scrollPort();
    if (card === null || el === null || view !== "cards" || columnTouched) return;
    const height = card.getBoundingClientRect().height;
    if (Math.abs(height - placedHeight) < 1) return;
    if (Math.abs(el.scrollTop - placedTop) > 1) return;
    centreCard(card);
    syncSnap();
  }

  /**
   * Put a card in the middle, once, at an absolute position.
   *
   * Not a relative nudge and not something to keep correcting frame by frame:
   * re-placing the card after the webview has acted on it fights the scroll it
   * is running, and a step that argues with the column is a step that sometimes
   * does not happen at all.
   */
  function landOn(card: HTMLElement): void {
    centreCard(card);
  }

  /**
   * The wheel is listened to explicitly, not through the `onwheel` attribute: a
   * delta that becomes a pull must not also scroll the list underneath it, and
   * that needs a non-passive listener.
   */
  function cardWheel(el: HTMLElement) {
    const port = scrollPort();
    let snapFrameNested = 0;
    const onPortScroll = (): void => {
      if (view !== "cards" || snapFrameNested) return;
      snapFrameNested = requestAnimationFrame(() => {
        snapFrameNested = 0;
        syncSnap();
      });
    };
    el.addEventListener("wheel", onListWheel, { passive: false });
    el.addEventListener("pointerdown", onPanDown);
    window.addEventListener("pointerup", onPanUp);
    window.addEventListener("pointercancel", onPanUp);
    // Nested, the rows travel with the sidebar, and this block never fires a
    // scroll of its own — so the card in the middle has to be read from the
    // box that actually moved, or the one that was middle when the feed opened
    // stays the one drawn at full weight.
    const outer: HTMLElement | null = port !== null && port !== el ? port : null;
    if (outer !== null) outer.addEventListener("scroll", onPortScroll, { passive: true });
    return {
      destroy() {
        el.removeEventListener("wheel", onListWheel);
        el.removeEventListener("pointerdown", onPanDown);
        window.removeEventListener("pointerup", onPanUp);
        window.removeEventListener("pointercancel", onPanUp);
        if (outer !== null) outer.removeEventListener("scroll", onPortScroll);
        cancelAnimationFrame(snapFrameNested);
      },
    };
  }

  /**
   * A mouse drag on the column, in cards.
   *
   * The pan itself is the app's own drag-to-scroll, which moves the content 1:1
   * with the hand. With snapping on, that pan is then pulled back to whichever
   * centre it is nearest, so a drag of under half a card does nothing at all —
   * which is what made dragging feel like work next to the wheel. Here the drag
   * is only ever a direction: the card the hand started on, and which way it
   * went. A drag that travels `PAN_STEP` moves one card that way and centres it,
   * a smaller one puts the card back, and a long drag still moves one card rather
   * than however many the pointer passed.
   */
  const PAN_STEP = 24;
  let panFrom: HTMLElement | null = null;
  let panTop = 0;

  function onPanDown(event: PointerEvent): void {
    // A nested list has no port of its own: its drag is the sidebar's, which
    // pans the rows 1:1 and does not step a card on release.
    if (nested) return;
    // Anything else is the reader taking the column: no re-placement until the
    // next step.
    columnTouched = true;
    if (view !== "cards" || event.pointerType !== "mouse") return;
    const el = itemsEl;
    if (!el) return;
    panFrom = currentCard();
    panTop = el.scrollTop;
  }

  function onPanUp(event: PointerEvent): void {
    const from = panFrom;
    panFrom = null;
    if (nested || view !== "cards" || !from || event.pointerType !== "mouse") return;
    const el = itemsEl;
    if (!el) return;
    const moved = el.scrollTop - panTop;
    const rows = cardRows();
    const index = rows.indexOf(from);
    if (index < 0) return;
    if (Math.abs(moved) < PAN_STEP) {
      landOn(from);
      return;
    }
    // How many cards the hand actually crossed, rounded to the nearest — but
    // never fewer than one, because a drag that has passed `PAN_STEP` was meant
    // as a move and not as a nudge.
    const stride =
      rows.length > 1 ? Math.abs(rows[1].offsetTop - rows[0].offsetTop) : from.offsetHeight;
    const crossed = Math.max(1, Math.round(Math.abs(moved) / Math.max(1, stride)));
    const target = rows[Math.min(Math.max(index + Math.sign(moved) * crossed, 0), rows.length - 1)];
    if (!target) return;
    prefetchFrom(target.dataset.id ?? undefined);
    landOn(target);
    syncSnap();
  }

  function onListWheel(event: WheelEvent): void {
    columnTouched = true;
    cancelCardSettle();
    const el = scrollPort();
    if (view !== "cards" || !reading.advanceOnScroll || !el || event.deltaY === 0) {
      resetListPull();
      return;
    }

    const direction = event.deltaY > 0 ? 1 : -1;
    const row = currentCard();
    if (!row) return;
    // A card whose picture has not landed yet measures as one that fits, and a
    // card that fits is turned by the notch — see `pictureLanded`.
    const tall = !cardFits(row) || !pictureLanded(row);

    const now = performance.now();
    // A new push starts here; the rest of it belongs to this gesture.
    if (isNewGesture(now, listWheelAt, tall ? GESTURE_GAP_MS : LIST_GESTURE_GAP_MS)) {
      listStepSpent = false;
      resetListPull();
    }
    listWheelAt = now;

    if (tall) {
      // The wheel scrolls a page, so the notch is the column's until the page
      // has no more to give in that direction. Refusing it here is what left a
      // comic taller than the pane unreadable: every notch was spent turning
      // the page over, and the page under it never moved.
      const port = el.getBoundingClientRect();
      const box = row.getBoundingClientRect();
      const pastEdge = direction > 0 ? box.bottom <= port.bottom + 2 : box.top >= port.top - 2;
      if (!pastEdge) {
        resetListPull();
        return;
      }
      // Past the edge there is nothing left to scroll, so the notch becomes a
      // pull — the article pane's own accumulator, curve and line, so the
      // effort that turns a page turns a card too.
      event.preventDefault();
      if (listStepSpent) {
        resetListPull();
        return;
      }
      listPull = accumulate(listPull, event.deltaY, listThreshold);
      if (listPullTimer !== null) clearTimeout(listPullTimer);
      // A pause is a release: a stray push at the edge does not stay half-made.
      listPullTimer = setTimeout(resetListPull, 700);
      if (!shouldAdvance(listPull, listThreshold)) return;
      resetListPull();
      listStepSpent = true;
      stepCard(direction);
      return;
    }

    // A card that fits has one meaning for the wheel everywhere: next card or
    // previous card. Never also let native momentum coast through the rows
    // after the step — one push buys one card.
    event.preventDefault();
    if (listStepSpent) {
      resetListPull();
      return;
    }
    resetListPull();
    listStepSpent = true;
    stepCard(direction);
  }

  /**
   * The card's picture window is a comic page's shape and the picture is fitted
   * inside it, so no post loses its edges — see `CARD_WINDOW`. That makes the
   * picture the same shape for every post, which is why nothing here measures an
   * image at load any more: a page, a photograph and a poster all get the whole
   * window, letterboxed, at the size the S/M/L control asked for.
   */

  /**
   * The feed whose posts these are, when the list is one feed.
   *
   * A category, a smart stream or the reading list is not a feed and has nothing
   * to mark; this is null for those, and the header stays as it was.
   */
  const feed = $derived(
    store.subscriptions.find((candidate) => candidate.id === store.activeStream) ?? null,
  );

  /** "Pin" / "Unpin" / "Pinned", the same three words the sidebar uses. */
  const words = pinWords();

  function setView(next: ListView) {
    reading.setListView(next);
  }

  /** The picture for a post, or null when this shape shows none. */
  function image(item: StreamItem): string | null {
    if (reading.thumbSide === "off" || picturePlacement(view) === "none") return null;
    if (broken.includes(item.id)) return null;
    return thumbnail(item);
  }

  /**
   * Reading here, in the list, rather than in a column of its own.
   *
   * The preference is Rows' own, and it is about a place to read: two plain
   * panes draw an article column beside the list, so without this a post takes
   * that column over. With it, the row itself grows. Three panes have their own
   * article column, and one pane is a walk down its own levels, so neither asks
   * the question — the switch is not drawn there and the flag is not read.
   */
  const readHere = $derived(
    store === reader &&
      reading.readInPane &&
      // A phone reads in place with the pair — the list above, the article below,
      // the seam between them — so a row that grows as well would be a second
      // answer to the same question, and a taller one.
      layout.device !== "phone" &&
      view === "regular" &&
      (layout.mode === 2 ? !layout.sidebarCollapsed : layout.mode === 1),
  );

  /**
   * Open a post, or fold the one already open away again.
   *
   * Reading here means the row grows and the list stays: the selection is the
   * post being read, and pressing it a second time is the way out of it. Any
   * other press still selects, so a post opening elsewhere is unchanged.
   */
  function open(item: StreamItem) {
    if (readHere && store.selectedId === item.id) {
      store.closeReader();
      onOpen?.();
      return;
    }
    store.select(item);
    onOpen?.();
  }

  /**
   * Star and read are buttons of their own, never a click on the row: the row
   * opens the post, and a mis-tap into the reader is not how anyone wants to
   * star something. Both are optimistic in `reader`, so the mark moves now.
   */
  function toggleStar(item: StreamItem, event: MouseEvent): void {
    event.stopPropagation();
    void store.toggleStar(item);
  }

  function toggleRead(item: StreamItem, event: MouseEvent): void {
    event.stopPropagation();
    void store.setRead(item, !isRead(item));
  }

  /** Where the post lives on its own site, if the feed said. */
  function sourceUrl(item: StreamItem): string | null {
    const href = item.alternate?.[0]?.href ?? item.canonical?.[0]?.href ?? null;
    return isExternalHttp(href) ? href : null;
  }

  /**
   * Open the post where it was published.
   *
   * No prompt and no reader: the reader is a reading surface, and sometimes what
   * is wanted is the site itself. The click stops at the button, so the row does
   * not also open the post underneath it.
   */
  function openAtSource(item: StreamItem, event: MouseEvent): void {
    event.stopPropagation();
    const url = sourceUrl(item);
    if (url !== null) void openExternal(url);
  }
</script>

<section class="list" data-pane="posts" class:nested aria-label={store.activeTitle}>
  <header class="list-header">
    <div class="headline">
      <!-- The stream's own name, drawn wherever nothing above already says it.
           On a desktop that is every non-nested list (a nested one hangs under
           the feed row that names it). On a phone the row above is not a title
           any more: the posts scroll under this bar and the row goes with them,
           so the bar carries the name — the owner's ask, "the category name to
           stay at top too, like the scroll goes under it". -->
      {#if !nested || layout.device === "phone"}
        <h1>{store.activeTitle}</h1>
      {/if}
      {#if feed}
        <!-- The feed you are reading, marked from where you are reading it: the
             same local pin the sidebar row shows, so a feed can be pinned while
             you are in its posts instead of going back to pane one. Categories
             and smart streams are not feeds, so they get no mark. -->
        <button
          class="mark"
          class:on={store.isFeedPinned(feed.id)}
          aria-pressed={store.isFeedPinned(feed.id)}
          aria-label={`${store.isFeedPinned(feed.id) ? words.remove : words.add} ${feed.title}`}
          title={store.isFeedPinned(feed.id) ? `${words.remove} this feed` : `${words.add} this feed`}
          onclick={() => store.setFeedPinned(feed.id, !store.isFeedPinned(feed.id))}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d={MARKER_PATH} /></svg>
        </button>
      {/if}
      <span class="meta">
        {#if store.loadingList}
          Loading…
        {:else if isFilterOff(reading.articleFilter) && store.authorFilter === null}
          {store.listItems.length} item{store.listItems.length === 1 ? "" : "s"}
        {:else}
          {store.listItems.length} of {store.items.length}
        {/if}
      </span>
    </div>

    <!-- A narrowed list says what narrowed it, in the column it narrowed: the
         field that set this can be a pane away, and a short list with no reason
         on it reads as posts that have gone missing. The button is the way back
         from here, as the sidebar's own row is from there. -->
    {#if store.authorFilter !== null}
      <div class="byline-filter">
        <span class="byline-name">Only posts by <b>{store.authorFilter}</b></span>
        <button
          class="byline-clear"
          title="Show every post in this stream again"
          onclick={() => store.setAuthorFilter(null)}
        >Show all</button>
      </div>
    {/if}

    <div class="bar" role="group" aria-label="How posts are shown">
      <!-- Four shapes, one at a time. Icons rather than words because this bar
           shares a 240px column with the filter pills and the feed title. -->
      <div class="views" role="group" aria-label="Post view">
        {#each LIST_VIEWS as option (option)}
          <button
            class="viewicon"
            class:on={view === option}
            aria-pressed={view === option}
            aria-label={LIST_VIEW_LABELS[option]}
            title={LIST_VIEW_TITLES[option]}
            onclick={() => setView(option)}
          >
            {#if option === "regular"}
              <svg viewBox="0 0 16 16" aria-hidden="true"
                ><path d="M2 3.5h12M2 8h7M2 12.5h9" /><circle cx="13" cy="8" r="1.4" /></svg
              >
            {:else if option === "list"}
              <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 4h12M2 8h12M2 12h12" /></svg>
            {:else if option === "cards"}
              <svg viewBox="0 0 16 16" aria-hidden="true"
                ><rect x="2.5" y="2.5" width="11" height="7" rx="1.4" /><path d="M2.5 12h9" /></svg
              >
            {:else}
              <svg viewBox="0 0 16 16" aria-hidden="true"
                ><rect x="2.2" y="2.2" width="5" height="5" rx="1" /><rect x="8.8" y="2.2" width="5" height="5" rx="1" /><rect
                  x="2.2"
                  y="8.8"
                  width="5"
                  height="5"
                  rx="1"
                /><rect x="8.8" y="8.8" width="5" height="5" rx="1" /></svg
              >
            {/if}
          </button>
        {/each}
        <!-- The settings under the four shapes, in the one place a phone kept
             neither of them: a sheet off the bar, over the list it changes. -->
        <ListControls {view} />
        <!-- Read the tapped post here instead of in the article column. It sits
             inside the view group because it is a thing the Rows view does, and
             it is drawn only where Rows is: the other three shapes are for
             scanning, and a page inside one of them would be a second kind of
             card. -->
        {#if view === "regular"}
          <!-- Only in two plain panes: three panes have an article column of
               their own to open into, and one pane is a walk through its own
               levels. -->
          {#if store === reader && layout.mode === 2 && !layout.sidebarCollapsed}
          <span class="viewsplit" aria-hidden="true"></span>
          {#if layout.device === "phone"}
            <!-- The phone's answer to the same question, in the same place: the
                 article opens under the list in the frame already on screen,
                 instead of the list being replaced by a page. -->
            <button
              class="viewicon pane"
              class:on={layout.phonePair}
              aria-pressed={layout.phonePair}
              aria-label="Open posts under the list"
              title={layout.phonePair
                ? "A post opens under the list, in the same frame, and the seam between them moves — press to open posts as a page instead"
                : "A post opens as a page of its own — press to open it under the list instead"}
              onclick={() => layout.setPhonePair(!layout.phonePair)}
            >
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <rect x="2.5" y="2.5" width="11" height="4.6" rx="1.2" />
                <rect x="2.5" y="8.9" width="11" height="4.6" rx="1.2" />
              </svg>
            </button>
          {:else}
            <button
              class="viewicon pane"
              class:on={reading.readInPane}
              aria-pressed={reading.readInPane}
              aria-label="Read posts here in the list"
              title={reading.readInPane
                ? "A post opens here, in its own row, and folds away when you press it again — press to open posts as a page instead"
                : "A post opens as a page of its own — press to read posts here, folded out of their rows"}
              onclick={() => reading.toggleReadInPane()}
            >
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <path d="M4 2.5h5.2L12.5 5.8v7.7H4z" />
                <path d="M9.2 2.5v3.3h3.3" />
              </svg>
            </button>
          {/if}
          {/if}
          <!-- Everything below is a shape you set once, and a phone's bar has no
               room for it: row ends, their radius, and whether a picture fills
               the end are in the options sheet `ListControls` opens, and in
               `Settings → Post list`, both writing the same store. The four
               shapes and the filters stay on the bar, because they are what you
               use while reading. -->
          {#if layout.device !== "phone"}
          <!-- How the row ends: half a turn, or the pill. Both kept. -->
          <button
            class="viewicon end"
            class:on={reading.rowsEnd === "half"}
            aria-pressed={reading.rowsEnd === "half"}
            aria-label="Turn the bottom of each row"
            title={reading.rowsEnd === "half"
              ? "Rows turn at the bottom, with the accent running along their foot — press for the full pill at the end"
              : "Rows turn at both right-hand corners, as a half pill — press to turn only the bottom"}
            onclick={() => reading.toggleRowsEnd()}
          >
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M2.5 2.5h11v7.2a3.3 3.3 0 0 1-3.3 3.3H5.8a3.3 3.3 0 0 1-3.3-3.3z" />
            </svg>
          </button>
          <!-- How far those corners turn, on the bar of the view they turn on. -->
          <RowCurve />
          {#if view === "regular"}
            <!-- Both shapes have an end a picture can fill. -->
            <button
              class="viewicon flush"
              class:on={reading.flushThumb}
              aria-pressed={reading.flushThumb}
              aria-label="Picture fills the row's end"
              title={reading.flushThumb
                ? "The picture fills the row's end, and the row cuts it — press to sit it inside the row again"
                : "The picture sits inside the row — press to have it fill the end, corner and all"}
              onclick={() => reading.toggleFlushThumb()}
            >
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <path d="M3 2.5h10v11H3z" />
                <path d="M3 13.5h5.2A5.2 5.2 0 0 0 3 8.3z" fill="currentColor" stroke="none" />
              </svg>
            </button>
          {/if}
          {/if}
        {/if}
      </div>

      <!-- Sizing lives where the view is chosen, and only the view that has
           something to size shows it: the grid's tiles per row, the cards'
           picture height. `auto` is always the way it looked before, so the
           default is the previous behaviour, not a new look.

           On a phone the ruler is in `Settings → Post list`: nine answers on a
           240px bar left no room for the four shapes beside it. -->
      {#if view === "grid" && layout.device !== "phone"}
        <!-- Four buttons became a ruler: two to eight is nine answers, and nine
             buttons do not fit in a 240px column beside the view icons and the
             filter pills. `auto` stays a button of its own, because it is not a
             number of tiles — it is "as many as fit" and must not be reachable
             by dragging past the end of a range. -->
        <div class="sizer" role="group" aria-label="Tiles per row">
          <button
            class="sizebtn"
            class:on={reading.gridColumns === "auto"}
            aria-pressed={reading.gridColumns === "auto"}
            title="As many tiles as fit, the size they have always been"
            onclick={() => reading.setGridColumns("auto")}
          >auto</button
          >
          <label
            class="ruler"
            title={`${gridColumnValue(reading.gridColumns)} tiles across: fewer, larger squares`}
          >
            <input
              type="range"
              min={GRID_COLUMN_MIN}
              max={GRID_COLUMN_MAX}
              step="1"
              value={gridColumnValue(reading.gridColumns)}
              aria-label="Tiles across"
              oninput={(event) => reading.setGridColumns(Number(event.currentTarget.value))}
            />
            <span class="count" class:auto={reading.gridColumns === "auto"}
              >{gridColumnValue(reading.gridColumns)}</span
            >
          </label>
        </div>
      {:else if view === "cards"}
        <!-- One card per row, always: the cards are a column, and the only
             control here asks the window for a size. There is no picture-size
             setting either — every card is drawn at the one window (a page and
             a half of its own width), because a height setting can only shorten
             a picture that is taller than it, and cannot give a wide strip more
             room. -->
        {#if canFitWindow()}
          <!-- Only where a window can be asked for a size: a browser tab and a
               phone cannot, and a control that is drawn where it cannot act reads
               as a control that is broken. A phone still carries Tauri's
               internals, so the device has to rule it out too. -->
          {#if layout.device !== "phone"}
            <div class="sizer" role="group" aria-label="Cards">
              <button
                class="sizebtn fit"
                aria-label="Fit the window to the comic"
                title="Fit the window to the comic: the whole picture, at its own shape"
                onclick={() => void fitToComic()}
              >fit</button>
            </div>
          {/if}
        {/if}
      {/if}
      <!-- One switch per question, not a pair of pills each. A press walks the
           switch round — off, unread, read, off; off, not favourited,
           favourited, off — so the single glyph says which state the list is
           in, and the third press is the way back to everything. Both off is
           the whole list; each choice is remembered from one session to the
           next (`reading.save()`), so a refresh does not quietly reset it.
           The glyphs are the ones the rows already use: a filled dot is unread,
           a circle with a tick is read, a hollow circle is off, a filled star
           is favourited, a struck-through star is not, a hollow star is off. -->
      <div class="filters" role="group" aria-label="Show posts">
        <button
          class="filter"
          class:on={reading.readFilter !== "off"}
          aria-pressed={reading.readFilter !== "off"}
          aria-label={`Read filter: ${READ_FILTER_LABELS[reading.readFilter]}`}
          title={READ_FILTER_TITLES[reading.readFilter]}
          onclick={() => reading.setReadFilter(nextReadFilter(reading.readFilter))}
        >
          {#if reading.readFilter === "read"}
            <svg viewBox="0 0 16 16" aria-hidden="true"
              ><circle cx="8" cy="8" r="5.4" /><path d="M5.2 8.2l2 2 3.6-3.9" /></svg
            >
          {:else if reading.readFilter === "unread"}
            <svg viewBox="0 0 16 16" aria-hidden="true"
              ><circle cx="8" cy="8" r="5.4" class="filled" /></svg
            >
          {:else}
            <svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5.4" /></svg>
          {/if}
        </button>
        <button
          class="filter"
          class:on={reading.starFilter !== "off"}
          aria-pressed={reading.starFilter !== "off"}
          aria-label={`Favourite filter: ${STAR_FILTER_LABELS[reading.starFilter]}`}
          title={STAR_FILTER_TITLES[reading.starFilter]}
          onclick={() => reading.setStarFilter(nextStarFilter(reading.starFilter))}
        >
          {#if reading.starFilter === "starred"}
            <svg viewBox="0 0 16 16" aria-hidden="true"
              ><path
                d="M8 1.9l1.9 3.9 4.3.6-3.1 3 .7 4.3L8 11.7 4.2 13.7l.7-4.3-3.1-3 4.3-.6z"
                class="filled"
              /></svg
            >
          {:else if reading.starFilter === "unstarred"}
            <svg viewBox="0 0 16 16" aria-hidden="true"
              ><path d="M8 1.9l1.9 3.9 4.3.6-3.1 3 .7 4.3L8 11.7 4.2 13.7l.7-4.3-3.1-3 4.3-.6z" /><path
                d="M3.4 13.4L12.6 2.9"
              /></svg
            >
          {:else}
            <svg viewBox="0 0 16 16" aria-hidden="true"
              ><path d="M8 1.9l1.9 3.9 4.3.6-3.1 3 .7 4.3L8 11.7 4.2 13.7l.7-4.3-3.1-3 4.3-.6z" /></svg
            >
          {/if}
        </button>
        <button
          class="filter sort"
          class:on={reading.reverseOrder}
          aria-pressed={reading.reverseOrder}
          aria-label={reading.reverseOrder
            ? "Showing oldest posts first"
            : "Showing newest posts first"}
          title={reading.reverseOrder
            ? "Oldest first — press for newest first"
            : "Newest first — press for oldest first"}
          onclick={() => reading.toggleReverseOrder()}
        >
          {#if reading.reverseOrder}
            <svg viewBox="0 0 16 16" aria-hidden="true"
              ><path d="M8 13V3M4.5 6.5L8 3l3.5 3.5" /></svg
            >
          {:else}
            <svg viewBox="0 0 16 16" aria-hidden="true"
              ><path d="M8 3v10M4.5 9.5L8 13l3.5-3.5" /></svg
            >
          {/if}
        </button>
      </div>
    </div>
  </header>

  <!-- Pull down at the top asks this feed for anything newer without losing the
     list underneath: the same request the sync button makes, scoped to what is
     on screen. -->
  <div
    class="items"
    bind:this={itemsEl}
    class:compact={view === "list"}
    class:cards={view === "cards"}
    data-tallcard={tallCard ? "true" : undefined}
    data-scroll-axis="y"
    onscroll={onCardsScroll}
    onwheel={dropResume}
    ontouchstart={dropResume}
    class:grid={view === "grid"}
    class:square={view === "grid" && gridIsSquare(reading.gridColumns)}
    class:half-end={view === "regular" && reading.rowsEnd === "half"}
    class:turn-left={view === "regular" && reading.rowsEnd !== "half" && reading.turnSide === "left"}
    class:turn-both={view === "regular" && reading.rowsEnd !== "half" && reading.turnSide === "both"}
    class:turn-top={view === "regular" && reading.rowsEnd === "half" && reading.turnEdge === "top"}
    class:flush-thumb={view === "regular" && reading.flushThumb}
    style={`--row-turn: ${rowTurn}px; --turn-tl: ${corners.tl}; --turn-tr: ${corners.tr}; --turn-br: ${corners.br}; --turn-bl: ${corners.bl}; --grid-template: ${gridTemplate(reading.gridColumns)}; --card-window: ${(CARD_WINDOW.auto * reading.thumbScale).toFixed(3)}`}
    use:cardWheel
    use:cardTouch
    use:nextPageOnScroll
    use:cardResize
    use:pullDown={{
      label: pullWords.label,
      readyLabel: pullWords.ready,
      enabled: () => !store.loadingList,
      // Off is not "ignore it": the listener is not installed at all. A nested
      // list lives inside the sidebar's own scroller, so the tree's pull owns
      // the gesture there — two listeners on one touch double the transform.
      active: () => chrome.gestures.pull !== "off" && !nested,
      onPull: () => void store.reloadStream({ force: true }),
    }}
  >
    {#if store.loadingList && store.items.length === 0}
      <div class="skeleton" aria-hidden="true">
        {#each Array(6) as _, index (index)}
          <div class="skeleton-row">
            <span class="bone w-80"></span>
            <span class="bone w-60"></span>
            <span class="bone w-30"></span>
          </div>
        {/each}
      </div>
    {/if}
    {#each entries as entry (entry.kind === "post" ? entry.item.id : entry.tab.key)}
      {#if entry.kind === "tab"}
        <!-- A folder tab: its top corners are rounded and its bottom edge is not,
             so it reads as the front of a thing the posts are filed inside. months
             sit at the left edge, weeks a step in. -->
        <button
          class="tab"
          class:closed={entry.closed}
          class:account={entry.tab.fold === "account"}
          class:month={entry.tab.fold === "month"}
          style:--depth={entry.tab.level}
          aria-expanded={!entry.closed}
          onclick={() => toggleTab(entry.tab.key)}
        >
          <svg class="caret" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 4l4 4-4 4" /></svg>
          <span class="tab-name">{entry.tab.label}</span>
          <span class="tab-count">{entry.tab.count}</span>
        </button>
      {:else}
      {@const item = entry.item}
      {@const picture = image(item)}
      {@const strip = picture === null ? [] : pictures(item)}
      {@const page = strip.length > 1 ? pageOf(item, strip.length) : 0}
      {@const scale = strip.length > 1 ? (measureStrip(item, strip), stripScales[item.id]) : undefined}
      {@const placement = picture === null ? "none" : picturePlacement(view)}
      <!-- A feed whose posts are pictures has no text to preview; the row keeps
           its shape rather than reserving a blank line under the headline. -->
      {@const blurb = summary(item, view === "cards" ? 320 : 160)}
      {@const source = sourceUrl(item)}
      <div
        class="row"
        class:selected={store.selectedId === item.id}
        class:read={isRead(item)}
        class:starred={isStarred(item)}
        class:held={heldId === item.id}
        class:open={readHere && store.selectedId === item.id}
        class:stacked={placement === "top"}
        data-id={item.id}
        use:near={{ root: itemsEl, near: (isNear: boolean) => markNear(item.id, isNear) }}
        use:swipePages={{ item, count: strip.length }}
        style:--flip-edge={reading.flipEdge}
      >
        <button
          class="item"
          onclick={(event) => openedByTap(item, event)}
          onpointerdown={(event) => onTilePointerDown(event, item)}
          onpointermove={onTilePointerMove}
          onpointerup={onTilePointerUp}
          onpointercancel={onTilePointerUp}
        >
          {#if placement === "top"}
            <span class="lead" aria-hidden="true">
              {#if loadNow(item.id)}
                {#if strip.length > 1}
                  <img
                    class="panel"
                    style:width={scale === undefined ? null : `${(scale.widths[page] / scale.widest) * 100}%`}
                    use:drawPicture={{ url: shown(strip[page]), variant: "thumb" }}
                    alt=""
                    loading={aheadIds[item.id] ? "eager" : "lazy"}
                    decoding="async"
                    referrerpolicy="no-referrer"
                    draggable="false"
                    onerror={(event) => refuse(item, event, strip[page])}
                  />
                {:else}
                  <img
                    use:drawPicture={{ url: shown(picture ?? ""), variant: "thumb" }}
                    alt=""
                    loading={aheadIds[item.id] ? "eager" : "lazy"}
                    decoding="async"
                    referrerpolicy="no-referrer"
                    draggable="false"
                    onerror={(event) => refuse(item, event, picture ?? "")}
                  />
                {/if}
              {/if}
            </span>
          {/if}
          <span class="body">
            <span class="line">
              <!-- Only the one-line view carries the marker: in Rows and
                   on a card it took a dot's width off the headline's left edge,
                   which is the edge of the pane. Those say whether a post is
                   read with the row itself. -->
              {#if view === "list"}
                <span class="dot" class:hidden={isRead(item)} aria-hidden="true"></span>
              {/if}
              <span class="title">{item.title || "(untitled)"}</span>
            </span>
            <!-- A regular row keeps the preview's two lines whether or not this
                 post has a summary to put in them: a row that shrinks to one
                 line makes a column of rows look ragged, and what varies between
                 two posts is how much text there is, not how tall a row is. -->
            {#if view === "regular"}
              <span class="preview">{blurb}</span>
            {:else if showsPreview(view) && blurb !== ""}
              <span class="preview">{blurb}</span>
            {/if}
            <span class="byline">
              {#if view === "cards"}
                <!-- The row has one line and must choose between the author and
                     the feed; the card has room for both, and where a post came
                     from is part of what a card is for. -->
                <span class="feed-name" title={bylineTitle(item)}>{feedNameOf(item) || bylineOf(item)}</span>
                {#if authorOf(item) !== "" && authorOf(item) !== feedNameOf(item)}
                  <span class="author-name" title={`By ${authorOf(item)}`}>{authorOf(item)}</span>
                {/if}
              {:else}
                <span class="feed-name" title={bylineTitle(item)}>{bylineOf(item)}</span>
              {/if}
              <span class="time">{relativeTime(item.timestampUsec, item.published)}</span>
            </span>
          </span>
          {#if placement === "side"}
            <span class="thumb" class:left={reading.thumbSide === "left"} aria-hidden="true">
              {#if loadNow(item.id)}
                <img
                  use:drawPicture={{ url: picture ?? "", variant: "thumb" }}
                  alt=""
                  loading="lazy"
                  decoding="async"
                  referrerpolicy="no-referrer"
                  draggable="false"
                  onerror={() => fail(item.id)}
                />
              {/if}
            </span>
          {/if}
        </button>

        <!-- Star and read, in every shape: a view you cannot act in is a view
             you have to leave to use the list. -->
        {#if strip.length > 1}
          <!-- The page count sits with the words, not on the comic: one pip per
               picture, the current one filled. -->
          <div class="pips" aria-hidden="true">
            {#each strip as _, index (index)}
              <span class="pip" class:on={index === page}></span>
            {/each}
          </div>
          <!-- Invisible edges: the outer fifth of the card flips, the middle
               still opens the post. -->
          <span class="edge back" role="button" tabindex="-1" aria-label="Previous picture"
            onclick={(event) => flip(event, item, strip.length, -1)}
            onkeydown={(event) => keyFlip(event, item, strip.length, -1)}></span>
          <span class="edge on" role="button" tabindex="-1" aria-label="Next picture"
            onclick={(event) => flip(event, item, strip.length, 1)}
            onkeydown={(event) => keyFlip(event, item, strip.length, 1)}></span>
        {/if}
        <!-- The toggles own the pointer *for the mouse*. A mouse press that
             slid a few pixels became a list pan, and the pan swallows the click
             it ends with — the button looked dead for exactly the reason the
             drag exists, and a mouse has a wheel to scroll with instead. On a
             finger the pan is the only scroll there is, so `lib/drag-scroll.ts`
             reads this attribute for the mouse only and lets a finger pan from
             here, at a wider threshold so a shaky tap still lands. -->
        {#if readHere && store.selectedId === item.id}
          <!-- The post, opened out of its row: the list is still the list, and
               the page is the bottom half of the row it belongs to. -->
          <InlineArticle {item} oncollapse={() => store.closeReader()} />
        {/if}

        <div class="acts" data-no-drag-scroll>
          <button
            class="act star"
            class:tap44={layout.device === "phone"}
            class:on={isStarred(item)}
            aria-pressed={isStarred(item)}
            aria-label={isStarred(item) ? "Remove favourite" : "Add to favourites"}
            title={isStarred(item) ? "Remove favourite" : "Add to favourites"}
            onclick={(event) => toggleStar(item, event)}
          >
            <svg viewBox="0 0 16 16" aria-hidden="true"
              ><path
                d="M8 1.9l1.9 3.9 4.3.6-3.1 3 .7 4.3L8 11.7 4.2 13.7l.7-4.3-3.1-3 4.3-.6z"
              /></svg
            >
          </button>
          <button
            class="act mark"
            class:tap44={layout.device === "phone"}
            class:on={isRead(item)}
            aria-pressed={isRead(item)}
            aria-label={isRead(item) ? "Mark unread" : "Mark read"}
            title={isRead(item) ? "Mark unread" : "Mark read"}
            onclick={(event) => toggleRead(item, event)}
          >
            <!-- Hollow until it is read: the tick inside the circle is the
                 state, so an unread post says so with an empty circle rather
                 than by being dimmer than the post beside it. Same glyph the
                 posts bar's read filter uses. -->
            <svg viewBox="0 0 16 16" aria-hidden="true"
              ><circle cx="8" cy="8" r="5.4" />{#if isRead(item)}<path
                  d="M5.2 8.2l2 2 3.6-3.9"
                />{/if}</svg
            >
          </button>
          {#if source !== null}
            <!-- A shortcut mark rather than a word: the arrow leaving the box is
                 what every desktop already means by "open this somewhere else". -->
            <button
              class="act open"
              class:tap44={layout.device === "phone"}
              aria-label="Open at source"
              title="Open at source"
              onclick={(event) => openAtSource(item, event)}
            >
              <svg viewBox="0 0 16 16" aria-hidden="true"
                ><path d="M9.2 2.2h4.6v4.6" /><path d="M13.4 2.6 7.4 8.6" /><path
                  d="M12.2 9.6v3.1a1.3 1.3 0 0 1-1.3 1.3H3.3A1.3 1.3 0 0 1 2 12.7V5.1a1.3 1.3 0 0 1 1.3-1.3h3.2"
                /></svg
              >
            </button>
          {/if}
        </div>
      </div>
      {/if}
    {/each}

    {#if !store.loadingList && store.listItems.length === 0}
      <p class="empty">
        {#if store.authorFilter !== null && store.items.length > 0}
          Nothing in this stream by {store.authorFilter}.
        {:else if
          store.items.length > 0 &&
          reading.readFilter === "unread" &&
          reading.starFilter === "off"}
          <!-- A feed with nothing new is not an empty feed: say so, and offer the
               half of the filter that has the posts in it. Nothing here asks the
               server — the list is already loaded, so this is one press away. -->
          Nothing unread here.
          <button class="inline" onclick={() => reading.setReadFilter("read")}
            >Show what you have read</button
          >
        {:else if store.items.length > 0}
          Nothing matches “{filterWords(reading.articleFilter)}”.
          <button class="inline" onclick={clearFilters}>Show every post</button>
        {:else}
          Nothing here.
        {/if}
      </p>
    {/if}

    {#if store.hasMore}
      <button class="more" onclick={() => store.loadMore()} disabled={store.loadingMore}>
        {store.loadingMore ? "Loading…" : "Load more"}
      </button>
    {/if}
  </div>

  <!-- The feedback the article pane gives when a wheel pushes past the end of a
       page: a line filling along the edge the next card is on. Only a card
       taller than the pane has an edge to push past — a card that fits is
       turned by the notch itself. -->
  {#if view === "cards"}
    <div
      class="card-pull"
      class:visible={listPull !== 0}
      class:up={listPull < 0}
      style:--p={progressOf(listPull, listThreshold)}
      aria-hidden="true"
    ></div>
  {/if}
</section>

<style>
  .headline {
    display: flex;
    align-items: baseline;
    gap: 8px;
    min-width: 0;
  }

  /* One quiet line under the title: what narrowed the list, and the way back.
     A row rather than a badge, because the button has to be pressable with the
     same thumb that picked the author. Full-width and last, so it sits on its
     own line beneath the title and the view bar instead of being squeezed
     between them. */
  .headline {
    order: 1;
  }

  .bar {
    order: 2;
  }

  .byline-filter {
    order: 3;
    flex: 1 0 100%;
    display: flex;
    align-items: baseline;
    gap: 8px;
    min-width: 0;
    margin-top: -2px;
    font-size: 11px;
    color: var(--muted);
  }

  .byline-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .byline-name b {
    color: var(--text-dim);
    font-weight: 600;
  }

  .byline-clear {
    flex: none;
    padding: 0 4px;
    border: 0;
    border-radius: 4px;
    background: none;
    color: var(--accent-text);
    font: inherit;
    font-size: 11px;
    cursor: pointer;
  }

  .byline-clear:hover {
    background: var(--hover);
    text-decoration: underline;
  }

  .bar {
    display: flex;
    align-items: center;
    gap: 6px;
    flex: 0 0 auto;
    flex-wrap: wrap;
    justify-content: flex-end;
    /* One box for every icon control on this bar -- the four shapes, the row
       settings, the four filters. Declared once here so a size cannot drift by
       one control: the row-corner popup's trigger is 24px in its own component
       and read 24 among 32x30 siblings on a phone. */
    --viewbox-w: 24px;
    --viewbox-h: 24px;
  }

  /* The sizing pills sit next to the view pills and read as a second group: a
     hairline between them, and the same press-and-hold-the-meaning behaviour. */
  .sizer {
    display: flex;
    gap: 1px;
    padding: 2px;
    border: 1px solid var(--border-soft);
    border-radius: 6px;
  }

  .sizebtn {
    min-width: 20px;
    padding: 1px 4px;
    border: 0;
    border-radius: 4px;
    background: transparent;
    color: var(--muted);
    font: inherit;
    font-size: 10.5px;
    line-height: 16px;
    text-align: center;
    cursor: pointer;
  }

  .sizebtn:hover {
    color: var(--text);
  }

  .sizebtn.on {
    background: var(--bg);
    color: var(--text);
    box-shadow: inset 0 0 0 1px var(--edge);
  }

  /* The grid's count: a ruler 2..8, with the number it is on beside it. 66px of
     track is enough for seven stops to be distinguishable by dragging, and the
     readout means the exact value is never a guess. */
  .ruler {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 0 3px 0 2px;
    cursor: pointer;
  }

  .ruler input[type="range"] {
    width: 66px;
    height: 14px;
    margin: 0;
    accent-color: var(--accent);
    cursor: pointer;
  }

  .ruler .count {
    min-width: 9px;
    color: var(--text);
    font-size: 10.5px;
    line-height: 16px;
    font-variant-numeric: tabular-nums;
    text-align: center;
  }

  /* While the grid is `auto` the number is a preview of where the ruler sits,
     not a count in force, so it reads as a hint rather than a setting. */
  .ruler .count.auto {
    color: var(--muted);
  }

  .views {
    display: flex;
    gap: 1px;
    padding: 1px;
    border-radius: 7px;
    background: color-mix(in srgb, var(--edge-soft) 70%, transparent);
  }

  .viewicon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    /* 24px is the WCAG 2.5.8 floor. The glyph inside is unchanged; this is the
       hit area around it, which was 21x19 and hard to land on. */
    width: var(--viewbox-w);
    height: var(--viewbox-h);
    padding: 0;
    border: 0;
    border-radius: 5px;
    background: none;
    color: var(--text-dim);
    cursor: pointer;
    transition:
      background-color 0.12s ease,
      color 0.12s ease,
      transform 0.08s ease;
  }

  .viewicon svg {
    width: 12px;
    height: 12px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.5;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  .viewicon:hover,
  .viewicon:focus-visible {
    color: var(--text);
    background: var(--hover);
  }

  /* Pressed: the same acknowledgement the filters in this bar already give,
     value for value -- a scale on the press, not a toolbar that moves. */
  .viewicon:active {
    transform: scale(0.95);
  }

  .viewicon.on {
    color: var(--text);
    background: color-mix(in srgb, var(--accent) 30%, transparent);
  }

  /* The read-here toggle is a different kind of choice from the four shapes,
     so a hairline separates it rather than a gap: same group, other question. */
  .viewsplit {
    width: 1px;
    margin: 2px 1px;
    background: color-mix(in srgb, var(--edge-soft) 90%, transparent);
  }

  .filters {
    display: flex;
    gap: 8px;
    flex: 0 0 auto;
  }

  /* One button per question. A switch that is off filters nothing; `on` is the
     only thing that fills it, so the glyph inside it is always the state the
     list is in rather than one of two halves competing for the same box. */
  .filter {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 26px;
    height: 24px;
    padding: 0;
    border: 1px solid color-mix(in srgb, var(--accent) 45%, transparent);
    border-radius: 999px;
    background: transparent;
    color: var(--text-dim);
    cursor: pointer;
    opacity: 0.5;
    transition:
      background-color 0.12s ease,
      color 0.12s ease,
      opacity 0.12s ease,
      transform 0.08s ease;
  }

  .filter svg {
    width: 14px;
    height: 14px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.4;
    stroke-linejoin: round;
  }

  /* The filled half of a state: the dot for unread, the star for starred. */
  .filter svg .filled {
    fill: currentColor;
  }

  .filter:hover,
  .filter:focus-visible {
    color: var(--text);
    background: color-mix(in srgb, var(--accent) 14%, transparent);
    opacity: 1;
  }

  .filter:active {
    transform: scale(0.95);
  }

  .filter.on {
    color: var(--text);
    background: color-mix(in srgb, var(--accent) 26%, transparent);
    border-color: var(--accent);
    opacity: 1;
  }

  .skeleton {
    display: flex;
    flex-direction: column;
    gap: 14px;
    padding: 14px 12px;
  }

  .skeleton-row {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  /* Skeleton bones, not `.bar`: that name is the header's control group. */
  .bone {
    height: 9px;
    border-radius: 5px;
    background: var(--hover, #2f2f2f);
    animation: pulse 1.1s ease-in-out infinite;
  }

  .bone.w-80 { width: 80%; }
  .w-60 { width: 60%; }
  .w-30 { width: 30%; height: 7px; }

  @keyframes pulse {
    0%, 100% { opacity: 0.45; }
    50% { opacity: 0.85; }
  }

  @media (prefers-reduced-motion: reduce) {
    .bone { animation: none; opacity: 0.55; }
  }

  .list {
    position: relative;
    display: flex;
    flex-direction: column;
    min-width: 0;
    height: 100%;
    /* `--pane-fill`, not `--bg`: with a drawn ground the pane thins with the
       rest of them so the rows scroll over it (see `app.css`). */
    background: var(--pane-fill, var(--bg));
    border-right: 1px solid var(--edge);
  }

  /* Nesting under a feed row: no height to fill, no edge to draw, no second
     scrollbar. The bar keeps the views and the feed's mark and drops the title,
     because the row above is the title. */
  .list.nested {
    height: auto;
    background: none;
    border-right: 0;
  }

  .list.nested .list-header {
    align-items: center;
    gap: 4px 8px;
    padding: 0 0 3px;
  }

  /* On a phone an unfolded feed's post list hangs inside the sidebar's own scroll
     box, and its bar pins directly under the row that opened it: the row is the
     band that says which feed you are in, and this is the band that says how it
     is being shown. `--pinned-row-h` is the row's measured height, published on
     the scroll box by `Sidebar`, so the two stack instead of covering each
     other; the 34px fallback is one frame's worth. */
  :global(html[data-device="phone"]) .list.nested .list-header {
    position: sticky;
    top: var(--pinned-row-h, 34px);
    z-index: 2;
    padding: 2px 8px 4px;
    background: var(--surface-solid);
    /* The row above carries the hairline; a second one here would read as two
       separate bands, which is the shape that was rejected once already. */
    box-shadow: none;
  }

  .list.nested .items {
    flex: 0 0 auto;
    overflow: visible;
    padding-bottom: 2px;
    /* A nested list is sized by its posts, not by a pane, so it must not be a
       size container: containment would size it as if it were empty and the
       posts would draw over whatever is beneath them. */
    container-type: normal;
  }

  .list-header {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px 12px;
    padding: 14px 16px 10px;
    border-bottom: 1px solid var(--edge-soft);
  }

  h1 {
    margin: 0;
    /* The mark sits beside the title, so the title has to be allowed to give up
       width before the count does. */
    min-width: 0;
    flex: 0 1 auto;
    font-size: 15px;
    font-weight: 600;
    letter-spacing: -0.01em;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  /* Sits with the title it belongs to, not in the toolbar: it marks a feed, and
     the toolbar is about how the posts are drawn. Quiet until it is on. */
  .mark {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex: 0 0 auto;
    width: 18px;
    height: 18px;
    padding: 0;
    border: 0;
    border-radius: 4px;
    background: none;
    color: var(--muted);
    cursor: pointer;
    transition: color 0.12s ease;
  }

  .mark svg {
    width: 11px;
    height: 11px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.6;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  .mark:hover {
    color: var(--text-dim);
  }

  .mark.on {
    color: var(--accent);
  }

  .mark.on svg {
    fill: color-mix(in srgb, var(--accent) 30%, transparent);
  }

  .mark:focus-visible {
    outline: 2px solid color-mix(in srgb, var(--accent) 55%, transparent);
    outline-offset: 1px;
  }

  .meta {
    font-size: 11px;
    color: var(--muted);
    white-space: nowrap;
  }

  .items {
    flex: 1;
    overflow-y: auto;
    /* One column, and it says so twice: `clip` on the other axis keeps a row
       that is a few pixels too wide from making this box horizontally
       scrollable (which made every vertical flick drift sideways), and
       `data-scroll-axis="y"` is the same statement to the drag module. */
    overflow-x: clip;
    /* The same air above the first row as below the last: a row's edge — its
       accent hairline, its turn, and the dark band inside it — was drawn flush
       against the header, so the first post of every list started under the
       header's rule and read as clipped. 12px is what the foot of the list
       already keeps, so the column is inset by one number rather than two. */
    padding-top: 12px;
    padding-bottom: 12px;
    /* The list scrolls the way the platform scrolls it. It was panned by the
       app's drag module (`touch-action: none`) so a flick and a mouse drag felt
       the same — but a scroll driven by `scrollTop` on every pointermove is a
       main-thread scroll on a WebView, and on a phone it drops frames on every
       column of prose. A finger now gets the compositor's own pan, with the
       momentum the platform already has; the mouse keeps the app's 1:1 drag and
       its throw (`lib/drag-scroll.ts` only claims a container whose computed
       `touch-action` is `none`). The tree in the sidebar keeps `none` because a
       carried feed row needs the finger to be the app's. */
    touch-action: pan-y;
    /* The scroll port is the measure of "how much you can see", so a picture
       can be capped against it rather than against the window: in a three-pane
       desktop window the list is most of the height, on a phone it is all of
       it, and 50cqh means the same thing in both. */
    container-type: size;
  }

  /* The bar the list is made of. One row per post, whichever shape it takes. */
  .row {
    position: relative;
    display: flex;
    align-items: stretch;
    border-bottom: 1px solid var(--border-soft);
  }

  /* Unread is said by the row, not beside the headline: an accent hairline on
     the bottom rim, with the faintest glow above it so it reads at a glance
     without becoming a bar. Read rows have no rim and step back as a whole —
     the title alone dimming was not enough to pick a row out at speed. The same
     two marks carry over to Cards, so a post looks read in every view of it. */
  .row:not(.read) {
    box-shadow:
      inset 0 -1px 0 color-mix(in srgb, var(--accent) 62%, transparent),
      inset 0 -7px 12px -9px color-mix(in srgb, var(--accent) 45%, transparent);
  }

  /* A regular row does not end in a corner: it turns. 30px on a 70–104px row is
     a squircle — square where it leaves the pane, round where it stops — which
     is the shape that keeps a column of rows from reading as a stack of bricks
     without turning each one into a pill. `overflow: hidden` is what makes it
     hold: the row's own background, its hairline and anything inside it are cut
     to the turn, so nothing paints the corner back in behind the accent. */
  /* A thin gap between one row and the next, so two rounded ends are two ends
     rather than one lump: enough air to separate them, not enough to turn a list
     into a stack of cards. The row's own hairline goes with it — the gap does
     that job now, and a line on top of a gap only doubles it. */
  /* An opened post is the row's second line, not a column beside its first:
     the row wraps, and the page inside it takes the whole width. */
  .items:not(.compact):not(.cards):not(.grid) .row.open {
    flex-wrap: wrap;
  }

  /* One height for every row in this view. The title holds two lines' worth of
     space and the preview two whether their text fills them or not, so the
     column reads as a column: what changes from post to post is how much text
     there is, never how tall the row it sits in is. An opened post is exempt —
     its article is inside the row and the row is a page then. */
  .items:not(.compact):not(.cards):not(.grid) .row:not(.open) .title {
    min-height: 2.7em; /* two lines at this title's own line-height */
  }

  .items:not(.compact):not(.cards):not(.grid) .row:not(.open) .preview {
    min-height: 2.8em; /* two lines at this preview's */
  }

  .items:not(.compact):not(.cards):not(.grid) .row:not(.open) .byline {
    min-height: 1.4em;
    line-height: 1.4;
  }

  /* The reserved lines go where the eye expects them: headline at the top, the
     byline on the row's floor. A post with no summary then has air *between* its
     two lines rather than a hole above a byline that never moved. */
  .items:not(.compact):not(.cards):not(.grid) .row:not(.open) .body {
    justify-content: space-between;
  }

  .items:not(.compact):not(.cards):not(.grid) .row {
    border-bottom: 0;
    /* The turn is a setting in two directions, and the four radii arrive from `turnCorners` as
       custom properties: one source, so the row and the accent laid over it cannot disagree about
       where the curve is. Longhands rather than the shorthand because a corner carries two values —
       the setting across, half the row down — which is what stops a 60px turn on a 64px row being
       scaled by the browser into a shape its accent does not share. */
    border-top-left-radius: var(--turn-tl, 0);
    border-top-right-radius: var(--turn-tr, 0);
    border-bottom-right-radius: var(--turn-br, 0);
    border-bottom-left-radius: var(--turn-bl, 0);
    /* Separation by space, not by a rule: the rows already stack in normal flow,
       so this is a margin rather than a gap. */
    margin-bottom: 4px;
    /* An inner shadow on the turn, deepest at the end: the row's right hand side
       sits back a little behind the accent, so the end reads as an edge with
       thickness rather than a flat shape with a line on it. */
    /* Flat, and only flat: a soft shadow dropped to the right of the turn. No
       inner light, no bevel — the end stays a 2D shape with a curve, and the
       shadow is what gives it a little relief against the column. It needs the
       9px of margin below to have anywhere to fall. */
    box-shadow: 3px 2px 6px -4px rgba(0, 0, 0, 0.55);
    /* Away from the pane's edge, so the turn has room to be seen as a turn. Held
       against the edge it either looks like a cut-off corner or asks for the two
       corners it leaves to be filled in, and a filled gap between two pills reads
       as a rail down the column rather than as a row ending.
       3px, not 9: the dropped shadow reaches about 2px past the row (3px offset,
       6px blur, -4px spread), so the row's edge and its shadow both stay clear
       of the scrollbar, which is 5px of its own and sits beyond this margin. */
    margin-right: 3px;
  }

  /* The end moved to the other side: the room it keeps for its shadow and its accent moves with it,
     or a left-hung turn would sit against the pane's edge with its shadow cut off. */
  .items.turn-left:not(.compact):not(.cards):not(.grid) .row {
    margin-right: 0;
    margin-left: 3px;
    box-shadow: -3px 2px 6px -4px rgba(0, 0, 0, 0.55);
  }

  /* Both ends turn, so both ends keep the room. */
  .items.turn-both:not(.compact):not(.cards):not(.grid) .row {
    margin-left: 3px;
    box-shadow: 3px 2px 6px -4px rgba(0, 0, 0, 0.55), -3px 2px 6px -4px rgba(0, 0, 0, 0.55);
  }

  /* Unread is the accent of that turn, filled: 5px along the right edge and 1px
     along the bottom and 1px along the top, as borders of the same rounded box.
     They meet inside the corner and run into each other there, so the accent is
     one continuous piece that closes the turn — no open end to read as a gap,
     and nothing outside the row to fill in afterwards, because the accent is the
     border of the shape the row already is. */
  .items:not(.compact):not(.cards):not(.grid) .row:where(:not(.read), .starred)::after {
    content: "";
    position: absolute;
    inset: 0 0 -1px 0;
    pointer-events: none;
    /* Two washes. The first fills the end itself, deepest at the edge and gone
       by the middle of the row, so an unread post reads as a lit end rather than
       a row with a line down it. The second darkens the band towards the row's
       outer edge — a border cannot take a gradient, so the band gets one laid
       over it. */
    background:
      linear-gradient(to right, transparent calc(100% - 5px), rgba(0, 0, 0, 0.45) 100%),
      linear-gradient(
        to left,
        color-mix(in srgb, var(--accent) 18%, transparent) 0,
        color-mix(in srgb, var(--accent) 8%, transparent) 36px,
        color-mix(in srgb, var(--accent) 3%, transparent) 50%,
        transparent 64%
      );
    border-right: 5px solid color-mix(in srgb, var(--accent) 92%, transparent);
    border-top: 1px solid color-mix(in srgb, var(--accent) 58%, transparent);
    border-bottom: 1px solid color-mix(in srgb, var(--accent) 58%, transparent);
    border-top-left-radius: var(--turn-tl, 0);
    border-top-right-radius: var(--turn-tr, 0);
    border-bottom-right-radius: var(--turn-br, 0);
    border-bottom-left-radius: var(--turn-bl, 0);
  }

  /* The same accent hung on the left: the thick edge, the dark band that gives it depth and the
     wash that lights it are all mirrored, because a band lit on one side only reads as thinner
     than the one it is mirroring. */
  .items.turn-left:not(.compact):not(.cards):not(.grid) .row:where(:not(.read), .starred)::after {
    border-right: 0;
    border-left: 5px solid color-mix(in srgb, var(--accent) 92%, transparent);
    background:
      linear-gradient(to left, transparent calc(100% - 5px), rgba(0, 0, 0, 0.45) 100%),
      linear-gradient(
        to right,
        color-mix(in srgb, var(--accent) 18%, transparent) 0,
        color-mix(in srgb, var(--accent) 8%, transparent) 36px,
        color-mix(in srgb, var(--accent) 3%, transparent) 50%,
        transparent 64%
      );
  }

  /* Both ends: two thick edges, two bands, and the washes meeting in the middle of the row. */
  .items.turn-both:not(.compact):not(.cards):not(.grid) .row:where(:not(.read), .starred)::after {
    border-left: 5px solid color-mix(in srgb, var(--accent) 92%, transparent);
    background:
      linear-gradient(to right, transparent calc(100% - 5px), rgba(0, 0, 0, 0.45) 100%),
      linear-gradient(to left, transparent calc(100% - 5px), rgba(0, 0, 0, 0.45) 100%),
      linear-gradient(
        to left,
        color-mix(in srgb, var(--accent) 16%, transparent) 0,
        transparent 42%
      ),
      linear-gradient(
        to right,
        color-mix(in srgb, var(--accent) 16%, transparent) 0,
        transparent 42%
      );
  }

  /* Half a turn, rather than a pill's whole right side: only the bottom of the
     row turns — bottom right, and bottom left so the foot matches itself — and
     the accent along that foot is as thick as the accent down the right edge
     (5px against 5px). Both are borders of the same rounded box, so at the
     corner they meet inside the radius and continue into each other: the row's
     foot is one piece of accent, thick, with no join to hide. The top of the row
     is square and unmarked, which is what makes the column read as a list of
     feet rather than a stack of capsules. */
  .items.half-end:not(.compact):not(.cards):not(.grid) .row {
    /* One thickness for the whole foot. Every accent line of this shape reads
       it — edge, foot and the bands that give them depth — so the three sides
       cannot drift apart, and making the shape thinner is one number. */
    --foot: 2px;
    border-top-left-radius: var(--turn-tl, 0);
    border-top-right-radius: var(--turn-tr, 0);
    border-bottom-right-radius: var(--turn-br, 0);
    border-bottom-left-radius: var(--turn-bl, 0);
    /* Both ends of the foot match, so the row steps in from the pane's edge on
       both sides by the 9px it already kept on its right. The right side and its
       shadow are untouched; this is the same measurement, mirrored. */
    margin-left: 9px;
  }

  /* The left edge of the foot is as thick as the right one: 5px of accent, the
     same border of the same rounded box, so the two corners are one shape seen
     from either end rather than a thick end and a cut corner. The dark band that
     gives the right edge its depth is mirrored for the same reason — an accent
     5px wide that is lit flat reads thinner than the one that is not. */
  .items.half-end:not(.compact):not(.cards):not(.grid) .row:where(:not(.read), .starred)::after {
    border-top-left-radius: var(--turn-tl, 0);
    border-top-right-radius: var(--turn-tr, 0);
    border-bottom-right-radius: var(--turn-br, 0);
    border-bottom-left-radius: var(--turn-bl, 0);
    /* The foot lives inside the row: the border is not drawn a pixel past it,
       and the corner is the row's own corner. */
    inset: 0;
    border-bottom-width: var(--foot);
    border-right-width: var(--foot);
    border-left: var(--foot) solid color-mix(in srgb, var(--accent) 92%, transparent);
    background:
      linear-gradient(to left, transparent calc(100% - var(--foot)), rgba(0, 0, 0, 0.45) 100%),
      linear-gradient(to right, transparent calc(100% - var(--foot)), rgba(0, 0, 0, 0.45) 100%),
      linear-gradient(
        to left,
        color-mix(in srgb, var(--accent) 14%, transparent) 0,
        color-mix(in srgb, var(--accent) 6%, transparent) 30px,
        color-mix(in srgb, var(--accent) 2%, transparent) 44px,
        transparent 56%
      );
  }

  /* The accent the foot is drawn in is the whole of it: the row's own hairline
     would sit 1px above a 2px border and read as a second, muddier line, so the
     foot takes that job over and the glow above it is tightened to a shadow
     rather than a band. The drop shadow to the right is kept as it was. */
  .items.half-end:not(.compact):not(.cards):not(.grid) .row:not(.read) {
    box-shadow:
      3px 2px 7px -4px rgba(0, 0, 0, 0.55),
      inset 0 -5px 9px -8px color-mix(in srgb, var(--accent) 40%, transparent);
  }

  /* The picture in a footed row sits level with the title rather than centred on
     the row — a centred picture on a tall row hangs low, into the turn — and the
     square is a little smaller than it is in the pill's shape, with a margin
     under it of its own, so even the shortest row keeps the foot's 30px clear of
     it. Its height is fixed, so a picture can never stretch a row. */
  .items.half-end:not(.compact):not(.cards):not(.grid) .thumb {
    /* The size is the row's, not this shape's: one picture size in every row, and
       this is only where it sits. The footed row is the one most rows take, so at
       a size of its own it was the only row in the pane that disagreed — and at
       50 the picture sat in a band of empty row, a stamp with a third of the row's
       height left over around it. */
    align-self: flex-start;
    margin-top: 1px;
    margin-bottom: 3px;
  }

  /* Off the accent a little further than the text sits: a coloured block against
     a coloured edge reads as touching long before it actually does. */
  .items.half-end:not(.compact):not(.cards):not(.grid) .thumb.left {
    margin-left: 0;
    margin-right: 4px;
  }

  /* Filled rather than inset: the picture is the row's corner. It is as tall as
     the row and square, flush to the row's own edges, and the turn does the
     shaping — the row clips it, so the bottom-left curve cuts the picture itself
     instead of the picture sitting in a smaller rounded box beside it. Nothing
     is inset from anything, so the row's own padding goes and the text takes it
     back where it needs it. */
  .items.flush-thumb:not(.compact):not(.cards):not(.grid) .row {
    overflow: hidden;
  }

  .items.flush-thumb:not(.compact):not(.cards):not(.grid) .item {
    padding: 0;
  }

  /* The text takes back the gutter the picture no longer takes, in the shape's
     own numbers: the footed row is the tighter of the two, and the two numbers
     live with the shape rather than in this rule. */
  .items.flush-thumb:not(.compact):not(.cards):not(.grid) .body {
    padding: calc(var(--flush-block, 6px) * var(--row-scale, 1)) 6px
      calc(var(--flush-block, 6px) * var(--row-scale, 1)) var(--flush-text, 10px);
  }

  .items.flush-thumb:not(.compact):not(.cards):not(.grid) .thumb {
    /* The row's height, and as wide as it is tall: the user's picture size sets
       the inset square, and this shape does not use it. The height is stated
       rather than left to the flex line, because a stretched box plus a ratio is
       the one combination engines disagree about, and disagreeing means nothing
       is drawn. */
    position: relative;
    width: auto;
    height: 100%;
    aspect-ratio: 1;
    min-width: calc(40px * var(--row-scale, 1));
    align-self: stretch;
    margin: 0;
    border-radius: 0;
  }

  /* The picture is taken out of the box's measurements, or its own pixel width
     would decide how wide the corner is before the height ever got a say. */
  .items.flush-thumb:not(.compact):not(.cards):not(.grid) .thumb img {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
  }

  /* The row's own content clears that new left edge by the 11px the actions
     clear the right one with, so a picture on the leading side is inset like the
     marks on the trailing side instead of sitting on the accent — which is what
     clipped it against the turn. Nothing on the right moves. */
  .items.half-end {
    /* What the filled picture gives back when it takes the corner: the footed
       row is tighter than the pill's, so its text steps in further and its
       padding is smaller. */
    --flush-block: 4px;
    --flush-text: 12px;
  }

  /* The filled picture takes the padding and hands it back to the text, so this
     rule stands aside while it does — the flush rules come earlier in the sheet
     and would otherwise lose to it. */
  .items.half-end:not(.flush-thumb):not(.compact):not(.cards):not(.grid) .item {
    /* Tighter than the pill's row: the foot makes the row read as a slab, and a
       slab with the pill's air reads as a loose one. The picture is bigger and
       everything around it smaller, which is the difference between a row with a
       margin and a row with a picture in it. */
    padding: calc(4px * var(--row-scale, 1)) 6px calc(4px * var(--row-scale, 1)) 12px;
  }

  .items.half-end:not(.compact):not(.cards):not(.grid) .body {
    gap: 2px;
  }

  /* The pill steps in from the end it sits against, and follows the foot's
     thickness: it moves left away from the accent, and up off the foot by
     exactly what the foot takes. Its radius is the row's own turn less that
     thickness, so the two curves run parallel rather than crossing. */
  .items.half-end:not(.compact):not(.cards):not(.grid) .acts {
    margin: 2px 11px 4px 0;
    border-radius: max(0px, calc(var(--row-turn, 30px) - var(--foot)));
  }

  /* The foot hung from the top: the thick accent and its dark band move to the top edge, and the
     foot keeps the thin line the top used to carry. Everything else about the shape is unchanged —
     it is the same slab, upside down. */
  .items.half-end.turn-top:not(.compact):not(.cards):not(.grid) .row:where(:not(.read), .starred)::after {
    border-top-width: var(--foot);
    border-bottom-width: 0;
    background:
      linear-gradient(to left, transparent calc(100% - var(--foot)), rgba(0, 0, 0, 0.45) 100%),
      linear-gradient(to right, transparent calc(100% - var(--foot)), rgba(0, 0, 0, 0.45) 100%),
      linear-gradient(
        to left,
        color-mix(in srgb, var(--accent) 14%, transparent) 0,
        color-mix(in srgb, var(--accent) 6%, transparent) 30px,
        color-mix(in srgb, var(--accent) 2%, transparent) 44px,
        transparent 56%
      );
  }

  .row.read {
    opacity: 0.48;
  }

  /* A starred post dims less than a plain read one: at 0.48 the star's gold goes
     to mustard and reads as "not starred", which is the report this answers. It
     sits above the hover rule on purpose — same specificity, later wins — so a
     pointer still brightens the row to 0.85. */
  .row.read.starred {
    opacity: 0.62;
  }

  .row.read:hover,
  .row.read.selected {
    opacity: 0.85;
  }

  /* Cards dim a read post harder than the list does. A card is mostly picture,
     and a picture at 0.48 still looks like a picture — the owner read a card
     view of already-read comics as "nothing here tells me what I have read".
     The centred card is the one being read, so it keeps more of its weight than
     its neighbours (0.6, not 0.32) while still saying it is read: a view of
     nothing but read posts must not be a view of full-strength cards, and it
     must not be a view of nothing either. */
  .cards .row.read {
    opacity: 0.32;
  }

  .cards .row.read.held {
    opacity: 0.6;
  }

  /* A star in a dimmed card goes mustard at 0.32, which was its own report once —
     the same exemption the list rows carry, at the cards' own weight. */
  .cards .row.read.starred {
    opacity: 0.55;
  }

  /* The pointer still brightens what it is over: the dimming is about state, not
     about the card being unreachable. */
  .cards .row.read:hover,
  .cards .row.read.selected {
    opacity: 0.85;
  }

  /* A starred post is marked in the star's own colour. The card's marks all read
     --accent — the unread rim, the picture's mat, the page pips — so pointing
     --accent at the star for that row marks it once, in the colour the star
     button beside it already uses, instead of in the app's accent while the star
     burns a different one. */
  .row.starred {
    --accent: var(--star);
  }

  /* A starred post keeps the star's edge once it has been read.

     The star is a fact about the post, not about whether it is new: a post read
     this morning and starred this afternoon was drawn with no gold at all, because
     the accent edge above is the unread language and the wash was the only thing
     the star could colour. The edge now belongs to `:where(:not(.read), .starred)`
     — starred or unread — and the WASH stays unread-only, so the two states are
     still told apart at a glance: a wash is new, an edge is starred, both is both. */
  .items:not(.compact):not(.cards):not(.grid) .row.read.starred::after {
    background: none;
  }

  /* And it dims less than a plain read post. At the read row's 0.48 the star's
     gold goes to mustard, which is exactly what "some of them have no gold" looked
     like; 0.62 keeps the row quieter than unread without turning the one colour
     that says "starred" into a muddy one. It sits above, next to the rule it
     softens, so a hover still brightens the row to 0.85. */

  .row:hover {
    background: var(--hover);
  }

  .row.selected {
    background: var(--accent-soft);
  }

  .item {
    display: flex;
    flex: 1;
    gap: 10px;
    min-width: 0;
    /* Row height, type and thumbnail are one scale: growing the picture without
       the type (or the other way round) makes the row look broken, not larger. */
    padding: calc(6px * var(--row-scale, 1)) 6px;
    border: 0;
    background: none;
    color: inherit;
    font: inherit;
    text-align: left;
    cursor: pointer;
  }

  .dot {
    flex: none;
    width: 6px;
    height: 6px;
    margin-top: 6px;
    border-radius: 50%;
    background: var(--accent);
  }

  .dot.hidden {
    background: transparent;
    box-shadow: inset 0 0 0 1px var(--border);
  }

  .body {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 3px;
    min-width: 0;
  }

  .line {
    display: flex;
    gap: 8px;
    min-width: 0;
  }

  .title {
    font-size: calc(13.5px * var(--row-scale, 1));
    font-weight: 550;
    line-height: 1.35;
    overflow: hidden;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
  }

  .read .title {
    font-weight: 450;
    color: var(--text-dim);
  }

  .preview {
    font-size: calc(12px * var(--row-scale, 1));
    line-height: 1.4;
    color: var(--muted);
    overflow: hidden;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
  }

  .byline {
    display: flex;
    gap: 8px;
    font-size: calc(11px * var(--row-scale, 1));
    color: var(--muted);
    min-width: 0;
  }

  .feed-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    max-width: 60%;
  }

  .time {
    flex: none;
  }

  /* The picture the feed itself chose. Rendered only when a feed offered one,
     so text-only feeds keep the plain row instead of a row of empty boxes. */
  .thumb {
    display: block;
    flex: none;
    align-self: center;
    /* 64, not 48: at the default scale a row is tall enough for the picture to
       read as the post's face rather than a stamp beside it, and the box no
       longer leaves a band of empty row above and below it. */
    width: calc(64px * var(--row-scale, 1) * var(--thumb-scale, 1));
    height: calc(64px * var(--row-scale, 1) * var(--thumb-scale, 1));
    /* Close to the row's edge, so the width the pane has is spent on the
       picture instead of on the gap around it. */
    margin-left: 6px;
    border-radius: 6px;
    overflow: hidden;
    background: var(--hover);
  }

  /* Left is a real move, not a mirror: the picture takes the row's leading
     edge and the read dot steps in after it, so the dot stays adjacent to the
     title it qualifies. */
  .thumb.left {
    order: -1;
    margin-left: 0;
    margin-right: 6px;
  }

  .thumb img,
  .lead img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
    color: transparent;
  }

  /* Star and read: quiet until wanted, always present, and out of the way of
     the row's own click. */
  .acts {
    display: flex;
    flex: none;
    /* Star and read are two targets on one line, not a column: a stacked pair
       costs a row its height and puts one of them where the thumb is not. */
    flex-direction: row;
    align-items: center;
    justify-content: center;
    gap: 8px;
    /* Away from the pane's edge, which a target should not hug. */
    padding: 2px 28px 2px 0;
  }

  .act {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 24px;
    height: 24px;
    padding: 0;
    border: 0;
    border-radius: 5px;
    background: none;
    color: var(--muted);
    cursor: pointer;
    opacity: 0.55;
    transition: opacity 0.12s ease, color 0.12s ease, background-color 0.12s ease;
  }

  .act svg {
    width: 16px;
    height: 16px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.4;
    stroke-linejoin: round;
  }

  .row:hover .act,
  .act.on,
  .act:focus-visible {
    opacity: 1;
  }

  /* Hover keeps the hue it has: a mark that turns white under the pointer stops
     being the mark. The wash behind it is the feedback. */
  .act:hover {
    background: color-mix(in srgb, var(--accent) 18%, transparent);
  }

  /* A per-post mark is a glyph seat: pressed, it answers like the bar's own. */
  .act:active {
    transform: scale(0.95);
  }

  /* One colour per action, so a row says what its three marks are: the star in
     gold, the read mark in the theme's trim, the link in its own blue. All three
     are names rather than colours — `--act-*` resolves to a single quiet ink
     when the Buttons row is set to Monotone, which is how the row looked before
     there was a choice. */
  .act.star {
    color: var(--act-star);
  }

  .act.mark {
    color: var(--act-read);
  }

  .act.open {
    color: var(--act-link);
  }

  /* A thumb's target, without a thumb's footprint.
     -------------------------------------------------------------------------
     The three marks are one pill, and how far apart they sit depends on the
     view: 8px in a row, 4px in the tree, 3px in a grid. A 44px box on each would
     cover most of its neighbour, so each box grows to the middle of the gap —
     `100%` of the mark plus the gap — and stops there. `--tap44-gap` is declared
     beside every one of those gaps above; the fallback of 0 is "no growth
     sideways", which is the safe answer if a new view forgets to say.
     Vertically the box is 44 by default. In the tree it stops at the pill: a
     tree row is one line tall, so the post above and the post below are the
     nearest controls and they keep every pixel of their own hit area. */
  :global(html[data-device="phone"]) .act.tap44 {
    --tap44-w: calc(100% + var(--tap44-gap, 0px));
  }

  /* The gap each pill is drawn with, restated for the hit boxes beside the rule
     that reads it. Every one of these is the same number as the `gap:` on the
     same selector above — a box sized for a spacing the view is not using would
     either stop short of the thumb or cover the neighbour. */
  :global(html[data-device="phone"]) .acts {
    --tap44-gap: 8px;
  }

  :global(html[data-device="phone"]) .items.compact .acts {
    --tap44-gap: 8px;
  }

  :global(html[data-device="phone"]) .compact .acts {
    --tap44-gap: 4px;
  }

  :global(html[data-device="phone"]) .grid .acts {
    --tap44-gap: 6px;
  }

  :global(html[data-device="phone"]) .cards .acts {
    --tap44-gap: calc(8px * var(--row-scale, 1));
  }

  :global(html[data-device="phone"]) .compact .act.tap44 {
    --tap44-h: calc(100% + 4px);
  }

  /* The three actions are one object at the row's end, not three glyphs that
     happen to be near each other.

     It sits 5px inside the row, so the accent trim painted on that edge is
     outside it rather than sliced through it, and its radius is the row's own
     turn less that 5px — 25 against 30 — so the two curves run parallel to the
     end instead of crossing. A dark wash, not a light one: the pill is a recess
     in the row, and black at a few percent sinks in both themes without a
     colour of its own. Read rows dim the whole thing, pill included. */
  .items:not(.compact):not(.cards):not(.grid) .acts {
    margin: 5px 5px 5px 0;
    padding: 0 20px 0 14px;
    /* The row's turn less the 5px the accent takes: the two curves run parallel
       at any radius, and a squared row takes the radius to nothing. */
    border-radius: max(0px, calc(var(--row-turn, 30px) - 5px));
    background: color-mix(in srgb, #000 12%, transparent);
  }

  /* Read is shown by the mark's own colour, so it needs something else to be a
     state: a wash of that same colour, quiet enough to read at a glance. */
  .act.mark.on {
    color: var(--act-read);
    background: color-mix(in srgb, var(--act-read) 22%, transparent);
  }

  /* A starred post fills the star instead of recolouring it. */
  .act.star.on svg {
    fill: currentColor;
  }

  /* Thumbs need bigger targets than pointers do. */
  /* A finger is not a cursor with a 1px hotspot. 20px is right for a mouse and
     too small for a thumb, and these two toggles are the ones a phone needs to
     reach without missing. */
  @media (pointer: coarse) {
    .act {
      width: 34px;
      height: 34px;
      opacity: 1;
    }

    .act svg {
      width: 15px;
      height: 15px;
    }

    /* The views and the filter pills are the way into the list at all on a
       phone, where there is no other column to change. 21x19 is a mouse size. */
    .bar {
      --viewbox-w: 32px;
      --viewbox-h: 30px;
    }

    .viewicon svg {
      width: 14px;
      height: 14px;
    }

    .filter {
      /* Thumb-sized, and now literally the same box as the view icons beside
         them: 32x30 was the view icons' size while these were 30x30. */
      width: var(--viewbox-w);
      height: var(--viewbox-h);
    }

    .filter svg {
      width: 16px;
      height: 16px;
    }

    .filters {
      gap: 6px;
    }

    /* The list's toggles are thumb targets on a phone, not pointer targets. */
    .compact .act {
      width: 30px;
      height: 30px;
    }

    .compact .act svg {
      width: 18px;
      height: 18px;
    }
  }

  /* ----------------------------------------------------------------- tree --
     The posts filed under their dates: a month, the weeks in it, the days in
     those, and then the posts — one line each: headline, feed and time. No
     preview, no picture; that is the trade for fitting twice as many on a
     screen. */
  .compact .item {
    /* The row's own gutter is small on purpose: a list row is a line of text and
       every pixel of side padding is a pixel of headline lost. The toggles'
       clearance is made on the other side of the row, not here — but the line
       starts in from the edge by the tree's own step, three of them, because
       what it is filed under is a day and a day is two steps in. A post that sat
       at the edge would hang to the left of every tab above it: the nesting has
       to get deeper as it opens, never shallower. */
    padding: calc(6px * var(--row-scale, 1)) 8px calc(6px * var(--row-scale, 1)) calc(3 * var(--tab-step) + 8px);
  }

  /* A nested list hangs under the feed row that names it, and has no tabs of its
     own, so it keeps the plain gutter instead of the tree's indent. */
  .list.nested .items .item {
    padding-left: 8px;
  }

  .compact .body {
    flex-direction: row;
    align-items: baseline;
    gap: 10px;
  }

  .compact .line {
    flex: 1;
    align-items: baseline;
  }

  .compact .dot {
    margin-top: 0;
    align-self: center;
  }

  .compact .title {
    display: block;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    font-size: calc(12.5px * var(--row-scale, 1));
  }

  .compact .byline {
    flex: none;
    font-size: calc(10.5px * var(--row-scale, 1));
  }

  .compact .acts {
    flex-direction: row;
    align-items: center;
    gap: 4px;
    /* Away from the pane's edge: a target that hugs the margin is both easy to
       miss and easy to hit by accident while scrolling. */
    padding: 2px 16px 2px 0;
  }

  .compact .act {
    width: 24px;
    height: 24px;
    border-radius: 6px;
  }

  .compact .act svg {
    width: 16px;
    height: 16px;
  }

  /* ------------------------------------------------------------- date tabs --
     A month, the weeks inside it, the days inside those. Each tab is the front
     of a folder: rounded on top, open at the bottom, and set in further than the
     one it belongs to, so the nesting is legible before a word is read. */
  .items {
    /* The tree's step: month at the edge, week one step in, day two, and the
       posts under a day one step further than the day they are filed in. One
       number, so a post can never sit outside a tab it belongs to. */
    --tab-step: 14px;
  }

  .items .tab {
    display: flex;
    align-items: center;
    gap: 6px;
    width: fit-content;
    max-width: calc(100% - var(--depth, 0) * var(--tab-step));
    /* The step in: a month at the pane's edge, a week one step in, a day two. */
    margin: calc(5px * var(--row-scale, 1)) 0 0 calc(var(--depth, 0) * var(--tab-step));
    padding: 2px 9px 3px 5px;
    border: 1px solid var(--border-soft);
    /* No bottom edge: the tab is the top of a box, not a chip floating alone. */
    border-bottom-color: transparent;
    border-radius: 8px 8px 0 0;
    background: color-mix(in srgb, var(--accent) calc(4% + var(--depth, 0) * 4%), transparent);
    color: var(--muted);
    font: inherit;
    font-size: calc(11px * var(--row-scale, 1));
    letter-spacing: 0.015em;
    cursor: pointer;
    transition: color 120ms ease, background 120ms ease;
  }

  .items .tab:hover {
    color: var(--text);
    background: color-mix(in srgb, var(--accent) calc(8% + var(--depth, 0) * 5%), transparent);
  }

  .items .tab:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }

  .items .tab .caret {
    flex: none;
    width: 10px;
    height: 10px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.9;
    stroke-linecap: round;
    stroke-linejoin: round;
    /* Open points down at what it holds; shut points at the tab itself. */
    transform: rotate(90deg);
    transition: transform 130ms ease;
  }

  .items .tab.closed .caret {
    transform: none;
  }

  .items .tab-name {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .items .tab-count {
    flex: none;
    opacity: 0.5;
    font-size: calc(10px * var(--row-scale, 1));
    font-variant-numeric: tabular-nums;
  }

  /* A month is the heading of the list, so it is the one that speaks up. */
  /* The account a list belongs to. A whole reading list is not a month: it is the
     heading the months are filed under, so it says its name in the size it was
     written in and holds the pane's edge — the fold underneath is what steps in. */
  .items .tab.account {
    color: var(--text);
    font-weight: 600;
    font-size: calc(11px * var(--row-scale, 1));
    letter-spacing: 0.01em;
    border-color: var(--border);
  }

  .items .tab.month {
    color: var(--text-dim);
    text-transform: uppercase;
    font-size: calc(10px * var(--row-scale, 1));
    letter-spacing: 0.08em;
  }

  /* --------------------------------------------------------------- cards --
     The picture gets the width and the headline sits under it. */
  .cards {
    display: flex;
    flex-direction: column;
    gap: 10px;
    /* No scrollbar gutter: a comic card is the widest thing in the app and the
       classic bar costs it 15px of picture on every desktop. Scrolling is
       unchanged — the wheel, the pull and the keys all still work — only the
       drawn bar goes. */
    scrollbar-width: none;
    /* The native snap is the fine-pointer fallback; a finger turns it off in
       the coarse-pointer block below and lets the app's spring do the settle.
       Proximity rather than mandatory: a comic taller than the pane still has
       to be scrolled through by hand, and a mandatory snap would keep dragging
       it back to its own middle. */
    scroll-snap-type: y proximity;
    /* The cards' edges fade into the pane instead of being cut off by it: the
       sliver of the card above and below reads as more of the stream rather than
       as a card that is somehow broken. The same length the fit leaves for those
       slivers, so a fitted card sits exactly past its own fade and stays crisp.
       A backdrop blur would need a strip pinned outside the scroller, which this
       component does not have; a fade says the same thing with paint only. */
    --card-peek: 24px;
    -webkit-mask-image: linear-gradient(
      to bottom,
      transparent 0,
      #000 var(--card-peek),
      #000 calc(100% - var(--card-peek)),
      transparent 100%
    );
    mask-image: linear-gradient(
      to bottom,
      transparent 0,
      #000 var(--card-peek),
      #000 calc(100% - var(--card-peek)),
      transparent 100%
    );
    /* A card is the pane: no gutter down the sides, and none above the first or
       below the last, so its four edges sit on the same margin. The gap between
       cards is the only space in the column, which is why stepping one card puts
       it exactly on the top edge instead of ten pixels below it. */
    padding: 0;
    /* Where `center` snaps to, written down: the snapport is the port reduced by
       this, and `centreCard` centres against the port's own middle, so a snap
       point at 0 is the same place the wheel puts a card. The number is the
       column's own block padding, which is none — the list *is* the pane. If a
       padding is ever added above, it has to be added here too, or every card
       the thumb lets go of lands half that padding off where the wheel had just
       put the same card. */
    scroll-padding-block: 0;
  }

  .cards::-webkit-scrollbar {
    width: 0;
    height: 0;
  }

  /* The same line the article pane draws when a wheel pushes past the end of a
     page: it fills from the edge the next card is on, so the effort between
     "the comic has ended" and "the next card" is visible before it happens. */
  .card-pull {
    position: absolute;
    right: 0;
    bottom: 0;
    left: 0;
    z-index: 3;
    height: 3px;
    transform: scaleX(var(--p, 0));
    transform-origin: left center;
    background: var(--accent);
    opacity: 0;
    pointer-events: none;
    transition: transform 80ms linear, opacity 120ms ease;
  }

  .card-pull.visible {
    opacity: 0.9;
  }

  /* Scrolling up fills from the top edge, so the direction reads as well as
     the amount. */
  .card-pull.up {
    top: 0;
    bottom: auto;
    transform-origin: right center;
  }

  @media (prefers-reduced-motion: reduce) {
    .card-pull {
      transition: none;
    }
  }

  /* A card taller than the pane is read by scrolling it, so it is exempt: the
     list drops snapping while one is the card in the middle, and takes it back
     when the next one fits. */
  .cards[data-tallcard="true"] {
    scroll-snap-type: none;
  }

  /* While a mouse pan is in hand the column follows the pointer exactly:
     snapping mid-drag pulls the card back out from under the hand, and the drag
     then has to be long enough to beat the pull instead of just long enough to
     mean something. The pan's end decides the card — see `onPanUp`. */
  :global(.drag-panning) .cards {
    scroll-snap-type: none;
  }

  /* While the wheel is stepping the thread places the card itself, so the snap
     engine must not also place it — see `centreCard`. */
  /* Global because the class is put on the element directly: it has to be in
     force for the scroll assignment in the same tick, and a state change would
     not have reached the DOM yet. */
  :global(.cards.stepping) {
    scroll-snap-type: none;
  }

  /* A finger's landing is the app's own spring (`settleTouchCard`), not the
     scroll-snap engine's pull to the middle: leaving native snapping on would
     make the two fight over the same release. A tall card still keeps its free
     scroll because `settleTouchCard` leaves it alone. */
  @media (pointer: coarse) {
    .cards {
      scroll-snap-type: none;
    }
  }

  .cards .row {
    /* The cards column is a flex container inside a scroll port with a definite
       height, so without this every row shrinks to nothing as if it were meant
       to fit: 40 posts became 40 slivers, and `loading="lazy"` had no reason to
       hold anything back because everything was "in view". */
    flex: none;
    /* The same place the wheel steps to, so a thumb and a mouse land alike. */
    scroll-snap-align: center;
    border-block: 1px solid var(--border-soft);
    border-inline: 0;
    border-radius: 0;
    overflow: hidden;
    background: var(--surface);
    transition: border-color 0.12s ease;
  }

  .cards .row:hover {
    border-color: color-mix(in srgb, var(--accent) 45%, var(--border-soft));
  }

  .cards .row.selected {
    border-color: var(--accent);
  }

  .cards .item {
    flex-direction: column;
    gap: 0;
    padding: 0;
  }

  /* A phone's cards run to the glass. The item itself carries no side padding,
     but an unfolded feed's list is nested inside the sidebar and the tree's own
     8px gutter (`.list.nested .items .item`) was holding the picture — and the
     strip under it — off the left edge. The words keep their inset; the picture
     is the card. */
  :global(html[data-device="phone"]) .cards .item {
    padding-inline: 0;
  }

  /**
   * The card's picture window is one shape for every post — a comic page's 5:7.5
   * — and the picture is fitted inside it rather than cropped into it.
   *
   * Cards used to crop each lead to a 16:9 band, which is right for a photograph
   * beside a headline and destroys a page of comics: the top and bottom were
   * simply gone until the article was opened. `contain` shows the whole file,
   * whatever its shape, as large as the window allows; the S/M/L control sizes
   * the window's width and the aspect gives the height, so a card is a page.
   */
  .cards .lead {
    /* A flex child of the column, like the row was: without `flex: none` the
       picture is what gets shrunk to make the card fit, so every card lost its
       image and the row was text-only. */
    flex: none;
    display: block;
    /* The column's whole width: a page is read at the width it has. `inline-size`
       containment gives the picture a way to cap itself against this width, so a
       page taller than a page-and-a-half shrinks to fit instead of running on. */
    width: 100%;
    container-type: inline-size;
    overflow: hidden;
    /* The air around a picture — the narrow bars either side of a tall page, the
       strip under a short one — is not empty page, it is the card's mat: a
       darker wash of the accent, so a comic sits in the card rather than
       floating on the pane's own background. */
    background: color-mix(in srgb, var(--accent) 28%, var(--bg));
  }

  /* A starred card says so in the strip under its page. The mat is the star's own
     gold at nearly double the strength it gets from the row's accent, and a 3px
     band of that gold runs along the card's bottom edge: at the plain weight a
     card of read comics gave no way to pick the starred ones out, because the
     picture is most of the card and the only gold was a 28% wash in bars that a
     full-width page crops away. */
  .cards .row.starred .lead {
    background: color-mix(in srgb, var(--star) 44%, var(--bg));
    box-shadow: inset 0 -3px 0 0 color-mix(in srgb, var(--star) 72%, transparent);
  }

  .cards .lead img {
    /* A picture fills the card's width and keeps its own height, whatever its
       shape. Capping the height is what put the blank bars down the sides of a
       tall strip: the box stayed as wide as the card, the picture inside it was
       narrower than that, and `contain` centred it with air either side. A
       vertical strip is meant to be read tall, so nothing here shortens it. */
    display: block;
    width: 100%;
    height: auto;
    object-fit: contain;
    margin-inline: auto;
  }

  /* A post with several pictures shows one at a time with clickers and pips over
     it — the same picture area a single-picture card has, so the list keeps its
     rhythm instead of one comic becoming a tower. */
  .cards .lead .panel {
    display: block;
    /* The width is written per page so every picture in one card shares a zoom;
       the height follows the picture, so a tall page is not squeezed into a
       window and left with air either side. */
    width: 100%;
    height: auto;
    object-fit: contain;
    margin-inline: auto;
  }

  /* The pager is over the card's words, not over its picture: the comic is the
     thing being read, so nothing is drawn on top of it. */
  .cards .pips {
    position: absolute;
    bottom: calc(11px * var(--row-scale, 1));
    left: 0;
    right: 0;
    z-index: 2;
    display: flex;
    justify-content: center;
    gap: 5px;
    pointer-events: none;
  }

  .cards .pip {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--edge);
  }

  .cards .pip.on {
    background: var(--accent);
  }

  /* The clickers are invisible: the outer fifth of the card flips, and a click
     in the middle is the card's own click, which opens the post. */
  .cards .row {
    touch-action: pan-y;
  }

  .cards .edge {
    position: absolute;
    top: 0;
    bottom: 0;
    z-index: 3;
    /* How much of the card turns the page; the middle opens the post. */
    width: calc(var(--flip-edge, 10) * 1%);
    cursor: pointer;
  }

  .cards .edge.back {
    left: 0;
  }

  .cards .edge.on {
    right: 0;
  }

  /* The star and read toggles sit in the right fifth, so they stay clickable
     above the flip zone. */
  .cards .acts {
    z-index: 4;
  }

  @media (pointer: coarse) {
    .cards .pip {
      width: 7px;
      height: 7px;
    }
  }


  .cards .body {
    /* Compact: the picture is the reason to look at a card, so the words under
       it take as little of the card as they can and still be read. */
    gap: calc(4px * var(--row-scale, 1));
    /* The right padding is the toggles' corner: they sit in the body's last
       line, and a byline that ran under them would be text behind a button. */
    padding: calc(8px * var(--row-scale, 1)) calc(84px * var(--row-scale, 1))
      calc(8px * var(--row-scale, 1)) calc(10px * var(--row-scale, 1));
  }

  /* The card's headline is the reason to stop scrolling, so it is bigger than a
     row's and allowed a third line; the row's two-line clamp at 13.5px was sized
     for a 48px picture beside it, not for a comic page above it. */
  .cards .title {
    font-size: calc(15px * var(--row-scale, 1));
    line-height: 1.24;
    -webkit-line-clamp: 3;
    line-clamp: 3;
  }

  /* Four lines of the post under the headline: the part of the article a card is
     for. The row's two-line clamp stays as it is — that shape has one line of
     room and a picture eating a third of the width. */
  .cards .preview {
    font-size: calc(12.5px * var(--row-scale, 1));
    line-height: 1.38;
    -webkit-line-clamp: 3;
    line-clamp: 3;
  }

  .cards .byline {
    margin-top: calc(2px * var(--row-scale, 1));
    font-size: calc(11.5px * var(--row-scale, 1));
  }

  /* The author, beside the feed rather than instead of it. The feed keeps a cap
     and the author takes what is left and shrinks, so the time cannot be pushed
     out of a narrow card by two long names. */
  .cards .feed-name {
    max-width: 45%;
  }

  .cards .author-name {
    flex: 0 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--text-dim);
  }

  /* Grid keeps the tile's picture whole. A square tile is the one view where
     the picture *is* the item (a comic page, a photograph) and two toggles in
     its corner cover the part the eye goes to first — so they sit under the
     words instead: the tile becomes picture, text, then its two actions, and
     nothing is drawn over the image at all. */
  .grid .row {
    flex-direction: column;
  }

  .grid .acts {
    position: static;
    order: 2;
    width: 100%;
    justify-content: flex-end;
    gap: 6px;
    padding: 0 8px 7px;
    border-radius: 0;
    background: none;
  }

  .grid .act {
    width: 26px;
    height: 26px;
    opacity: 0.7;
  }

  .grid .act svg {
    width: 16px;
    height: 16px;
  }

  .grid .row:hover .act,
  .grid .act.on,
  .grid .act:focus-visible {
    opacity: 1;
  }

  /* A thumb is not a pointer: the two actions under a tile grow to something a
     finger can land on without eating the tile's text. */
  @media (pointer: coarse) {
    .grid .act {
      width: 34px;
      height: 34px;
    }

    .grid .act svg {
      width: 18px;
      height: 18px;
    }
  }

  /* A card's picture is the post — a page of comics, a photograph — and the
     two toggles sat on top of it, covering the corner of exactly the thing the
     card exists to show. They belong in the card's own text: bottom right of
     the body, where the byline is, at a size that is a target rather than a
     hairline. The body reserves the room so no line of text runs under them. */
  .cards .acts {
    position: absolute;
    top: auto;
    bottom: calc(8px * var(--row-scale, 1));
    right: calc(12px * var(--row-scale, 1));
    flex-direction: row;
    align-items: center;
    gap: calc(8px * var(--row-scale, 1));
    padding: 0;
    background: none;
  }

  .cards .act {
    width: calc(30px * var(--row-scale, 1));
    height: calc(30px * var(--row-scale, 1));
    border-radius: 6px;
    opacity: 0.7;
  }

  .cards .act svg {
    width: calc(18px * var(--row-scale, 1));
    height: calc(18px * var(--row-scale, 1));
  }

  .cards .row:hover .act,
  .cards .act.on,
  .cards .act:focus-visible {
    opacity: 1;
  }

  /* The rule above is more specific than the coarse-pointer block further up,
     so cards would otherwise shrink a thumb target back to 26px. */
  @media (pointer: coarse) {
    .cards .act {
      width: 38px;
      height: 38px;
    }

    .cards .act svg {
      width: 20px;
      height: 20px;
    }

    .cards .body {
      padding-right: calc(108px * var(--row-scale, 1));
    }
  }

  /*
   * The list row's two toggles, side by side rather than stacked, with air
   * between them and a margin of their own from the pane's edge.
   *
   * Declared with the extra `.items` class so it outranks every column rule
   * above it, whatever order the rest of the sheet ends up in: star and read
   * are two targets on one line, and a stacked pair is one thumb-width of dead
   * space in a view whose whole point is fitting lines.
   */
  .items.compact .acts {
    flex-direction: row;
    align-items: center;
    gap: 8px;
    padding: 2px 28px 2px 0;
  }

  /* ---------------------------------------------------------------- grid --
     Tiles, side by side: as many as the column's width allows. */
  .grid {
    display: grid;
    /* `auto` is the grid's own judgement — as many 132px tiles as fit — and it is
       what the container falls back to when no count is set. A fixed count comes
       in as `--grid-template` from the bar. */
    grid-template-columns: var(--grid-template, repeat(auto-fill, minmax(132px, 1fr)));
    /* Tracks take the tile's real height. Without this the track was sized while
       the picture was still a shrinkable flex child, so it settled on the height
       of the text alone — a 200px picture inside a 47px tile, clipped by the
       row's `overflow: hidden`. The pictures looked like slivers and the tiles
       like strips, which is what "the grid is broken" meant. */
    grid-auto-rows: max-content;
    gap: 8px;
    align-content: start;
    padding: 8px 8px 32px;
  }

  /* A fixed count means the tile is a square: "four per row" should read as four
     big squares, not four tall cards with a strip of headline. */
  .grid.square .lead {
    aspect-ratio: 1;
    max-height: none;
  }

  .grid .row {
    border: 1px solid var(--border-soft);
    border-radius: 8px;
    overflow: hidden;
    background: var(--surface);
    transition: border-color 0.12s ease;
  }

  .grid .row:hover {
    border-color: color-mix(in srgb, var(--accent) 45%, var(--border-soft));
  }

  .grid .row.selected {
    border-color: var(--accent);
  }

  .grid .item {
    flex-direction: column;
    gap: 0;
    padding: 0;
  }

  .grid .lead {
    /* Same shrink as the cards: the tile's picture is the part that gets
       squeezed to make the tile fit, so it was a 36px sliver. */
    flex: none;
    display: block;
    width: 100%;
    aspect-ratio: 4 / 3;
    max-height: calc(120px * var(--thumb-scale, 1));
    overflow: hidden;
    background: var(--hover);
  }

  .grid .body {
    padding: 7px 8px 9px;
  }

  .grid .title {
    font-size: calc(11.5px * var(--row-scale, 1));
    -webkit-line-clamp: 3;
    line-clamp: 3;
  }

  .grid .byline {
    font-size: calc(10px * var(--row-scale, 1));
  }

  .grid .feed-name {
    max-width: 100%;
  }

  /* A tile with no picture would be half empty: it says what it is instead. */
  .grid .row:not(.stacked) .body {
    padding-top: 12px;
  }

  .grid .more {
    grid-column: 1 / -1;
  }

  .empty {
    padding: 24px 16px;
    font-size: 13px;
    color: var(--muted);
  }

  /* The one press out of an empty unread list: a link, not a button, because it
     changes what this column shows rather than doing something. */
  .empty .inline {
    padding: 0;
    border: 0;
    background: none;
    color: var(--accent);
    font: inherit;
    text-decoration: underline;
    text-underline-offset: 2px;
    cursor: pointer;
  }

  .more {
    display: block;
    margin: 16px auto;
    padding: 7px 14px;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: var(--surface);
    color: var(--text);
    font: inherit;
    font-size: 12px;
    cursor: pointer;
  }

  .more:disabled {
    opacity: 0.6;
    cursor: default;
  }
  /* A list this narrow has no room for a picture beside the words: at 210px the
     64px stamp plus the two action buttons left the title at zero width, so a
     row was a picture and two icons with nothing to read. The words come first,
     and the stamp is the thing that goes — it is the only part of a row that is
     not the post. */
  @container (max-width: 260px) {
    .items:not(.compact):not(.cards):not(.grid) .thumb {
      display: none;
    }

    /* The two buttons keep their 34px boxes — a thumb needs them — and give up
       only the air around them, which was 34px of a 209px row. */
    .items:not(.compact):not(.cards):not(.grid) .acts {
      gap: 2px;
      padding: 0 4px 0 2px;
    }
  }

</style>
