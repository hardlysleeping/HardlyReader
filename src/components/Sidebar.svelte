<script lang="ts">
  import ArticleList from "./ArticleList.svelte";
  import BuzzList from "./BuzzList.svelte";
  import SidebarBand from "./SidebarBand.svelte";
  import ThemeToggle from "./ThemeToggle.svelte";
  import { READING_LIST, STATE_STARRED, type Subscription } from "../api/freshrss";
  import {
    LongPressTracker,
    anchorForRect,
    armsLongPress,
    isMenuKey,
    realTimers,
  } from "../lib/contextmenu";
  import { parseFeedUrls } from "../lib/add-feeds";
  import { DEMO } from "../lib/demo";
  import { exportFeedsOpml, importFeedsFile } from "../lib/feeds-io";
  import {
    DEFAULT_ICON_PROVIDER,
    feedIcon,
    feedIconImage,
    feedHue,
    markFeedIconBroken,
    type FeedIcon,
    type FeedIconFailures,
    type FeedIconProvider,
  } from "../lib/feedicon";
  import { pullDown } from "../lib/pull";
  import { createFeedDrag, LIST_CATEGORIES } from "../lib/feed-drag";
  import { reading } from "../state/reading.svelte";
  import { reader, type CategoryGroup, type ReaderState } from "../state/reader.svelte";
  import { groupSources, isSourceStream, sourceStreamId, type SourceGroup } from "../lib/sources";
  import AccountBand from "./AccountBand.svelte";
  import { MARKER_PATH, pinWords } from "../lib/theme";
  import { statusFacts } from "../lib/band";
  import { groupHits, searchFeeds, type HitGroup, type PostHit } from "../lib/search";
  import { authorPanel, peoplePanel, toggleSearch } from "../lib/people";
  import { search } from "../state/search.svelte";
  import { people } from "../state/people.svelte";
  import { theme } from "../state/theme.svelte";
  import { chrome } from "../state/chrome.svelte";
  import { buzz } from "../state/buzz.svelte";
  import { videos } from "../state/videos.svelte";
  import { features } from "../state/features.svelte";
  import { icons } from "../state/icons.svelte";
  import Glyph from "./Glyph.svelte";
  import { topics } from "../state/topics.svelte";
  import { tick } from "svelte";
  import { layout } from "../state/layout.svelte";
  import { mobileNav, slidesInPortrait } from "../state/mobile-nav.svelte";

  const words = pinWords();

  /**
   * The strip at the foot of the sidebar: the hidden count, the ENFORCED badge
   * and the pinned count, in the band's own three-state rule.
   *
   * A lock empties the hidden half — the count and the badge both — so the only
   * number left on screen is the one that says what to show, not what is hidden.
   */
  const strip = $derived(
    statusFacts({
      locked: reader.hiddenLocked,
      available: reader.hiddenAvailable,
      authority: reader.hiddenAuthority,
      hiddenCount: reader.hiddenCount,
      enforced: reader.hiddenEnforced,
      pinnedCount: reader.pinnedCount,
    }),
  );

  /** Whether the counts strip is on screen — it pays the home indicator when it is. */
  const statusShown = $derived(
    !reader.hiddenLocked &&
      ((strip.hiddenCount !== null && strip.hiddenCount > 0) || strip.pinnedCount > 0),
  );

  /** Something typed: the sidebar shows results instead of the tree. */
  const searching = $derived(search.query.trim() !== "");

  /**
   * A phone held upright, where the bottom of the pane is compressed.
   *
   * A feed list is imported and exported a handful of times in a year, and the
   * footer these two buttons sit in is the last strip above the home indicator —
   * every pixel of it comes straight out of the tree. So upright on a phone the
   * footer keeps the one control that is used (`+ Add feed`) and the two file
   * actions move into `Settings → Feeds`, which the phone header's `•••` opens.
   * Sideways, and on every other device, nothing moves: a landscape phone has
   * the height for the full block and a desktop has always had it, file-name
   * line included. */
  const compressedFooter = $derived(layout.device === "phone" && layout.upright);

  /**
   * A phone's sidebar, which carries one row fewer than a window's.
   *
   * The `Indent` row — the label, its number and the slider under them — used to
   * sit under this band on a window and in `Settings → Feeds` on a phone. It is
   * the sheet's row on every device now: one home for a look-setting, and no
   * strip that could be folded away with no way back. The `IndentControl` is the
   * same slider and the same reader write it always was.
   */
  const phoneSidebar = $derived(layout.device === "phone");

  /**
   * The field itself.
   *
   * Held so clearing can be a write to the input and not only to the state
   * behind it: a search input keeps its own value, and an empty query behind a
   * box still showing text reads as a field that will not clear.
   */
  let findBox = $state<HTMLInputElement | null>(null);

  /**
   * Matches, best first. Names always; post text only when the toggle is on and
   * the text has been extracted, which is why the index is passed as null
   * otherwise rather than being searched and found empty.
   */
  const groups = $derived(
    reader.categories.map((category) => ({
      id: category.id,
      label: category.label,
      feeds: category.feeds,
    })),
  );

  const hits = $derived(
    searchFeeds(search.query, groups, search.deep ? search.index : null),
  );

  /** Every visible feed under the site it comes from, most feeds first. */
  const sources = $derived(
    groupSources(
      reader.categories.flatMap((category) => category.feeds),
      (feed) => reader.countFor(feed.id),
    ),
  );

  /** Whether the Source section is unfolded, and which sources show their feeds. */
  let sourcesOpen = $state(false);
  let expandedSources = $state<Record<string, boolean>>({});
  let lastSourceTap = { key: "", at: 0 };

  /** The three optional rows: drawn only when switched on and paid for. */
  const buzzEnabled = $derived(features.shown("buzz", reader.paid));
  const sourceEnabled = $derived(features.shown("source", reader.paid));
  const videosEnabled = $derived(features.shown("videos", reader.paid));

  /** The same hits under the categories they live in. */
  const hitGroups = $derived(groupHits(search.query, hits, groups));

  /**
   * What the field is searching right now.
   *
   * The toggle is always in the field — a control that appears only on some
   * servers makes the same field a different width per account, and a mode with
   * no way to see it is a mode nobody finds. Availability decides what the
   * toggle searches, never whether it is there: names where the server can look
   * them up, the account's own authors where it cannot.
   */
  const mode = $derived(people.modeFor(reader.session));

  /** The second search itself, which is also what the field promises while off. */
  const second = $derived(people.secondFor(reader.session));

  /**
   * What the list says while people mode is on.
   *
   * The toggle is exclusive, so this is the whole of the list in that mode: the
   * feed and category rows are not drawn beside it, and there is nothing to
   * fall back to when the answer is empty or broken — which is why "broke" and
   * "nothing matched" are two different answers here rather than one line.
   */
  const panel = $derived(
    peoplePanel({
      query: search.query,
      settled: people.settled(search.query),
      count: people.results.length,
      note: people.note,
    }),
  );

  /**
   * People rows, with the feed each one already is when it is subscribed.
   *
   * The lookup answers with a name and whether it is subscribed, never with a
   * stream id — so the feed to open is found in the sidebar by that name. A
   * subscribed name with no feed behind it is drawn as a plain statement rather
   * than a button that would do nothing.
   */
  const peopleRows = $derived(
    people.results.map((person) => {
      const name = person.name.toLocaleLowerCase();
      return {
        name: person.name,
        added: person.added,
        feed: reader.subscriptions.find((feed) => feed.title.toLocaleLowerCase() === name) ?? null,
      };
    }),
  );

  /**
   * The author index, kept in step with the posts the app already holds.
   *
   * Nothing here asks for anything: the index is rebuilt when the held post
   * list changes — a page of older posts, or another stream — and left alone
   * while only the field changes, so typing costs a scan of a list already in
   * memory. Built even while the toggle is off, because the mode has to be able
   * to answer on the first keystroke after it is turned on.
   */
  $effect(() => {
    people.indexAuthors(reader.items);
  });

  // Icons are a drawing, not a fetch: the choices live on this device (and in
  // the account's copy), and the guesses are a pure function of the label, so
  // one guarded read at mount is the whole of the loading.
  $effect(() => {
    icons.load();
  });

  /** The author rows what is typed narrows the index to. */
  const authorRows = $derived(people.authorMatches(search.query));

  /**
   * What author mode says: what to type, then the truth about the answer. There
   * is no waiting state — the index is in memory, so the answer is the same
   * frame as the keystroke.
   */
  const authorView = $derived(authorPanel(search.query, authorRows.length));

  /**
   * Typing drives the lookup, once the field has rested. The store abandons the
   * request before the last keystroke, so a slow answer to "ant" cannot arrive
   * under "antonio".
   */
  $effect(() => {
    people.watch(search.query, reader.session, mode);
  });

  /**
   * The author filter only exists while its mode does. Availability can change
   * under a session (a fresh `/state` answer), and a narrow list with no row on
   * screen to widen it again would be a filter the user cannot see or lift.
   */
  $effect(() => {
    if (mode !== "author" && reader.authorFilter !== null) reader.setAuthorFilter(null);
  });

  function togglePeople() {
    // One turn decides the mode, the text and the filter together, so the three
    // cannot disagree about what a press meant.
    const turn = toggleSearch({ enabled: people.enabled, query: search.query, author: reader.authorFilter });
    people.setEnabled(turn.enabled);
    // Off is the whole feed list: the author the posts were narrowed to is let
    // go with the mode, so nothing stays filtered behind an off toggle.
    reader.setAuthorFilter(turn.author);
    if (turn.query === search.query) return;
    // Off, and there was something in the field: the empty query is what brings
    // the whole feed list back, and it is written to the input as well as to the
    // state — a search input keeps its own value, and an empty query behind a
    // box that still shows text reads as a field that will not clear.
    search.clear();
    if (findBox !== null) findBox.value = "";
  }

  /**
   * A picked author narrows the posts and nothing else: the mode stays on and
   * the field keeps what is typed, so the rows under it still answer the same
   * name and the way back is in sight rather than a blank box.
   */
  function chooseAuthor(name: string) {
    reader.setAuthorFilter(reader.authorFilter === name ? null : name);
  }

  /**
   * The field's own ×: both kinds of search end with it, so it clears the query
   * and the author filter together — otherwise the posts would stay narrowed by
   * a name the field no longer shows.
   */
  function clearFind() {
    search.clear();
    reader.setAuthorFilter(null);
    if (findBox !== null) findBox.value = "";
    // A feed opened from the results was opened under a row that is about to be
    // replaced by the tree; leaving it unfolded would show a feed the reader
    // never chose in a list they did not ask for.
    if (expandedFeed !== null) reader.setExpandedFeed(null);
    treeBeforeUnfold = null;
  }

  /**
   * A search result is a result, not a decision to stop searching.
   *
   * The old press threw the query away and then hunted the tree for the feed's
   * row to scroll to it — on a library with hundreds of categories that hunt is
   * where a tap could land you at the top of a long list with nothing opened.
   * Now the results stay exactly where they are and the feed opens under the row
   * that matched: the same nested list a feed row unfolds in one panel, so the
   * posts, their views and their scroll are the ones the reader already knows.
   */
  async function openHitFeed(feed: Subscription): Promise<void> {
    if (swallowClick) {
      swallowClick = false;
      return;
    }
    if (buzz.active) buzz.close();
    if (videos.active) videos.close();
    if (!inlinePosts) {
      // Panes two and three have a posts column; it is where the feed belongs.
      await focused.openStream(feed.id, feed.title);
      return;
    }
    if (expandedFeed === feed.id) {
      await collapseInline();
      return;
    }
    rememberTreePlace();
    reader.setExpandedFeed(feed.id);
    await reader.openStream(feed.id, feed.title);
    await tick();
    pinFeed(feed.id);
  }

  /**
   * A category heading in the results, which used to be a `<div>` — a heading
   * you could not press, next to rows you could. It opens that category's stream
   * the same way the heading in the tree does: unfolded under itself in one
   * panel, and in the posts column everywhere else.
   */
  async function openHitCategory(group: HitGroup<Subscription>): Promise<void> {
    const category = reader.categories.find((entry) => entry.id === group.id);
    if (category === undefined) return;
    if (!inlinePosts) {
      openCategory(category);
      return;
    }
    await anchorCategory(category);
  }

  /**
   * One matched post: the feed's stream, that post selected.
   *
   * A text hit is a post, so pressing it opens the post rather than the feed it
   * happens to live in. The index is built from the feed's own first page, so
   * the item is normally in hand; when it is not (the feed moved on since the
   * index was written) the reader still lands on the feed with its posts up,
   * which is the closest true thing to offer.
   */
  async function openHitPost(feed: Subscription, post: PostHit): Promise<void> {
    if (buzz.active) buzz.close();
    if (videos.active) videos.close();
    if (inlinePosts) {
      if (expandedFeed !== feed.id) rememberTreePlace();
      reader.setExpandedFeed(feed.id);
    }
    await focused.openStream(feed.id, feed.title);
    await tick();
    const item = focused.items.find((entry) => entry.id === post.id);
    if (item !== undefined) focused.select(item);
    if (inlinePosts) pinFeed(feed.id);
  }

  /**
   * A person row is one of two things: a subscription to add, or a feed to open.
   */
  async function choosePerson(name: string, added: boolean, feed: Subscription | null) {
    if (!added) {
      if (await people.add(reader.session, name)) await reader.loadSidebar();
      return;
    }
    if (feed === null) return;
    void openHitFeed(feed);
  }

  function submitSearch(event: KeyboardEvent) {
    if (event.key === "Escape") clearFind();
  }

  function toggleDeep() {
    void search.setDeep(!search.deep, reader.subscriptions, reader.session);
  }

  /**
   * `inlinePosts` is the one-panel layout: there is no posts column to step
   * into, so a feed opens under itself and the reader is the only thing that
   * replaces the sidebar.
   *
   * `iconProvider` is where a feed's mark comes from. The default is the
   * feed's own icon, served by the server this client is signed in to; a
   * build for local feeds with no FreshRSS behind them can pass `third-party`
   * instead. Until it does, nothing is ever requested from a third party.
   */
  let {
    inlinePosts = false,
    iconProvider = DEFAULT_ICON_PROVIDER,
    onconnect,
    focused = reader,
  }: {
    inlinePosts?: boolean;
    iconProvider?: FeedIconProvider;
    /**
     * The reader this sidebar is navigating.
     *
     * The account's own by default, which is every caller today. A split hands
     * in the pane that holds the focus: a feed press opens *there*, and the row
     * that reads as open is that pane's stream rather than whichever pane came
     * first. Everything else — the feeds, the counts, hidden, the pins — stays
     * the account's, because it is.
     */
    focused?: ReaderState;
    /**
     * Opens the connect-a-service screen. It is the same one the account panel
     * presses, handed down rather than rebuilt here: syncing is an offer the
     * empty library makes, not a second way into it.
     */
    onconnect?: () => void;
  } = $props();

  /**
   * The feed whose posts are showing underneath it. One at a time, and kept in
   * the store: the sidebar is a list where you look at one feed's posts, not a
   * tree of every post you have ever had open, and the reader takes this panel
   * away entirely while an article is open.
   */
  const expandedFeed = $derived(reader.expandedFeedId);

  /**
   * The stream that reads as open in the list.
   *
   * The pane in hand's, which is the account reader's unless a split is drawing
   * more than one of them. One derivation rather than six comparisons, so the
   * highlight cannot follow one reader while the press follows another.
   */
  const openStreamId = $derived(focused.activeStream);

  /**
   * Whose library the feeds about to be added will land in.
   *
   * A feed has exactly one owner, and it is the account on screen — another
   * account's band is read-only, so nothing is ever added to two libraries at
   * once. With one account there is nothing to say; with two filed, or with a
   * library on this device, the form says it before the press rather than
   * leaving the reader to find out afterwards (owner, 2026-11-05: *"when adding
   * feeds do we pick the account they goto like local or sync"*).
   */
  const addOwner = $derived.by(() => {
    const profile = reader.profile;
    if (profile === null) return null;
    if (profile.kind === "local") {
      return "These feeds stay on this device — they are never sent to a server.";
    }
    if (!reader.hasAccountGroups) return null;
    return `These feeds are added to ${profile.label}.`;
  });


  /** The add-feed form: closed until asked for, so the sidebar stays a list. */
  let adding = $state(false);
  let feedUrl = $state("");

  /**
   * A library with nothing in it yet.
   *
   * The one moment the panel has to say what it is for. It is the same three
   * answers the old one-line notice used — the feeds mode, no subscriptions and
   * no load in flight — so nothing is re-decided here; the block that draws on
   * it only says more. It goes the moment a feed arrives, because a list with
   * one feed in it needs no introduction.
   */
  const emptyLibrary = $derived(
    mode === "feeds" && reader.subscriptions.length === 0 && !reader.loadingList,
  );

  /**
   * Whether the invitation is still on screen.
   *
   * The add form lives in the footer, so pressing `+ Add feed` in the block has
   * to give way to it: the invitation stands aside while the form is open
   * rather than offering the same control twice, and it never comes back once a
   * feed exists.
   */
  const startsHere = $derived(emptyLibrary && !adding);

  /**
   * Image URLs that failed to load. A dead icon falls back to the letter tile
   * instead of leaving a broken-image gap in the list, and the failure is
   * remembered against the URL, so a feed whose icon changes is tried again.
   */
  let brokenIcons = $state<FeedIconFailures>({});

  /**
   * The mark for a feed: its icon through the chosen provider, or its initial.
   * Resolved once per feed shape and remembered, so a re-render is a lookup
   * and never another request for an icon already on screen.
   */
  function iconFor(feed: Subscription): FeedIcon {
    return feedIcon(feed, { serverUrl: reader.session?.serverUrl ?? "", provider: iconProvider });
  }

  /**
   * Set when a long press has opened the menu, so the click that the browser
   * still sends on lift does not also open the category stream.
   */
  let swallowClick = false;
  let press: LongPressTracker | null = null;

  /**
   * The category the last tap in one panel selected.
   *
   * One panel has no separate posts column, so a tap on a category cannot mean
   * "open" and "fold" at once without one of them happening by accident: the
   * first tap picks the category, the next one on the same category opens it.
   */
  let pickedCategory = $state<string | null>(null);

  /**
   * The last tap on a category's name, so a double tap can mean one thing.
   *
   * Tapping the name is two operations stacked on one row — it folds, and it
   * opens — so a fast second tap used to undo the first: on a window the pair
   * toggled twice and landed back where it started, and in one panel the posts
   * were fetched behind a sidebar that never moved. A double tap now means the
   * one thing a reader does it for: open this category's posts, folded open and
   * in front of them.
   */
  let lastCategoryTap = { id: "", at: 0 };

  /** How long two taps count as one gesture; iOS's own double tap is ~300ms. */
  const DOUBLE_TAP_MS = 320;

  /**
   * The category tile whose card is open in grid mode. Local and transient:
   * never persisted, and never the same thing as a row's fold, so switching
   * back to rows restores every fold untouched. One card at a time.
   */
  let gridOpenCategoryId = $state<string | null>(null);

  /** Whether an expanded inline stream belongs to this category's card. */
  function gridCategoryOwnsFeed(category: CategoryGroup, streamId: string): boolean {
    return streamId === category.id || category.feeds.some((feed) => feed.id === streamId);
  }

  /** A DOM-safe id for a category's card body, usable in aria-controls. */
  function gridCardId(category: CategoryGroup): string {
    return `cat-card-${encodeURIComponent(category.id)}`;
  }

  /**
   * Opening a card in one pane folds any unrelated inline stream first, so two
   * large unfolded lists never stack. A stream owned by this category stays.
   */
  function clearGridUnrelatedStream(category: CategoryGroup): void {
    const stream = reader.expandedFeedId;
    if (stream === null) return;
    if (!gridCategoryOwnsFeed(category, stream)) {
      reader.setExpandedFeed(null);
      treeBeforeUnfold = null;
      pinnedAt = 0;
    }
  }

  function openGridCard(category: CategoryGroup): void {
    gridOpenCategoryId = category.id;
    if (inlinePosts) clearGridUnrelatedStream(category);
  }

  /** Closing a card clears an inline stream only when that card owns it. */
  function closeGridCard(category: CategoryGroup): void {
    gridOpenCategoryId = null;
    const stream = reader.expandedFeedId;
    if (stream !== null && gridCategoryOwnsFeed(category, stream)) {
      reader.setExpandedFeed(null);
      treeBeforeUnfold = null;
      pinnedAt = 0;
    }
  }

  /** A tile heading: one press expands its card, pressing the open one closes it. */
  function toggleGridCard(category: CategoryGroup): void {
    if (categoryDrag.justDropped()) return;
    if (swallowClick) {
      swallowClick = false;
      return;
    }
    if (gridOpenCategoryId === category.id) {
      closeGridCard(category);
      return;
    }
    openGridCard(category);
  }

  /**
   * The count beside a tile opens all the category's posts: in one pane the
   * card opens first so the nested list has a home; in the stack it is the
   * ordinary category stream.
   */
  function openGridCategoryPosts(category: CategoryGroup): void {
    if (swallowClick) {
      swallowClick = false;
      return;
    }
    if (!inlinePosts) {
      openCategory(category);
      return;
    }
    if (gridOpenCategoryId !== category.id) openGridCard(category);
    void anchorCategory(category);
  }

  /** Leaving grid closes its transient card and clears only streams it owns. */
  $effect(() => {
    if (reading.categoryView !== "grid" && gridOpenCategoryId !== null) {
      const openCategory = reader.categories.find((category) => category.id === gridOpenCategoryId);
      if (openCategory) closeGridCard(openCategory);
      else gridOpenCategoryId = null;
    }
  });

  function toggle(id: string) {
    reader.toggleCategory(id);
  }

  async function open(streamId: string, title: string) {
    // Picking a feed is a request to see that feed. Buzz is a sibling mode that
    // owns pane 2 while it is open, so leaving it open is what kept the stories
    // on screen after a tap — on a phone, 2-pane mode sat on Buzz while the feed
    // the reader had just chosen was nowhere. Leaving Buzz is one boolean.
    if (buzz.active) buzz.close();
    expandedBuzzTopic = null;
    if (videos.active) videos.close();
    await focused.openStream(streamId, title);
  }

  /**
   * A feed picked from inside a Buzz topic.
   *
   * The same act as a feed row, with one difference the owner asked for: the
   * section stays open. Pressing a feed is how you leave the stories for that
   * feed; it is not a request to shut the list you were reading the topics in.
   * One boolean used to do both jobs, so the only feed tap inside Buzz collapsed
   * the thing it was navigating from. In one panel the feed unfolds where the
   * row sits, exactly as its own row would; everywhere else it opens in the
   * posts pane.
   */
  async function openBuzzFeed(feed: { id: string; title: string }): Promise<void> {
    buzz.leaveStories();
    expandedBuzzTopic = null;
    if (!inlinePosts) {
      await focused.openStream(feed.id, feed.title);
      return;
    }
    if (expandedFeed === feed.id) {
      await collapseInline();
      return;
    }
    rememberTreePlace();
    reader.setExpandedFeed(feed.id);
    await reader.openStream(feed.id, feed.title);
    await tick();
    pinFeed(feed.id);
  }

  /**
   * One panel, one Buzz topic: its stories drawn under the row like a feed's
   * posts, with coverage nested under the story that is open. Double-tapping a
   * topic only means "show me these" where there is no pane 2 to put them in.
   */
  let expandedBuzzTopic = $state<string | null>(null);

  async function anchorBuzzTopic(topicId: string): Promise<void> {
    if (swallowClick) {
      swallowClick = false;
      return;
    }
    if (expandedBuzzTopic === topicId) {
      expandedBuzzTopic = null;
      return;
    }
    expandedBuzzTopic = topicId;
    if (!buzz.expanded.has(topicId)) buzz.toggleFeeds(topicId);
    await buzz.selectTopic(topicId);
  }

  function onBuzzFeedContextMenu(event: MouseEvent, feed: { id: string; title: string }) {
    event.preventDefault();
    reader.openFeedMenu({ id: feed.id, title: feed.title }, { x: event.clientX, y: event.clientY });
  }

  function onBuzzFeedKeydown(event: KeyboardEvent, feed: { id: string; title: string }) {
    if (!isMenuKey(event)) return;
    event.preventDefault();
    const anchor = anchorForRect((event.currentTarget as HTMLElement).getBoundingClientRect());
    reader.openFeedMenu({ id: feed.id, title: feed.title }, anchor);
  }

  function onBuzzFeedPointerDown(event: PointerEvent, feed: { id: string; title: string }) {
    armPress(event, (point) => reader.openFeedMenu({ id: feed.id, title: feed.title }, point));
  }

  /**
   * The ⚡: open the section, or shut it.
   *
   * It does not change the stream underneath, so on a phone it also has to put
   * the stories in front of you — pressing a row that changes nothing on screen
   * is a press that did nothing.
   */
  function toggleBuzz(): void {
    if (buzz.sectionOpen) {
      buzz.close();
      return;
    }
    if (videos.active) videos.close();
    expandedBuzzTopic = null;
    void buzz.open();
    if (layout.device === "phone" && inlinePosts) mobileNav.show(2);
  }

  /**
   * The Videos row: open the all-feeds list of video posts, or shut it.
   *
   * Videos and Buzz both own pane 2, so opening one closes the other; on a
   * phone it also puts the list in front of the reader.
   */
  function toggleVideos(): void {
    if (videos.active) {
      videos.close();
      return;
    }
    if (buzz.active || buzz.sectionOpen) {
      buzz.close();
      expandedBuzzTopic = null;
    }
    void videos.open();
    if (layout.device === "phone") mobileNav.show(2);
  }

  /** A topic row: narrow Pane 2 to it, or back to everything. */
  let lastBuzzTap = { id: "", at: 0 };

  function pickTopic(topicId: string): void {
    // In the one-pane walk there is no pane 2 to narrow. A topic behaves like a
    // category: one tap folds its feeds open, a double tap anchors its stories
    // under the row, the same way a category anchors its posts.
    if (inlinePosts) {
      const now = Date.now();
      const doubled = lastBuzzTap.id === topicId && now - lastBuzzTap.at < DOUBLE_TAP_MS;
      lastBuzzTap = doubled ? { id: "", at: 0 } : { id: topicId, at: now };
      if (!doubled) {
        buzz.toggleFeeds(topicId);
        return;
      }
      void anchorBuzzTopic(topicId);
      return;
    }
    void buzz.selectTopic(buzz.topicId === topicId ? null : topicId);
    // On a phone the narrowed list is pane 2, so the row has to put you in
    // front of it: unlike a feed tap — which at least changes the posts under
    // the sidebar — a topic that only moved an outline would look like nothing
    // happened. Not conditioned on `inlinePosts`: that flag is the one-pane
    // walk's, and the stack hands the sidebar `false` while still being a phone.
    if (layout.device === "phone") mobileNav.show(2);
  }

  // A topic is the reader's, so the section has to be able to make and unmake
  // one. Both live behind a press of their own: adding opens a form, removing
  // asks twice, and neither happens while reaching for a row.
  let newTopic = $state(false);
  let topicName = $state("");
  let topicWords = $state("");
  let removeAsked = $state<string | null>(null);

  function addTopic(): void {
    const made = topics.add(topicName, topicWords);
    if (made === null) return;
    topicName = "";
    topicWords = "";
    newTopic = false;
    buzz.invalidate();
  }

  function askRemove(topicId: string): void {
    removeAsked = removeAsked === topicId ? null : topicId;
  }

  /** Two presses, or a press somewhere else: a topic is not lost to a graze. */
  function reallyRemove(topicId: string): void {
    topics.remove(topicId);
    removeAsked = null;
    if (buzz.topicId === topicId) void buzz.selectTopic(null);
    buzz.invalidate();
  }

  /** A feed's picture has no alt of its own; its title does the work. */
  function initials(title: string): string {
    const words = title.replace(/[^\p{L}\p{N} ]+/gu, " ").trim().split(/\s+/);
    const first = words[0]?.[0] ?? "?";
    const second = words.length > 1 ? (words[1][0] ?? "") : (words[0]?.[1] ?? "");
    return (first + second).toUpperCase();
  }

  function openCategory(category: CategoryGroup) {
    if (swallowClick) {
      swallowClick = false;
      return;
    }
    void open(category.id, category.label);
  }

  /**
   * A press on a category's row, in two halves.
   *
   * **The whole row folds.** One press anywhere on it — name, arrow, pin, the
   * category's picture — unfolds or folds the group, first time, in every
   * layout, with nothing selected first. That is the behaviour a reader's thumb
   * expects of a list they fold to make room.
   *
   * **The name also opens.** A category is a feed: FreshRSS labels are streams,
   * so a double tap on the name opens every post in every feed under it, while
   * the single tap still folds. The count beside the name opens it in one press
   * for anyone who would rather not double tap.
   *
   * **Left of the name, it only ever folds** — see `onFold` below, which also
   * keeps that area out of the double-tap window entirely.
   */
  function clickCategory(category: CategoryGroup, folded: boolean, event?: MouseEvent) {
    if (categoryDrag.justDropped()) return;
    // **The fold's own area only ever folds.** Everything left of the name — the
    // caret, the pin, the category's picture — is one target that toggles and
    // does nothing else, and it is not the first half of a double tap either:
    // otherwise a thumb working the arrow fast lands on the name's gesture and
    // the category's posts open unasked. The name keeps both, because a name is
    // what a reader aims at when they *do* mean "show me these".
    const onFold =
      event?.target instanceof Element && event.target.closest(".fold-hit") !== null;
    const now = Date.now();
    if (onFold) {
      lastCategoryTap = { id: "", at: 0 };
      pickedCategory = category.id;
      toggle(category.id);
      return;
    }
    const doubled = lastCategoryTap.id === category.id && now - lastCategoryTap.at < DOUBLE_TAP_MS;
    lastCategoryTap = doubled ? { id: "", at: 0 } : { id: category.id, at: now };
    // **A tap folds or unfolds, first time, on the whole row.** Nothing has to be
    // selected first: the ladder this replaces (select, then open, then fold)
    // meant a category could not be closed until it had been opened, which is the
    // wrong way round for a list you fold to make room — and it made the arrow a
    // thing you had to earn.
    if (!doubled) {
      pickedCategory = category.id;
      toggle(category.id);
      return;
    }
    // A double tap is the one gesture that means "show me its posts", and it is
    // the only way left to ask for them from the heading: the count beside the
    // name opens them in one press, which is the ordinary way.
    if (folded) toggle(category.id);
    if (inlinePosts) {
      void anchorCategory(category);
      return;
    }
    openCategory(category);
  }

  function openFeed(feed: Subscription) {
    if (swallowClick) {
      swallowClick = false;
      return;
    }
    void open(feed.id, feed.title);
  }

  /**
   * One panel: the feed unfolds where it sits. Opening its stream is what
   * fetches the posts — the same request the posts column would have made — but
   * the sidebar stays put, so nothing slides out from under the finger.
   */
  /**
   * A stream that is not a feed, unfolded in one panel.
   *
   * The Reading list and Favourites are streams the same way a feed is: on a
   * phone with one column there is no pane 2 to put them in, so pressing them
   * replaces the tree with their posts. A feed unfolds under its own row
   * instead, and the owner asked for the same thing here (2026-11-07): "both
   * uncollapse in 1 pane only view like how feeds do when clicked". Same
   * mechanism, one state: `expandedFeed` holds the stream's id and the nested
   * list is drawn under the row, so a press folds what it opened.
   */
  async function toggleInlineStream(streamId: string, title: string) {
    if (swallowClick) {
      swallowClick = false;
      return;
    }
    if (expandedFeed === streamId) {
      await collapseInline();
      return;
    }
    rememberTreePlace();
    reader.setExpandedFeed(streamId);
    await reader.openStream(streamId, title);
    await tick();
    pinFeed(streamId);
  }

  async function toggleFeed(feed: Subscription) {
    if (swallowClick) {
      swallowClick = false;
      return;
    }
    if (expandedFeed === feed.id) {
      await collapseInline();
      return;
    }
    // Same rule as `open`: a feed tap asks for that feed, so Buzz — which owns
    // the posts pane while it is open — gets out of the way first.
    if (buzz.active) buzz.close();
    expandedBuzzTopic = null;
    if (videos.active) videos.close();
    rememberTreePlace();
    reader.setExpandedFeed(feed.id);
    await reader.openStream(feed.id, feed.title);
    await tick();
    pinFeed(feed.id);
  }

  /**
   * Put the feed's own row at the top of the tree, and tell the stylesheet how
   * tall it is.
   *
   * Two things follow from this. A feed opens at its first post instead of
   * wherever the scroll happened to be — opening a second feed used to close the
   * first, which shrank the rows above it by the height of those posts and left
   * you at the *end* of the feed you had just asked for. And the row + the view
   * options under it are sticky against this number, so the title and the four
   * views stay put while the posts scroll beneath them.
   */
  /**
   * The row that carries a stream's unfold, whichever kind of stream it is: a
   * feed's posts sit under the feed's row, a category's under its heading, and
   * both are rows in the same tree.
   */
  function unfoldedRow(id: string): HTMLElement | null {
    if (feedTree === null) return null;
    return feedTree.querySelector<HTMLElement>(
      `[data-drop-feed="${id}"], [data-drop-cat-row="${id}"], [data-inline-row="${id}"]`,
    );
  }

  /**
   * One panel, a category: its whole stream drawn under the heading, the way a
   * feed's posts are drawn under the feed.
   *
   * The posts column does not exist here, so `openCategory` alone loads the
   * stream and paints it nowhere. This asks the same question the feed row asks
   * — which list is unfolded — and answers it with the category's id, so the
   * one nested `ArticleList` serves both kinds of row and the reader keeps the
   * same mark, the same views and the same scroll.
   */
  async function anchorCategory(category: CategoryGroup): Promise<void> {
    if (swallowClick) {
      swallowClick = false;
      return;
    }
    if (expandedFeed === category.id) {
      await collapseInline();
      return;
    }
    rememberTreePlace();
    reader.setExpandedFeed(category.id);
    await reader.openStream(category.id, category.label);
    await tick();
    pinFeed(category.id);
  }

  function toggleSource(key: string): void {
    expandedSources = { ...expandedSources, [key]: !expandedSources[key] };
  }

  function toggleSources(): void {
    if (sourcesOpen && isSourceStream(reader.expandedFeedId ?? "")) {
      reader.setExpandedFeed(null);
      treeBeforeUnfold = null;
    }
    sourcesOpen = !sourcesOpen;
  }

  /** A source's feeds as one stream: opened in the posts pane, or unfolded inline. */
  async function openSourceAll(source: SourceGroup): Promise<void> {
    if (buzz.active) buzz.close();
    if (videos.active) videos.close();
    const id = sourceStreamId(source);
    if (inlinePosts) {
      await anchorSource(source);
      return;
    }
    if (layout.device === "phone") mobileNav.show(2);
    await focused.openStream(id, source.label);
  }

  async function anchorSource(source: SourceGroup): Promise<void> {
    if (swallowClick) {
      swallowClick = false;
      return;
    }
    const id = sourceStreamId(source);
    if (expandedFeed === id) {
      await collapseInline();
      return;
    }
    rememberTreePlace();
    reader.setExpandedFeed(id);
    await reader.openStream(id, source.label);
    await tick();
    pinFeed(id);
  }

  /**
   * A source row: a click folds its feeds open, a double click opens every feed
   * in it as one stream — the same two readings a category row has.
   */
  function clickSource(source: SourceGroup, event?: MouseEvent): void {
    const onFold = event?.target instanceof Element && event.target.closest(".fold-hit") !== null;
    const now = Date.now();
    if (onFold) {
      lastSourceTap = { key: "", at: 0 };
      toggleSource(source.key);
      return;
    }
    const doubled = lastSourceTap.key === source.key && now - lastSourceTap.at < DOUBLE_TAP_MS;
    lastSourceTap = doubled ? { key: "", at: 0 } : { key: source.key, at: now };
    if (!doubled) {
      toggleSource(source.key);
      return;
    }
    if (!expandedSources[source.key]) toggleSource(source.key);
    void openSourceAll(source);
  }

  function openSourceFeed(feed: Subscription): void {
    if (swallowClick) {
      swallowClick = false;
      return;
    }
    if (inlinePosts) {
      void toggleFeed(feed);
      return;
    }
    openFeed(feed);
    if (layout.device === "phone") mobileNav.show(2);
  }

  $effect(() => {
    // Read `expandedFeed` so the measurement repeats every time a different row
    // is opened, and again when the tree's own text size changes.
    const open = expandedFeed;
    const tree = feedTree;
    if (open === null || tree === null) {
      pinnedRowHeight = 0;
      if (open === null) pinnedAt = 0;
      return;
    }
    const row = tree.querySelector(".row.feed.unfolded, .row.group-title.unfolded");
    pinnedRowHeight = row instanceof HTMLElement ? row.offsetHeight : 0;
  });

  /**
   * The scroll of the tree before a row unfolded its posts over it.
   *
   * `null` leaves the collapse's row-anchored fallback in charge when no open
   * press was seen — for instance a list opened from a search result.
   */
  let treeBeforeUnfold: number | null = null;

  /**
   * A feature switched off or a subscription lapsed leaves no surface behind.
   *
   * The sidebar rows disappear with the switch, but Buzz, Videos and an open
   * Source section own state outside the tree; closing them here means the next
   * posts pane never shows a feature the reader cannot find in Settings.
   */
  $effect(() => {
    if (!buzzEnabled) {
      if (buzz.active || buzz.sectionOpen) buzz.close();
      expandedBuzzTopic = null;
    }
    if (!videosEnabled && videos.active) videos.close();
    if (!sourceEnabled) {
      if (reader.expandedFeedId !== null && isSourceStream(reader.expandedFeedId)) {
        reader.setExpandedFeed(null);
        treeBeforeUnfold = null;
      }
      if (isSourceStream(focused.activeStream)) {
        if (layout.device === "phone") mobileNav.show(2);
        void focused.openStream(READING_LIST, "Reading list");
      }
      if (reader !== focused && isSourceStream(reader.activeStream)) {
        void reader.openStream(READING_LIST, "Reading list");
      }
      sourcesOpen = false;
      expandedSources = {};
    }
  });

  function rememberTreePlace(): void {
    if (inlinePosts && feedTree !== null && treeBeforeUnfold === null) {
      treeBeforeUnfold = feedTree.scrollTop;
    }
  }

  function pinFeed(id: string): void {
    if (feedTree === null) return;
    const row = unfoldedRow(id);
    if (row === null) return;
    feedRowHeight = row.offsetHeight;
    // **Measured unstuck.** The unfolded row is `position: sticky`, so once the
    // list under it has been scrolled the row's rect *is* the top of the
    // viewport and the arithmetic below returns the scroll it is already at —
    // a no-op that left a feed opening wherever the previous one had been
    // scrolled to, sometimes at its end. Reading it while it is static gives
    // the row's place in the content, which is what "put this feed at the top"
    // means. `offsetTop` would be cheaper but it is not the same number in a
    // nested tree with its own offsets.
    const stuck = getComputedStyle(row).position === "sticky";
    if (stuck) row.style.position = "static";
    const offset =
      row.getBoundingClientRect().top - feedTree.getBoundingClientRect().top + feedTree.scrollTop;
    if (stuck) row.style.position = "";
    const top = Math.max(0, offset);
    const max = Math.max(0, feedTree.scrollHeight - feedTree.clientHeight);
    pinnedAt = Math.min(top, max);
    feedTree.scrollTo({ top: pinnedAt });
  }

  /**
   * A phone viewing an unfolded feed may scroll down through its posts and the
   * tree below, but never above its pinned row: pulling the tree back past that
   * row is how the reader ended up outside the feed they were in. The row is
   * sticky, so while it is stuck its rect says nothing; the moment a scroll-up
   * unsticks it, its distance from the top is exactly how far past the floor
   * the tree went, and that is put back. Collapsing is the row's own press.
   */
  function clampInlineScroll(): void {
    if (!inlinePosts || layout.device !== "phone" || expandedFeed === null || feedTree === null) return;
    const row = unfoldedRow(expandedFeed);
    if (row === null) return;
    const past = row.getBoundingClientRect().top - feedTree.getBoundingClientRect().top;
    if (past <= 1) return;
    const max = Math.max(0, feedTree.scrollHeight - feedTree.clientHeight);
    const floor = Math.min(feedTree.scrollTop + past, max);
    if (floor > feedTree.scrollTop + 0.5) {
      feedTree.scrollTop = floor;
      pinnedAt = floor;
    }
  }

  /**
   * Out of an unfolded feed, back to the tree — and back to the row that opened
   * it, not to the top of a list that may be a hundred rows long. The offset is
   * read after the posts are gone, because the rows above the feed shrink by
   * the height of those posts the moment it collapses.
   */
  async function collapseInline() {
    const id = expandedFeed;
    reader.setExpandedFeed(null);
    await tick();
    pinnedAt = 0;
    const saved = treeBeforeUnfold;
    treeBeforeUnfold = null;
    if (id === null || feedTree === null) return;
    const row = unfoldedRow(id);
    if (row === null) {
      // The row is not in the tree any more (a search result, or a row the tree
      // stopped drawing): fall back to where the tree was before it opened.
      if (saved !== null) feedTree.scrollTo({ top: Math.max(0, saved) });
      return;
    }
    // **Back to the row, not to where the tree was scrolled before it opened.**
    // While its posts were unfolded the row was sticky at the top of the phone's
    // tree, so the reader collapsing it is looking at that row's place in the
    // list. Restoring the older offset instead — often 0, because the row was
    // opened from the top of the tree — threw them way above the category they
    // had just collapsed. The offset is read after the posts are gone, because
    // the rows below the feed shrink by the height of those posts the moment it
    // collapses.
    const offset =
      row.getBoundingClientRect().top - feedTree.getBoundingClientRect().top + feedTree.scrollTop;
    feedTree.scrollTo({ top: Math.max(0, offset - 8) });
  }

  /**
   * Pulling the list down asks for news.
   *
   * With a feed open that means that feed; with nothing open there is no "that
   * feed", so it is the whole account — the same thing the sync button does.
   */
  function pullRefresh(): void {
    if (openStreamId !== "") void focused.reloadStream({ force: true });
    else void reader.refresh();
  }


  /**
   * Right-click. A category row needs the extension: without it there is
   * nothing to offer, so the native menu is left alone rather than replaced by
   * a dead one. A feed row always has removal to offer.
   */
  function onCategoryContextMenu(event: MouseEvent, category: CategoryGroup) {
    event.preventDefault();
    reader.openCategoryMenu(category.label, { x: event.clientX, y: event.clientY });
  }

  function onFeedContextMenu(event: MouseEvent, feed: Subscription) {
    event.preventDefault();
    reader.openFeedMenu({ id: feed.id, title: feed.title }, { x: event.clientX, y: event.clientY });
  }

  /** Shift+F10 and the context-menu key: same menu, anchored to the row. */
  function onCategoryKeydown(event: KeyboardEvent, category: CategoryGroup) {
    if (!isMenuKey(event)) return;
    event.preventDefault();
    const anchor = anchorForRect((event.currentTarget as HTMLElement).getBoundingClientRect());
    reader.openCategoryMenu(category.label, anchor);
  }

  function onFeedKeydown(event: KeyboardEvent, feed: Subscription) {
    if (!isMenuKey(event)) return;
    event.preventDefault();
    const anchor = anchorForRect((event.currentTarget as HTMLElement).getBoundingClientRect());
    reader.openFeedMenu({ id: feed.id, title: feed.title }, anchor);
  }

  /** Arms a long press for whichever row the pointer went down on. */
  function armPress(event: PointerEvent, openMenu: (point: { x: number; y: number }) => void) {
    if (!armsLongPress(event.pointerType)) return;
    swallowClick = false;
    press?.cancel();
    press = new LongPressTracker(
      (point) => {
        swallowClick = true;
        openMenu(point);
      },
      realTimers,
      // The reader's own delay: the same number the drag's hold uses, read at the
      // moment of the press so a change in Settings applies to the next press.
      chrome.gestures.longPressMs,
    );
    press.start({
      pointerType: event.pointerType,
      clientX: event.clientX,
      clientY: event.clientY,
    });
  }

  function onCategoryPointerDown(event: PointerEvent, category: CategoryGroup) {
    armPress(event, (point) => reader.openCategoryMenu(category.label, point));
    // Same press, two readings: a small move is still a click or a long press, a
    // real drag cancels the press and the menu never opens behind it.
    categoryDrag.arm(event, category.id);
  }

  /**
   * Where a dragged feed would land, while a feed is being dragged.
   *
   * Held here rather than in the drag module so the sidebar can draw the
   * insertion line: the module only says what is under the pointer, the markup
   * decides what that looks like.
   */
  let drop = $state<{ target: string; before: string | null } | null>(null);

  /**
   * Where a dragged *category* would land. A second value, not a second module:
   * the two drags never arm at once, because each only arms from its own rows
   * and a category title is never a feed row.
   */
  let catDrop = $state<{ target: string; before: string | null } | null>(null);

  // The drop rules live with the drag (`FEED_ROWS` in `lib/feed-drag.ts`): a
  // feed dropped just over a folder's title belongs to the folder *above* it —
  // the space above a title is where the previous folder ends, not a way into
  // this one. The rows carry the attributes those rules read.
  const feedDrag = createFeedDrag({
    // A drag and a long-press start the same way; the drag wins once the
    // pointer travels, so the context menu must not open behind it.
    onStart: () => cancelPress(),
    onHover: (target) => (drop = target),
    onEnd: () => (drop = null),
    onDrop: ({ moving, target, before }) => {
      void reader.arrangeFeed(moving, target, before);
    },
    // A finger that held the row and let go without moving it: the menu, asked
    // for with a hold. `swallowClick` keeps the click that follows from opening
    // the feed as well.
    holdMs: () => chrome.gestures.longPressMs,
    onHold: (id, point) => {
      const feed = reader.subscriptions.find((entry) => entry.id === id);
      if (feed === undefined) return;
      swallowClick = true;
      reader.openFeedMenu({ id: feed.id, title: feed.title }, point);
    },
  });

  const categoryDrag = createFeedDrag(
    {
      onStart: () => cancelPress(),
      onHover: (target) => (catDrop = target),
      onEnd: () => (catDrop = null),
      // Order only: nothing about membership, hidden state or pins moves, and
      // nothing is sent — this is a local arrangement, like the feeds'.
      onDrop: ({ moving, before }) => reader.arrangeCategory(moving, before),
      holdMs: () => chrome.gestures.longPressMs,
      onHold: (id, point) => {
        const category = reader.categories.find((group) => group.id === id);
        if (category === undefined) return;
        swallowClick = true;
        reader.openCategoryMenu(category.label, point);
      },
    },
    {
      rowAttr: "data-drop-cat-row",
      targetAttr: "data-drop-cat-row",
      nextAttr: "data-drop-cat-next",
      sectionAttr: "data-cat-section",
      sectionNextAttr: "data-cat-next",
      listName: LIST_CATEGORIES,
      // The title is the handle, the folder is what is carried.
      blockAttr: "data-drag-block",
    },
  );

  $effect(() => () => {
    feedDrag.dispose();
    categoryDrag.dispose();
  });

  /**
   * The bar's `+`, and the footer's `+ Add feed`, open the same form.
   *
   * The counter is read as a dependency, so a second press opens it again after
   * it was cancelled: the bar can ask twice and the sidebar does not have to
   * hand the flag back.
   */
  let asked = 0;
  $effect(() => {
    const ask = chrome.addFeedAsk;
    if (ask === asked) return;
    asked = ask;
    // Read before `startAdding`, which moves the phone to this column: a URL
    // that arrived with the press is the reason the form is open, and it must be
    // in the field before the box is fitted to its height.
    const value = chrome.addFeedUrl;
    startAdding();
    if (value !== "") feedUrl = value;
  });

  function onFeedPointerDown(event: PointerEvent, feed: Subscription) {
    armPress(event, (point) => reader.openFeedMenu({ id: feed.id, title: feed.title }, point));
    feedDrag.arm(event, feed.id);
  }

  function onPointerMove(event: PointerEvent) {
    press?.move({
      pointerType: event.pointerType,
      clientX: event.clientX,
      clientY: event.clientY,
    });
  }

  function cancelPress() {
    press?.cancel();
  }

  function startAdding() {
    adding = true;
    reader.clearAddFeedError();
    // The form is in this column, so a press that came from the bar has to bring
    // the column into view and put the caret in the field: a form that opens on
    // a pane you cannot see, or one that opens without the keyboard, is a press
    // that did nothing.
    if (layout.device === "phone") {
      // The stack's feeds are an overlay over the list; the walk's are its first
      // level. Both end with the feeds in front, which is where this form is.
      if (slidesInPortrait({ device: layout.device, portrait: layout.upright, mode: layout.mobilePortraitMode })) {
        mobileNav.show(2);
        mobileNav.openPrevious();
      } else {
        // The walk's first level is the feeds — but its level follows what is
        // open, so an article has to be closed before the walk can start at the
        // top. A press that opens a form you cannot see is a press that did
        // nothing.
        reader.closeReader();
        layout.setMode(1);
      }
      void tick().then(() => feedBox?.focus());
    }
  }

  function cancelAdding() {
    adding = false;
    feedUrl = "";
    reader.clearAddFeedError();
  }

  /**
   * The add field grows only when it has something to hold.
   *
   * A one-line field is what adding a feed usually is; a textarea that is always
   * four rows tall would turn the commonest case into a form. It becomes a box
   * when there is a second line in it, and stays one line otherwise.
   */
  let feedBox = $state<HTMLTextAreaElement | null>(null);
  let feedTree = $state<HTMLElement | null>(null);

  /**
   * The height of an unfolded feed's own row, in pixels, handed to the
   * stylesheet as `--feed-row-h`: the account bands size their rows to match a
   * feed row, so a band and the tree under it read as one column. One number for
   * every row, because every feed row is the same height.
   */
  let feedRowHeight = $state(0);

  /**
   * The height of the row that is currently pinned, for the bar under it.
   *
   * The post list's own bar sticks directly beneath the row that opened it, and
   * CSS cannot ask a sibling's height: `--feed-row-h` was the wrong number for
   * this (it is only filled in when a feed is pinned, and reads 0 otherwise), so
   * the height is measured from the row that is actually unfolded and published
   * on the scroll box the nested list inherits. 34px is the fallback the
   * stylesheet carries for the frame between the row appearing and this landing.
   */
  let pinnedRowHeight = $state(0);
  /**
   * The tree scroll at which the unfolded row sits at the top of the phone's
   * tree. Below this the reader would be scrolling above a feed they are in,
   * which the clamp refuses; at it, the tree's pull is at its beginning.
   */
  let pinnedAt = $state(0);
  let starredRow = $state<HTMLButtonElement | null>(null);
  const feedLines = $derived(parseFeedUrls(feedUrl).length);

  /** The field at its floor: one line, nothing in it. */
  const FEED_BOX_FLOOR = 30;

  /* The box's own metrics, so its height and its line limit come from the same
     arithmetic instead of from a measurement: Chrome reports a textarea's
     `scrollHeight` with a line to spare, which makes "does this fit" answer no
     even for a single line. */
  const FEED_LINE = 16;
  const FEED_PAD = 14; // 6px top and bottom, plus the border

  /** Lines in the text as typed, blank ones included: they hold their height. */
  const feedTextLines = $derived(Math.max(1, feedUrl.split("\n").length));

  function feedBoxHeight(lines: number): number {
    return FEED_PAD + Math.max(1, lines) * FEED_LINE;
  }

  /** How many lines the cap will show before the box starts scrolling. */
  function feedLineLimit(cap: number): number {
    return Math.max(1, Math.floor((cap - FEED_PAD) / FEED_LINE));
  }

  /**
   * The tallest the box may get, measured from the Starred row.
   *
   * The tree is the only part of the panel that gives height, so every pixel the
   * box takes comes off the bottom of the tree — the box grows upward over the
   * feeds. That growth stops at Starred: the row is the landmark the panel is
   * read from, and a box that swallowed it would leave nothing to say where the
   * list went. Measured with the box forced back to its floor, because the room
   * left at any other height is the room already spent.
   *
   * A long paste is not growth: past the cap the box scrolls, so two hundred
   * pasted feeds are a box and a count, not a wall across the panel.
   */
  function feedCap(): number {
    const box = feedBox;
    const tree = feedTree;
    if (box === null || tree === null) return 128;

    const was = box.style.height;
    const scrolled = box.scrollTop;
    box.style.height = `${FEED_BOX_FLOOR}px`;
    const list = tree.getBoundingClientRect();
    const star = starredRow?.getBoundingClientRect() ?? null;
    box.style.height = was;
    box.scrollTop = scrolled;

    // The tree clips from the bottom, so the row that survives longest is the
    // one nearest its top: the limit is measured as the depth the row sits at,
    // not the space beneath it. Growth stops while the tree still shows every
    // row down to Starred.
    const depth = star === null ? list.height * 0.4 : star.bottom - list.top;
    const room = Math.max(0, Math.min(list.height - depth - 6, list.height * 0.7));
    return Math.round(Math.min(FEED_BOX_FLOOR + room, 360));
  }

  function fitFeedBox(): void {
    const box = feedBox;
    if (box === null) return;
    const cap = Math.max(FEED_BOX_FLOOR, feedCap());
    box.style.height = `${Math.min(feedBoxHeight(feedTextLines), cap)}px`;
    box.style.maxHeight = `${cap}px`;
  }

  $effect(() => {
    feedUrl;
    fitFeedBox();
  });

  // The cap is the tree's spare height, so it has to be taken again when the
  // box appears and whenever the panel changes height — a window resize is the
  // same measurement with a different answer.
  $effect(() => {
    if (!adding) return;
    const fit = () => fitFeedBox();
    const frame = requestAnimationFrame(fit);
    window.addEventListener("resize", fit);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", fit);
    };
  });

  /**
   * Enter is a new line, always, and Ctrl/Cmd+Enter is the add.
   *
   * Enter used to add whenever the box held a single feed, so the box closed
   * itself the moment one URL went in: the second feed of a list had to wait for
   * the field to be opened again, which is exactly the chore a pasted list is
   * meant to save. The box now behaves like the list it is for, and the Add
   * button carries the count — "Add 4" — so it is clear what a click will do.
   */
  function onFeedKey(event: KeyboardEvent): void {
    if (event.key !== "Enter" || event.isComposing) return;
    if (event.ctrlKey || event.metaKey) {
      event.preventDefault();
      void submitFeed();
      return;
    }
    // A new line is only worth adding while the box can show it: the box stops
    // at Starred, and a line past that edge cannot be read back. Pasting is
    // untouched — a pasted list arrives as a block, and it scrolls.
    if (feedTextLines >= feedLineLimit(Math.max(FEED_BOX_FLOOR, feedCap()))) event.preventDefault();
  }

  async function submitFeed(event?: SubmitEvent) {
    event?.preventDefault();
    const result = await reader.addFeeds(feedUrl);
    // Kept open when anything failed: the failures are in the message, and the
    // text is still there to correct rather than retype.
    if (result.added.length > 0 && result.failed.length === 0) cancelAdding();
  }

  /**
   * OPML, both ways, under the add field.
   *
   * The reading, the subscribing, the download and the sentence about what
   * happened live in `lib/feeds-io.ts`, because a phone's `Settings → Feeds`
   * draws the same two actions (see `compressedFooter` below). What the sidebar
   * keeps for itself is the one line that makes them clear at a glance: the name
   * of the file in play, on screen, so it is obvious whether the last file came
   * in or went out.
   */
  let opmlName = $state<string | null>(null);
  let opmlNote = $state<string | null>(null);

  async function pickOpml(event: Event): Promise<void> {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (file === undefined) return;
    opmlName = file.name;
    opmlNote = null;
    try {
      const done = await importFeedsFile(file, (feeds) => reader.importOpml(feeds));
      opmlName = done.name;
      opmlNote = done.note;
    } finally {
      // So choosing the same file twice runs again instead of doing nothing.
      input.value = "";
    }
  }

  /** Writes the feed list out as OPML; the note says where it went. */
  async function exportOpml(): Promise<void> {
    const done = await exportFeedsOpml(reader.categories);
    opmlName = done.name;
    opmlNote = done.note;
  }
</script>

<nav class="sidebar" class:status-shown={statusShown} data-pane="feeds" aria-label="Feeds" style="--feed-indent: {reader.sidebarIndent.px}px">
  <!-- One file picker for the whole panel. The footer's Import label and the
       empty library's Import OPML are two labels for this one control — the
       empty block is the only way in on a phone, where the footer's file row is
       folded away, and a second input would be a second entrance to the same
       dialog. Not inside the footer, because the footer is not drawn then. -->
  <input
    id="opml-file"
    type="file"
    class="opml-input"
    accept=".opml,.xml,text/xml,application/xml,application/octet-stream"
    disabled={reader.feedBusy}
    onchange={pickOpml}
  />

  <!-- One field, filtering as you type: no submit button, no separate mode
       button beside it. The paragraph mark inside the field is the "also search
       post text" switch, kept quiet until it is wanted. It sits above the band
       because it filters the whole tree below it. -->
  <div class="findrow">
  <div class="find">
    <svg class="glass" viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="7" cy="7" r="4.4" />
      <path d="M10.4 10.4L14 14" />
    </svg>
    <input
      type="search"
      class="find-input"
      placeholder="Search feeds"
      aria-label="Search feeds"
      autocomplete="off"
      spellcheck="false"
      bind:this={findBox}
      value={search.query}
      oninput={(event) => search.setQuery(event.currentTarget.value)}
      onkeydown={submitSearch}
    />
    {#if searching || reader.authorFilter !== null}
      <button class="find-clear" aria-label="Clear search" title="Clear search (Esc)" onclick={clearFind}>×</button>
    {/if}
    <!-- Always here, on every account: a mode switch, not a capability badge.
         Its second mode is whatever this account can actually search — names,
         or the authors of the feeds it already has. -->
    <button
      class="find-deep find-person"
      class:on={mode !== "feeds"}
      aria-pressed={mode !== "feeds"}
      aria-label={mode === "people"
        ? "Searching people only — click for feeds"
        : mode === "author"
          ? "Searching your authors only — click for feeds"
          : second === "people"
            ? "Search people by name instead of feeds"
            : "Search your authors instead of feeds"}
      title={mode === "people"
        ? "Searching people only — click to search feeds"
        : mode === "author"
          ? "Searching your authors only — click to search feeds"
          : second === "people"
            ? "Searching feeds — click to search people instead"
            : "Searching feeds — click to search your authors instead"}
      onclick={togglePeople}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2" />
        <circle cx="12" cy="7" r="4" />
      </svg>
    </button>
    <button
      class="find-deep"
      class:on={search.deep}
      aria-pressed={search.deep}
      aria-label="Also search text inside posts"
      title={search.deep
        ? "Matching names and post text — click for names only"
        : "Matching feed and category names — click to also search text inside posts"}
      onclick={toggleDeep}
    >¶</button>
  </div>
    <!-- Categories as rows or as tiles. A display choice, not arrangement:
         switching never touches a fold, a pin or hidden state. The glyph is
         the view the press switches to; the label and title name that same
         view. -->
    <button
      class="category-view"
      aria-pressed={reading.categoryView === "grid"}
      aria-label={reading.categoryView === "grid" ? "Show categories as rows" : "Show categories as tiles"}
      title={reading.categoryView === "grid" ? "Showing tiles — click for category rows" : "Showing rows — click for category tiles"}
      onclick={() => reading.setCategoryView(reading.categoryView === "grid" ? "rows" : "grid")}
    >
      {#if reading.categoryView === "grid"}
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M1.5 4h1.2M5 4h9M1.5 8h1.2M5 8h9M1.5 12h1.2M5 12h9" />
        </svg>
      {:else}
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <rect x="1.5" y="1.5" width="5" height="5" rx="1" />
          <rect x="9.5" y="1.5" width="5" height="5" rx="1" />
          <rect x="1.5" y="9.5" width="5" height="5" rx="1" />
          <rect x="9.5" y="9.5" width="5" height="5" rx="1" />
        </svg>
      {/if}
    </button>
    <!-- Beside the field, because it is a property of what the list looks like,
         not a setting: on a phone the bar keeps the three controls that change
         where you are, and the switch sits where the list begins. -->
    {#if phoneSidebar}
      <ThemeToggle size={30} />
    {/if}
    <!-- Locked, the band folds itself away and the pin used to be a whole row
         of its own above the caret: on a phone that was a third bar between the
         search field and the tree for one glyph. It is the same mark in the
         same row as the field and the day/night switch, so the row reads as the
         sidebar's controls rather than as a control that lost its place. The
         band keeps its own pin on every other device (see `SidebarBand`). -->
    {#if phoneSidebar && reader.hiddenLocked}
      <button
        class="find-pin"
        class:on={reader.pinView !== "without"}
        class:only={reader.pinView === "only"}
        onclick={() => void reader.cyclePinView()}
        title={`Pinned: ${reader.pinnedCount} — click to change the pin filter`}
        aria-label={`Pinned: ${reader.pinnedCount}`}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M9 3h6l-1 6 4 4H6l4-4-1-6zM12 13v8" />
          {#if reader.pinView === "without"}
            <path d="M4 4l16 16" />
          {/if}
        </svg>
      </button>
    {/if}
  </div>

  <!-- The band, and nothing else. The day / night switch used to sit beside it on
       a phone; it lives in the title bar now, next to the gear (see
       `PhoneHeader`), so the band has the whole row and the switch is one press
       from the settings it belongs with. The rail is `display: contents`
       everywhere else, so on a window the band's margins and stacking are
       exactly what they were: the wrapper makes no box. -->
  <div class="rail">
    <SidebarBand />
  </div>

  {#if search.deep}
    <p class="find-note">
      {#if search.progress}
        Reading posts {search.progress.done}/{search.progress.total}…
      {:else}
        {search.indexedCount()} feeds searchable by text
      {/if}
    </p>
  {/if}

  <!-- Everything that can grow scrolls here and nowhere else: the search field,
       the band and the indent strip stay put above, the counts and the add/OPML
       block stay put below. The list is the only thing with a length. -->
  <div
    class="scroll"
    bind:this={feedTree}
    style:--feed-row-h={`${feedRowHeight}px`}
    style:--pinned-row-h={`${pinnedRowHeight}px`}
    onscroll={clampInlineScroll}
    use:pullDown={{
      label: "Pull down to check for new posts",
      readyLabel: "Release to check for new posts",
      enabled: () => !reader.loadingList && !reader.sync.active,
      // Off removes the listener, as it does on every other pullable surface.
      active: () => chrome.gestures.pull !== "off",
      // An unfolded feed sits at its pinned row, not at scroll 0 — on a phone
      // that is also the floor the tree's scroll is held to above.
      atTop: () =>
        inlinePosts && expandedFeed !== null
          ? feedTree !== null && feedTree.scrollTop <= pinnedAt + 1
          : feedTree !== null && feedTree.scrollTop <= 0,
      onPull: pullRefresh,
    }}
  >
  {#if mode === "people"}
    <!-- People mode owns the list. The category and feed rows are not drawn at
         all while it is on — not filtered down to nothing and not hidden with
         CSS — so the field searches names and nothing else, and turning the
         toggle off brings the whole tree back exactly as it was. -->
    {#if panel === "prompt"}
      <p class="empty">Type a name to search people.</p>
    {:else if panel === "waiting"}
      <p class="find-note">Looking for people…</p>
    {:else if panel === "failed"}
      <!-- A lookup that broke says so in the space the rows would have taken:
           "nothing matched" is a different answer and is not borrowed for it. -->
      <div class="section">
        <p class="empty">{people.note}</p>
      </div>
    {:else if panel === "names"}
      <div class="section">
        <div class="group">
          <div class="row group-title search-title">
            <span class="label">People</span>
          </div>
        </div>
        {#each peopleRows as person (person.name)}
          <button
            class="row feed hit"
            disabled={person.added && person.feed === null}
            aria-label={person.added ? `${person.name}, already in your feeds` : `Add ${person.name}`}
            onclick={() => void choosePerson(person.name, person.added, person.feed)}
          >
            <span class="label">{person.name}</span>
            <span class="why">
              {people.adding === person.name ? "Adding…" : person.added ? "Subscribed" : "Add"}
            </span>
          </button>
        {/each}
      </div>
      {#if people.note !== null}
        <p class="find-note">{people.note}</p>
      {/if}
    {:else}
      <div class="section">
        <p class="empty">No one named “{search.query}”.</p>
      </div>
    {/if}
  {:else if mode === "author"}
    <!-- The second search on an account whose server cannot look names up: the
         authors of the posts this app has already loaded. Nothing here asks for
         anything — the index is rebuilt when the held post list changes and the
         field only filters it — so the rows are there on the first keystroke.
         A row narrows the posts column to that author; the row above the list
         is the way back, and so are the field's × and turning this toggle off. -->
    {#if reader.authorFilter !== null}
      <div class="section">
        <button
          class="row feed hit"
          title="Show every post in this stream again"
          onclick={() => reader.setAuthorFilter(null)}
        >
          <span class="label">Posts by {reader.authorFilter}</span>
          <span class="why">Show all</span>
        </button>
      </div>
    {/if}
    {#if authorView === "prompt"}
      <p class="empty">Type an author's name.</p>
    {:else if authorView === "names"}
      <div class="section">
        <div class="group">
          <div class="row group-title search-title">
            <span class="label">Authors</span>
            <span class="why">{authorRows.length} of {people.authors.length}</span>
          </div>
        </div>
        {#each authorRows as author (author.name)}
          <button
            class="row feed hit"
            class:active={reader.authorFilter === author.name}
            aria-pressed={reader.authorFilter === author.name}
            title={reader.authorFilter === author.name
              ? `Showing only ${author.name} — click to show everyone`
              : `Show only posts by ${author.name}`}
            onclick={() => chooseAuthor(author.name)}
          >
            <span class="label">{author.name}</span>
            <span class="count">{author.count}</span>
          </button>
        {/each}
      </div>
    {:else}
      <div class="section">
        <p class="empty">
          No author named “{search.query}” in the posts you have loaded.
        </p>
      </div>
    {/if}
  {:else if searching}
    {#if hits.length === 0}
      <div class="section">
        <p class="empty">
          No feed or category matches “{search.query}”.{#if !search.deep} Names only — ¶ also searches inside posts.{/if}
        </p>
      </div>
    {:else}
        <!-- Results keep their category around them. A category is the frame a
             feed list is read in, so a feed found by name still sits under its
             heading holding only what matched — and a heading that matched by
             name brings all of its feeds with it. The heading is a button: the
             reader can see the category's posts from here, which is the same
             press the heading makes in the tree. -->
        {#each hitGroups as group (group.id)}
          <div class="section">
            <div class="group">
              <button
                class="row group-title search-title"
                class:pinned={reader.isCategoryPinned(group.label)}
                class:active={openStreamId === group.id}
                class:unfolded={inlinePosts && expandedFeed === group.id}
                data-inline-row={group.id}
                aria-expanded={inlinePosts ? expandedFeed === group.id : undefined}
                onclick={() => void openHitCategory(group)}
              >
                {#if reader.isCategoryPinned(group.label)}
                  <svg class="pin" viewBox="0 0 24 24" role="img" aria-label={words.count}>
                    <path d={MARKER_PATH} />
                  </svg>
                {/if}
                <span class="label">{group.label}</span>
                {#if group.hits.length < group.total}
                  <span class="why">{group.hits.length} of {group.total}</span>
                {/if}
                <span class="count">{reader.countFor(group.id)}</span>
              </button>
            </div>
            {#if inlinePosts && expandedFeed === group.id}
              <ArticleList nested />
            {/if}
            {#each group.hits as hit (hit.feed.id)}
              <button
                class="row feed hit"
                class:active={openStreamId === hit.feed.id}
                class:unfolded={inlinePosts && expandedFeed === hit.feed.id}
                data-inline-row={hit.feed.id}
                aria-expanded={inlinePosts ? expandedFeed === hit.feed.id : undefined}
                onclick={() => void openHitFeed(hit.feed)}
              >
                <span class="label">{hit.feed.title}</span>
                {#if hit.via === "text" && hit.postTitle}
                  <span class="why">“{hit.postTitle}”</span>
                {/if}
                <span class="count">{reader.countFor(hit.feed.id)}</span>
              </button>
              <!-- The posts that matched are rows of their own: a post is what
                   the reader asked for, so pressing one opens that post rather
                   than a feed with the post somewhere inside it. They step aside
                   once the feed's own posts are open, since that list is the
                   same posts in full. -->
              {#if hit.posts !== undefined && !(inlinePosts && expandedFeed === hit.feed.id)}
                {#each hit.posts as post (post.id)}
                  <button
                    class="row hit-post"
                    title={post.snippet ?? post.title}
                    onclick={() => void openHitPost(hit.feed, post)}
                  >
                    <span class="label">{post.title || "(untitled)"}</span>
                    {#if post.snippet !== null}
                      <span class="why">{post.snippet}</span>
                    {/if}
                  </button>
                {/each}
              {/if}
              {#if inlinePosts && expandedFeed === hit.feed.id}
                <ArticleList nested />
              {/if}
            {/each}
        </div>
      {/each}
    {/if}

    {#if search.deep && search.indexedCount() === 0 && hits.length > 0}
      <p class="find-note">No post text indexed yet — feed names still match.</p>
    {/if}
  {:else}
  <!-- More than one account: each gets a band with its own name on it, and the tree
       under it is that account's. With one account there is nothing to tell apart,
       so no band is drawn and the sidebar looks exactly as it always has. -->
  {#if reader.hasAccountGroups}
    <div class="acct-bands">
      {#each reader.bandedAccounts as account (account.slug)}
        <AccountBand {account} />
      {/each}
    </div>
  {/if}

  {#if reader.isAccountGroupOpen(reader.profile?.slug ?? "")}
  {#if buzzEnabled}
  <!-- Buzz sits above Reading list because it is the wider view: the stories
       several feeds are carrying, before you pick a feed. Pressing it opens the
       section; pressing it again shuts it, and nothing else on the row moves. -->
  <div class="section buzz-section">
    <button
      class="row strong buzz-toggle"
      class:active={buzz.sectionOpen}
      aria-expanded={buzz.sectionOpen}
      title="Stories more than one feed is carrying"
      onclick={toggleBuzz}
    >
      <span class="bolt" aria-hidden="true">
        <svg viewBox="0 0 24 24"><path d="M13.5 2 4 13.6h6.1L8.6 22 20 10.2h-6.4z" /></svg>
      </span>
      <span class="label">Buzz</span>
      {#if buzz.sectionOpen && buzz.count > 0}
        <span class="count">{buzz.count}</span>
      {/if}
    </button>

    {#if buzz.sectionOpen}
      <!-- Collapsed by default: the section opens as names, not a wall of
           feeds. The chevron is the only thing that unfolds a row, so reaching
           for the name never opens two things at once. -->
      {#each topics.list as topic (topic.id)}
        {@const unfolded = buzz.expanded.has(topic.id)}
        <div class="buzz-topic" class:on={buzz.topicId === topic.id}>
          <div class="group">
            <button
              class="buzz-fold"
              class:up={unfolded}
              aria-expanded={unfolded}
              aria-label={unfolded ? `Hide the feeds in ${topic.name}` : `Show the feeds in ${topic.name}`}
              onclick={() => buzz.toggleFeeds(topic.id)}
            >
              <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3.5 10.5 8 6 12.5" /></svg>
            </button>
            <button
              class="row buzz-name"
              class:active={buzz.topicId === topic.id}
              title={topic.keywords.length === 0 ? "Every feed, converged" : topic.keywords.join(", ")}
              onclick={() => pickTopic(topic.id)}
            >
              <span class="label">{topic.name}</span>
              {#if !unfolded}
                {@const carrying = buzz.feedsFor(topic.id)}
                {#if carrying.length > 0}
                  <span class="buzz-icons" aria-hidden="true">
                    {#each carrying.slice(0, 4) as feed (feed.id)}
                      <span class="buzz-icon" title={feed.title}>
                        {#if feed.icon}
                          <img src={feed.icon} alt="" loading="lazy" decoding="async" />
                        {:else}
                          {initials(feed.title)}
                        {/if}
                      </span>
                    {/each}
                    {#if carrying.length > 4}
                      <span class="buzz-more">+{carrying.length - 4}</span>
                    {/if}
                  </span>
                {/if}
              {/if}
              <span class="count">{buzz.countFor(topic.id)}</span>
            </button>
          </div>

          {#if inlinePosts && expandedBuzzTopic === topic.id}
            <div class="buzz-posts">
              <BuzzList nested />
            </div>
          {/if}

          {#if unfolded}
            {#each buzz.feedsFor(topic.id) as feed (feed.id)}
              <!-- A feed here is a feed: pressing it hands the posts pane to
                   that feed. The section stays open, because this list is what
                   the reader is navigating from — a tap that collapsed it was
                   throwing away the only way back. -->
              <div class="feedblock">
                <button
                  class="row buzz-feed"
                  onclick={() => void openBuzzFeed(feed)}
                  class:active={openStreamId === feed.id}
                  class:pinned={reader.isFeedPinned(feed.id)}
                  class:unfolded={inlinePosts && expandedFeed === feed.id}
                  data-inline-row={feed.id}
                  aria-expanded={inlinePosts ? expandedFeed === feed.id : undefined}
                  onpointerenter={() => reader.prefetchStream(feed.id)}
                  onfocus={() => reader.prefetchStream(feed.id)}
                  oncontextmenu={(event) => onBuzzFeedContextMenu(event, feed)}
                  onkeydown={(event) => onBuzzFeedKeydown(event, feed)}
                  onpointerdown={(event) => onBuzzFeedPointerDown(event, feed)}
                  onpointermove={onPointerMove}
                  onpointerup={cancelPress}
                  onpointercancel={cancelPress}
                  onpointerleave={cancelPress}
                  aria-haspopup="menu"
                  title={feed.title}
                >
                  {#if reader.isFeedPinned(feed.id)}
                    <svg class="pin" viewBox="0 0 24 24" role="img" aria-label={words.count}>
                      <path d={MARKER_PATH} />
                    </svg>
                  {/if}
                  <span class="label">{feed.title}</span>
                  <span class="count">{feed.items}</span>
                </button>
                {#if inlinePosts && expandedFeed === feed.id}
                  <ArticleList nested />
                {/if}
              </div>
            {:else}
              <p class="buzz-note">No feed is carrying this one yet.</p>
            {/each}
            <button
              class="buzz-remove"
              class:asked={removeAsked === topic.id}
              onclick={() => (removeAsked === topic.id ? reallyRemove(topic.id) : askRemove(topic.id))}
            >
              {removeAsked === topic.id ? "Remove it — tap again" : `Remove ${topic.name}`}
            </button>
          {/if}
        </div>
      {/each}

      {#if topics.list.length === 0}
        <p class="buzz-note">No topics yet.</p>
      {/if}

      {#if newTopic}
        <!-- Words are optional and comma-separated: a topic with none is the
             whole window, which is what Breaking News is. -->
        <div class="buzz-new">
          <!-- svelte-ignore a11y_autofocus -->
          <input
            class="buzz-input"
            placeholder="Topic name"
            autofocus
            bind:value={topicName}
            onkeydown={(event) => {
              if (event.key === "Enter") addTopic();
              if (event.key === "Escape") newTopic = false;
            }}
          />
          <input
            class="buzz-input"
            placeholder="Words, comma separated (optional)"
            bind:value={topicWords}
            onkeydown={(event) => {
              if (event.key === "Enter") addTopic();
              if (event.key === "Escape") newTopic = false;
            }}
          />
          <div class="buzz-actions">
            <button class="buzz-do" onclick={addTopic} disabled={topicName.trim() === ""}>Add</button>
            <button
              class="buzz-do quiet"
              onclick={() => {
                newTopic = false;
                topicName = "";
                topicWords = "";
              }}>Cancel</button
            >
          </div>
        </div>
      {:else}
        <button class="row buzz-add" onclick={() => (newTopic = true)}>
          <span class="label">New topic</span>
          <span class="plus" aria-hidden="true">+</span>
        </button>
      {/if}
    {/if}
  </div>
  {/if}

  {#if sourceEnabled}
  <!-- Source sits under Buzz: every visible feed grouped by the site it comes
       from, most feeds first. Its rows behave like categories and feeds — a click
       unfolds, a double click opens every feed in the source, and a feed row
       opens or unfolds that feed. -->
  <div class="section source-section">
    <button
      class="row strong source-toggle"
      class:active={sourcesOpen}
      aria-expanded={sourcesOpen}
      title="Every feed grouped by the site it comes from"
      onclick={toggleSources}
    >
      <span class="label">Source</span>
      {#if sourcesOpen}
        <span class="count">{sources.length}</span>
      {/if}
    </button>

    {#if sourcesOpen}
      {#each sources as source (source.key)}
        {@const streamId = sourceStreamId(source)}
        <div class="source-group" class:open={expandedSources[source.key] === true}>
          <div class="group" class:has-posts={inlinePosts && expandedFeed === streamId}>
            <button
              class="row group-title source-title"
              class:active={openStreamId === streamId}
              class:unfolded={inlinePosts && expandedFeed === streamId}
              data-inline-row={streamId}
              aria-expanded={expandedSources[source.key] === true}
              onclick={(event) => clickSource(source, event)}
              title={source.label}
            >
              <span class="fold-hit" class:tap44={layout.device === "phone"}>
                <svg class="fold" class:up={expandedSources[source.key] === true} viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M6 9l6 6 6-6" />
                </svg>
              </span>
              <span class="label">{source.label}</span>
              <span class="count">{source.feeds.length}</span>
            </button>
            {#if inlinePosts && expandedFeed === streamId}
              <ArticleList nested />
            {/if}
          </div>

          {#if expandedSources[source.key] === true}
            {#each source.feeds as feed (feed.id)}
              {@const icon = iconFor(feed)}
              {@const mark = feedIconImage(icon, brokenIcons)}
              <div class="feedblock">
                <button
                  class="row feed source-feed"
                  class:active={openStreamId === feed.id}
                  class:pinned={reader.isFeedPinned(feed.id)}
                  class:unfolded={inlinePosts && expandedFeed === feed.id}
                  data-inline-row={feed.id}
                  onclick={() => openSourceFeed(feed)}
                  aria-expanded={inlinePosts ? expandedFeed === feed.id : undefined}
                  onpointerenter={() => reader.prefetchStream(feed.id)}
                  onfocus={() => reader.prefetchStream(feed.id)}
                  oncontextmenu={(event) => onFeedContextMenu(event, feed)}
                  onkeydown={(event) => onFeedKeydown(event, feed)}
                  onpointerdown={(event) => onFeedPointerDown(event, feed)}
                  onpointermove={onPointerMove}
                  onpointerup={cancelPress}
                  onpointercancel={cancelPress}
                  onpointerleave={cancelPress}
                  aria-haspopup="menu"
                  title={feed.title}
                >
                  {#if reader.isFeedPinned(feed.id)}
                    <svg class="pin" viewBox="0 0 24 24" role="img" aria-label={words.count}>
                      <path d={MARKER_PATH} />
                    </svg>
                  {/if}
                  {#if mark !== undefined}
                    <img
                      class="icon"
                      src={mark}
                      alt=""
                      loading="lazy"
                      decoding="async"
                      referrerpolicy="no-referrer"
                      onerror={() => (brokenIcons = markFeedIconBroken(brokenIcons, mark))}
                    />
                  {:else}
                    <span class="icon letter" style="--hue: {icon.hue}" aria-hidden="true"
                      >{icon.initial}</span
                    >
                  {/if}
                  <span class="label">{feed.title}</span>
                  {#if reader.countFor(feed.id) > 0}
                    <span class="count">{reader.countFor(feed.id)}</span>
                  {/if}
                </button>
                {#if inlinePosts && expandedFeed === feed.id}
                  <ArticleList nested />
                {/if}
              </div>
            {/each}
          {/if}
        </div>
      {/each}
    {/if}
  </div>
  {/if}

  {#if videosEnabled}
  <!-- Videos sits beside Buzz and above Reading list: one list of the posts
       carrying a direct clip across every visible feed. Pressing it toggles the
       list; opening it shuts Buzz, since both own the posts pane. -->
  <div class="section videos-section">
    <button
      class="row strong videos-toggle"
      class:active={videos.active}
      aria-pressed={videos.active}
      title="Posts with a direct video across every feed"
      onclick={toggleVideos}
    >
      <span class="video-glyph" aria-hidden="true">
        <svg viewBox="0 0 24 24"><path d="M8 5.5v13l10-6.5z" /></svg>
      </span>
      <span class="label">Videos</span>
      {#if videos.active && videos.count > 0}
        <span class="count">{videos.count}</span>
      {/if}
    </button>
  </div>
  {/if}

  <div class="section">
    <button
      class="row strong"
      class:active={openStreamId === READING_LIST}
      class:unfolded={inlinePosts && expandedFeed === READING_LIST}
      data-inline-row={READING_LIST}
      aria-expanded={inlinePosts ? expandedFeed === READING_LIST : undefined}
      onclick={() =>
        inlinePosts
          ? void toggleInlineStream(READING_LIST, "Reading list")
          : open(READING_LIST, "Reading list")}
    >
      <span class="label">Reading list</span>
      <span class="count">{reader.countFor(READING_LIST)}</span>
    </button>
    {#if inlinePosts && expandedFeed === READING_LIST}
      <ArticleList nested />
    {/if}
    <button
      class="row strong"
      class:active={openStreamId === STATE_STARRED}
      class:unfolded={inlinePosts && expandedFeed === STATE_STARRED}
      data-inline-row={STATE_STARRED}
      bind:this={starredRow}
      aria-expanded={inlinePosts ? expandedFeed === STATE_STARRED : undefined}
      onclick={() =>
        inlinePosts ? void toggleInlineStream(STATE_STARRED, "Favourites") : open(STATE_STARRED, "Favourites")}
    >
      <span class="label">Favourites</span>
      {#if reader.countIfKnown(STATE_STARRED) !== null}
        <span class="count">{reader.countFor(STATE_STARRED)}</span>
      {/if}
    </button>
    {#if inlinePosts && expandedFeed === STATE_STARRED}
      <ArticleList nested />
    {/if}
  </div>

  {#if reading.categoryView === "grid"}
    <div class="cat-grid">
      {#each reader.categories as category, index (category.id)}
        {@const pinned = reader.isCategoryPinned(category.label)}
        {@const hiddenCat = reader.isCategoryHidden(category.label)}
        {@const glyph = icons.iconFor(category.label)}
        {@const gridOpen = gridOpenCategoryId === category.id}
        <div
          class="section cat-tile"
          class:expanded={gridOpen}
          data-drag-block
          data-cat-section={category.id}
          data-cat-next={reader.categories[index + 1]?.id ?? null}
          data-drop-section={category.label}
        >
          <div class="group" class:pinned>
            <button
              class="group-title cat-tile-main"
              class:pinned
              class:is-hidden={hiddenCat}
              class:unfolded={inlinePosts && expandedFeed === category.id}
              class:drop-into={drop !== null && drop.target === category.label && drop.before === null}
              class:drop-end={drop !== null &&
                drop.target === category.label &&
                drop.before === null &&
                (!gridOpen || category.feeds.length === 0)}
              class:drop-cat-before={catDrop !== null && catDrop.before === category.id}
              class:drop-cat-end={catDrop !== null &&
                catDrop.before === null &&
                index === reader.categories.length - 1}
              data-drop-cat={category.label}
              data-drop-cat-row={category.id}
              data-drop-cat-next={reader.categories[index + 1]?.id ?? null}
              data-drop-head={category.label}
              data-drop-head-prev={reader.categories[index - 1]?.label ?? ""}
              data-drop-head-first={gridOpen ? (category.feeds[0]?.id ?? "") : ""}
              onclick={() => toggleGridCard(category)}
              aria-expanded={gridOpen}
              aria-controls={gridOpen ? gridCardId(category) : undefined}
              onpointerenter={() => reader.prefetchStream(category.id)}
              onfocus={() => reader.prefetchStream(category.id)}
              oncontextmenu={(event) => onCategoryContextMenu(event, category)}
              onkeydown={(event) => onCategoryKeydown(event, category)}
              onpointerdown={(event) => onCategoryPointerDown(event, category)}
              onpointermove={onPointerMove}
              onpointerup={cancelPress}
              onpointercancel={cancelPress}
              onpointerleave={cancelPress}
              aria-haspopup="menu"
            >
              <span class="cat-glyph" aria-hidden="true">
                {#if glyph !== null}
                  <Glyph name={glyph} size={20} />
                {:else}
                  <span class="icon letter" style="--hue: {feedHue(category.label)}"
                    >{initials(category.label)}</span
                  >
                {/if}
              </span>
              <span class="label">{category.label}</span>
            </button>
            <button
              class="open"
              onclick={() => openGridCategoryPosts(category)}
              title={`Open posts in ${category.label}`}
              aria-label={`Open posts in ${category.label}`}
            >
              <span class="count">{reader.countFor(category.id)}</span>
            </button>
            {#if gridOpen}
              <div class="cat-card" id={gridCardId(category)}>
                {#if inlinePosts && expandedFeed === category.id}
                  <ArticleList nested />
                {/if}
                {#each category.feeds as feed, index (feed.id)}
                  {@const icon = iconFor(feed)}
                  {@const mark = feedIconImage(icon, brokenIcons)}
                  <div class="feedblock">
                    <button
                      class="row feed"
                      class:active={openStreamId === feed.id}
                      class:pinned={reader.isFeedPinned(feed.id)}
                      class:unfolded={inlinePosts && expandedFeed === feed.id}
                      class:drop-before={drop !== null && drop.target === category.label && drop.before === feed.id}
                      class:drop-after={drop !== null &&
                        drop.target === category.label &&
                        drop.before === null &&
                        index === category.feeds.length - 1}
                      data-drop-feed={feed.id}
                      data-drop-cat={category.label}
                      data-drop-next={category.feeds[index + 1]?.id ?? null}
                      data-no-drag-scroll
                      onclick={() => {
                        if (feedDrag.justDropped()) return;
                        if (inlinePosts) void toggleFeed(feed);
                        else openFeed(feed);
                      }}
                      aria-expanded={inlinePosts ? expandedFeed === feed.id : undefined}
                      onpointerenter={() => reader.prefetchStream(feed.id)}
                      onfocus={() => reader.prefetchStream(feed.id)}
                      oncontextmenu={(event) => onFeedContextMenu(event, feed)}
                      onkeydown={(event) => onFeedKeydown(event, feed)}
                      onpointerdown={(event) => onFeedPointerDown(event, feed)}
                      onpointermove={onPointerMove}
                      onpointerup={cancelPress}
                      onpointercancel={cancelPress}
                      onpointerleave={cancelPress}
                      aria-haspopup="menu"
                      title={feed.title}
                    >
                      {#if reader.isFeedPinned(feed.id)}
                        <svg class="pin" viewBox="0 0 24 24" role="img" aria-label={words.count}>
                          <path d={MARKER_PATH} />
                        </svg>
                      {/if}
                      {#if mark !== undefined}
                        <img
                          class="icon"
                          src={mark}
                          alt=""
                          loading="lazy"
                          decoding="async"
                          referrerpolicy="no-referrer"
                          onerror={() => (brokenIcons = markFeedIconBroken(brokenIcons, mark))}
                        />
                      {:else}
                        <span class="icon letter" style="--hue: {icon.hue}" aria-hidden="true"
                          >{icon.initial}</span
                        >
                      {/if}
                      <span class="label">{feed.title}</span>
                      {#if reader.countFor(feed.id) > 0}
                        <span class="count">{reader.countFor(feed.id)}</span>
                      {/if}
                    </button>
                    {#if inlinePosts && expandedFeed === feed.id}
                      <ArticleList nested />
                    {/if}
                  </div>
                {/each}
              </div>
            {/if}
          </div>
        </div>
      {/each}
    </div>
  {:else}
  {#each reader.categories as category, index (category.id)}
    {@const pinned = reader.isCategoryPinned(category.label)}
    {@const hiddenCat = reader.isCategoryHidden(category.label)}
    {@const folded = reader.isCategoryCollapsed(category.id)}
    {@const glyph = icons.iconFor(category.label)}
    <div
      class="section"
      data-drag-block
      data-cat-section={category.id}
      data-cat-next={reader.categories[index + 1]?.id ?? null}
      data-drop-section={category.label}
    >
      <div class="group" class:pinned class:has-posts={inlinePosts && expandedFeed === category.id}>
        <button
          class="row group-title"
          class:active={openStreamId === category.id}
          class:unfolded={inlinePosts && expandedFeed === category.id}
          class:pinned
          class:is-hidden={hiddenCat}
          class:drop-into={drop !== null && drop.target === category.label && drop.before === null}
          class:drop-end={drop !== null &&
            drop.target === category.label &&
            drop.before === null &&
            (folded || category.feeds.length === 0)}
          class:drop-cat-before={catDrop !== null && catDrop.before === category.id}
          class:drop-cat-end={catDrop !== null &&
            catDrop.before === null &&
            index === reader.categories.length - 1}
          data-drop-cat={category.label}
          data-drop-cat-row={category.id}
          data-drop-cat-next={reader.categories[index + 1]?.id ?? null}
          data-drop-head={category.label}
          data-drop-head-prev={reader.categories[index - 1]?.label ?? ""}
          data-drop-head-first={category.feeds[0]?.id ?? ""}
          onclick={(event) => clickCategory(category, folded, event)}
          aria-expanded={!folded}
          aria-label={folded ? `Expand ${category.label}` : `Collapse ${category.label}`}
          onpointerenter={() => reader.prefetchStream(category.id)}
          onfocus={() => reader.prefetchStream(category.id)}
          oncontextmenu={(event) => onCategoryContextMenu(event, category)}
          onkeydown={(event) => onCategoryKeydown(event, category)}
          onpointerdown={(event) => onCategoryPointerDown(event, category)}
          onpointermove={onPointerMove}
          onpointerup={cancelPress}
          onpointercancel={cancelPress}
          onpointerleave={cancelPress}
          aria-haspopup="menu"
        >
          <!-- The same caret the sidebar's own control strip uses: one glyph,
               one meaning. Pointing down it will unfold, pointing up it will
               fold — the arrow always describes the click.

               The wrapper is the arrow's hit box and nothing else: it is the
               same 13px wide as the glyph inside it, so the row's spacing does
               not move, and on a phone it carries `.tap44` (see `app.css`),
               which lays a thumb-sized box over the caret. The press is still
               the row's press — the box is inside the button. -->
          <!-- Everything left of the name is the fold's own area: the caret,
               the pin and the category's picture. A press anywhere in it folds
               or unfolds and does nothing else — which is the whole point, since
               a press on this row in a multi-pane layout also opens the
               category's posts, and a thumb aiming for the arrow kept landing in
               it. The name is still the row's press; see `clickCategory`. -->
          <span class="fold-hit" class:tap44={layout.device === "phone"}>
            <svg class="fold" class:up={!folded} viewBox="0 0 24 24" aria-hidden="true">
              <path d="M6 9l6 6 6-6" />
            </svg>
            {#if pinned}
              <svg class="pin" viewBox="0 0 24 24" role="img" aria-label={words.count}>
                <path d={MARKER_PATH} />
              </svg>
            {/if}
            {#if glyph !== null}
              <!-- The category's own picture, at the row's ink: it sits before
                   the name the way a folder's tab sits before its label. -->
              <span class="cat-glyph" aria-hidden="true"><Glyph name={glyph} size={15} /></span>
            {/if}
          </span>
          <span class="label">{category.label}</span>
        </button>
        <button
          class="open"
          onclick={() => {
            if (inlinePosts) void anchorCategory(category);
            else openCategory(category);
          }}
          title={`Open posts in ${category.label}`}
          aria-label={`Open posts in ${category.label}`}
        >
          <span class="count">{reader.countFor(category.id)}</span>
        </button>
        {#if inlinePosts && expandedFeed === category.id}
          <!-- One panel, this category's whole stream: the same nested list a
               feed unfolds, so the four views, the marks and the scroll are the
               ones a feed has. It sits under the heading rather than replacing
               the tree, because the feeds are still how the reader moves on.

               **Inside the group, not after it.** A pinned row is constrained by
               its parent's box: while the posts hung outside `.group`, that box
               ended at the row's own 34px and `position: sticky` had nowhere to
               travel — the heading scrolled away and left the post list's bar
               pinned below an empty strip. -->
          <ArticleList nested />
        {/if}
      </div>

      {#if !folded}
        {#each category.feeds as feed, index (feed.id)}
          <!-- Resolved once for the row: a re-render looks the mark up rather
               than asking the provider again. -->
          {@const icon = iconFor(feed)}
          {@const mark = feedIconImage(icon, brokenIcons)}
          <!-- The row and its posts are one block: a pinned row travels only as
               far as its parent's box, so the parent has to be the row plus the
               list under it, not the row alone. -->
          <div class="feedblock">
          <button
            class="row feed"
            class:active={openStreamId === feed.id}
            class:pinned={reader.isFeedPinned(feed.id)}
            class:unfolded={inlinePosts && expandedFeed === feed.id}
            class:drop-before={drop !== null && drop.target === category.label && drop.before === feed.id}
            class:drop-after={drop !== null &&
              drop.target === category.label &&
              drop.before === null &&
              index === category.feeds.length - 1}
            data-drop-feed={feed.id}
            data-drop-cat={category.label}
            data-drop-next={category.feeds[index + 1]?.id ?? null}
            data-no-drag-scroll
            onclick={() => {
              // The drag ends with a click on whatever the pointer was over.
              if (feedDrag.justDropped()) return;
              if (inlinePosts) void toggleFeed(feed);
              else openFeed(feed);
            }}
            aria-expanded={inlinePosts ? expandedFeed === feed.id : undefined}
            onpointerenter={() => reader.prefetchStream(feed.id)}
            onfocus={() => reader.prefetchStream(feed.id)}
            oncontextmenu={(event) => onFeedContextMenu(event, feed)}
            onkeydown={(event) => onFeedKeydown(event, feed)}
            onpointerdown={(event) => onFeedPointerDown(event, feed)}
            onpointermove={onPointerMove}
            onpointerup={cancelPress}
            onpointercancel={cancelPress}
            onpointerleave={cancelPress}
            aria-haspopup="menu"
            title={feed.title}
          >
            {#if reader.isFeedPinned(feed.id)}
              <svg class="pin" viewBox="0 0 24 24" role="img" aria-label={words.count}>
                <path d={MARKER_PATH} />
              </svg>
            {/if}
            {#if mark !== undefined}
              <img
                class="icon"
                src={mark}
                alt=""
                loading="lazy"
                decoding="async"
                referrerpolicy="no-referrer"
                onerror={() => (brokenIcons = markFeedIconBroken(brokenIcons, mark))}
              />
            {:else}
              <span class="icon letter" style="--hue: {icon.hue}" aria-hidden="true"
                >{icon.initial}</span
              >
            {/if}
            <span class="label">{feed.title}</span>
            {#if reader.countFor(feed.id) > 0}
              <span class="count">{reader.countFor(feed.id)}</span>
            {/if}
          </button>

          {#if inlinePosts && expandedFeed === feed.id}
            <!-- The posts of this feed, in the same list the other modes show:
                 the same four views, the same star and read toggles, and the
                 feed's mark in the bar above them. Nested, so it does not try
                 to be a column with its own scrollbar. -->
            <ArticleList nested />
          {/if}
          </div>
        {/each}
      {/if}
    </div>
  {/each}
  {/if}
  {/if}
  {/if}

  {#if startsHere}
    <!-- The empty library, and the only place the panel explains itself: the
         two ways to get feeds in, and syncing as the upgrade it is rather than
         something to do first. One short block — no wizard, no second flow —
         and it is gone the moment a feed exists. -->
    <div class="start">
      <p class="start-lead"><b>Start reading</b> — Add a feed or import your subscriptions.</p>
      {#if reader.profile?.kind === "local"}
        <p class="start-note">
          Feeds you add here are kept on this device — they are never sent to a server.
        </p>
      {/if}
      <p class="start-note" hidden={!DEMO}>This demo is read-only: adding your own feeds needs the installed app.</p>
      <div class="start-actions">
        <button class="start-add" onclick={startAdding}>+ Add feed</button>
        <label
          class="start-import"
          class:busy={reader.feedBusy}
          for="opml-file"
          title="Import feeds from an OPML file — folders come too"
        >
          {reader.feedBusy ? "Importing…" : "Import OPML"}
        </label>
      </div>
      {#if onconnect}
        <p class="start-sync">
          Want feeds synced across devices?
          <button class="start-connect" onclick={onconnect}>Connect a sync service</button>
        </p>
      {/if}
      {#if opmlNote}
        <p class="start-note" role="status">{opmlNote}</p>
      {/if}
    </div>
  {/if}
  </div>



  <!-- The footer, unless the empty library is introducing itself above: that
       block carries the same two ways in, so drawing both would be the panel
       saying one thing twice. The form still lives here, which is why the gate
       reopens the moment `adding` is set. -->
  <!-- On a phone the footer is the form or nothing: the `+` that opens it is in
       the bar, and an empty footer is 13px of nothing under the counts. -->
  {#if !startsHere && (adding || !phoneSidebar)}
  <div class="add">
    {#if adding}
      <form onsubmit={submitFeed}>
        <label class="visually-hidden" for="feed-url">Feed URLs, one per line</label>
        <textarea
          id="feed-url"
          class="url"
          class:grow={feedLines > 1}
          rows="1"
          placeholder="One feed per line — ⌘/Ctrl+Enter to add"
          bind:value={feedUrl}
          bind:this={feedBox}
          disabled={reader.feedBusy}
          autocomplete="off"
          autocapitalize="off"
          spellcheck="false"
          inputmode="url"
          onkeydown={onFeedKey}
        ></textarea>
        {#if addOwner !== null}
          <p class="add-owner">{addOwner}</p>
        {/if}
        <div class="add-actions">
          <button type="submit" class="submit" disabled={reader.feedBusy}>
            {#if reader.feedProgress}
              Adding {reader.feedProgress.done}/{reader.feedProgress.total}…
            {:else if reader.feedBusy}
              Adding…
            {:else if feedLines > 1}
              Add {feedLines}
            {:else}
              Add
            {/if}
          </button>
          <button type="button" class="cancel" onclick={cancelAdding} disabled={reader.feedBusy}>
            Cancel
          </button>
        </div>
        {#if reader.addFeedError}
          <p class="add-error" role="alert">{reader.addFeedError}</p>
        {/if}
      </form>
    {:else if !phoneSidebar}
      <button class="add-open" onclick={startAdding}>+ Add feed</button>
    {/if}

    <!-- Below the add field, because both are ways in for a feed list. The
         file name keeps its own line so it has room to be read: a name squeezed
         between two buttons would only ever show its first few letters.

         A phone held upright does not draw this block at all (see
         `compressedFooter`): the two file actions are in Settings → Feeds, and
         the name of the file in play is reported there, next to the control that
         chose it. What stays here is `+ Add feed` above — the one that is used.
         Every other shape of window draws exactly what it always drew. -->
    {#if !compressedFooter}
      <div class="opml">
        <div class="opml-row">
          <label
            class="opml-import"
            class:busy={reader.feedBusy}
            for="opml-file"
            title="Import feeds from an OPML file — folders come too"
          >
            <svg class="up" viewBox="0 0 16 16" aria-hidden="true">
              <path d="M8 10.6V2.4" />
              <path d="M4.7 5.7 8 2.4l3.3 3.3" />
              <path d="M2.6 10.9v2.1c0 .4.3.7.7.7h9.4c.4 0 .7-.3.7-.7v-2.1" />
            </svg>
            <span>{reader.feedBusy ? "Importing…" : "Import"}</span>
          </label>
          <button
            class="opml-export"
            onclick={exportOpml}
            disabled={reader.feedBusy || reader.categories.length === 0}
            title="Save every feed and folder as an OPML file"
          >Export</button>
        </div>
        <p class="opml-file" class:none={opmlName === null} title={opmlName ?? "No file chosen"}>
          {opmlName ?? "No file chosen"}
        </p>
        {#if opmlNote}
          <p class="opml-note" role="status">{opmlNote}</p>
        {/if}
      </div>
    {/if}
  </div>
  {/if}

  <!-- A feed unfolded inside this pane is a feed you can no longer see the tree
       through: the way back is a press, and it has to be reachable with the
       thumb without scrolling to find it. It floats over the bottom of the
       tree, above the counts, and it puts the feed's own row back where the eye
       can find it. -->
  {#if phoneSidebar && inlinePosts && expandedFeed !== null}
    <button
      class="unfold-close"
      onclick={collapseInline}
      aria-label="Show the feeds again"
      title="Back to the feeds"
    >
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path d="M4 10l4-4 4 4" />
      </svg>
    </button>
  {/if}

  <!-- The counts are the last row on the screen: under the footer, so opening
       the add form cannot lift them off the bottom edge.
       Locked, there is no row at all. The curtain takes the hidden count away, and
       a strip with nothing left to say still drew its top hairline — a line under
       the tree that looked like a row that had failed to load. Nothing to say now
       means nothing drawn. -->
  {#if statusShown}
  <div class="status" aria-live="polite">
    {#if strip.hiddenCount !== null && strip.hiddenCount > 0}
      <span class="stat">Hidden <b>{strip.hiddenCount}</b></span>
      {#if strip.enforced}
        <span
          class="badge"
          title={strip.authority === "local"
            ? "Filtered on this device"
            : "Filtered by the server"}
        >ENFORCED</span>
      {/if}
    {/if}
    {#if strip.pinnedCount > 0}
      <span class="stat">{words.count} <b>{strip.pinnedCount}</b></span>
    {/if}
  </div>
  {/if}
</nav>

<style>
  .pin {
    flex: 0 0 auto;
    width: 12px;
    height: 12px;
    opacity: 0.9;
  }

  /* The pin is drawn as a stroke, so it takes the theme's colour without
     needing a fill of its own. */
  .pin path {
    fill: none;
    stroke: var(--tone-pinned);
    stroke-width: 2;
    stroke-linejoin: round;
    stroke-linecap: round;
  }

  /* The counts sit on the line under the list and never scroll: it is the
     boundary, and it belongs to the panel rather than to the tree. */
  /* On a phone the counts are the last thing on the screen, flush to the glass:
     nothing is drawn under them, so a gap under them is the app ending early. */
  :global(html[data-device="phone"]) .status {
    margin-top: auto;
    /* Wrapping, not nowrap.
       A row of counts wider than the column cannot be centred: flex clips the
       *start* of an overflowing centred line, so the first count ended up hard
       against the left edge while the last kept its 10px — the row looked
       left-aligned and lopsided at the same time. A second centred line costs
       14px only when the words actually need it. */
    flex-wrap: wrap;
    justify-content: center;
    gap: 2px 8px;
    overflow: hidden;
    font-size: 10.5px;
    line-height: 1.3;
    /* The row clears the home indicator, it does not sit in it.
       It used to spend most of the inset (`safe - 26px`), so the hairline and
       the words landed in the curve at the bottom of the glass — the owner's
       report was that the line "cuts into the curve and looks bad". The inset
       is what the system reserved and has nothing of the app in it, so the whole
       row is lifted by it plus its own 3px: the line then sits on the flat part
       of the screen and the strip below is the one iOS owns. Centred, because a
       row of two counts is not a list and the left edge is not where it
       belongs; the side padding is the same on both sides. */
    padding: 3px 10px calc(var(--safe-bottom) + 3px);
    border-top: 1px solid var(--edge-soft);
  }

  .status {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 2px 10px;
    flex: none;
    margin: 0;
    padding: 5px 12px 4px;
    border-top: 1px solid var(--edge-soft);
    font-size: 11px;
    line-height: 1.35;
    color: var(--text-dim);
  }

  .status:empty {
    display: none;
  }

  .stat b {
    color: var(--text);
    font-weight: 600;
  }

  .badge {
    padding: 1px 6px;
    border-radius: 4px;
    background: var(--hover);
    font-size: 9.5px;
    letter-spacing: 0.06em;
    text-transform: uppercase;
  }

  /* A frame, not a page: the nav itself never scrolls, so nothing can carry the
     add field or the counts off the top of the panel. */
  .sidebar {
    display: flex;
    flex-direction: column;
    /* A long press on a row is the menu, and a callout or a text selection under
       it is the same gesture answering twice: the selection wins on iOS and the
       menu never opens. The tree is a list of controls, not prose. */
    -webkit-user-select: none;
    user-select: none;
    -webkit-touch-callout: none;
    height: 100%;
    overflow: hidden;
    padding: 0;
    background: var(--surface);
    border-right: 1px solid var(--edge);
  }

  /* On a phone the feeds column runs to the glass edge and pays the home
     indicator itself (see `app.css`, ".slot.feeds"): the slot used to stop
     above the band, which left the window's own colour under a footer that
     looked like it had run out of list. */
  /* The column ends at the glass; the counts are the last row on the screen and
     they pay the home indicator themselves (see `.status`). The 42px this used
     to add was a band of nothing under the last thing the column draws. */
  :global(html[data-device="phone"]) .sidebar {
    padding-bottom: 0;
  }

  /* The one scrollable part: the tree. `min-height: 0` is what lets a flex child
     shrink below its content so this actually scrolls instead of pushing the
     footer out. */
  .scroll {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding-bottom: 2px;
    /* The browser's own pan, not the app's.
       A `scrollTop` written from a pointermove is a main-thread scroll: layout
       and repaint on the frame's own thread, with none of WebKit's momentum or
       its 120Hz path. The post list and the article already pan natively; the
       tree was the one surface still panned by hand, which is why it was the one
       that felt choppy on a phone. Carrying a row is the exception, and it holds
       the finger by refusing the browser's pan for as long as it carries
       (`lib/feed-drag.ts`). */
    touch-action: pan-y;
  }

  .section + .section {
    margin-top: 2px;
  }

  /* Counts line up at one right edge across every kind of row: the feed row's
     padding and the category button's padding meet the same 10px inset, so the
     numbers read as one column instead of two, two pixels apart. */
  .row {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    padding: 7px 10px 7px 16px;
    border: 0;
    background: none;
    transition: background-color 120ms ease, box-shadow 120ms ease;
    color: var(--text);
    font: inherit;
    font-size: 13px;
    text-align: left;
    cursor: pointer;
  }

  .row:hover {
    background: var(--hover);
  }

  /* Selected: the accent is the highlight and the hairline around the row, and
     the words keep the ink every other row uses. Accent text on a 16% wash of
     the same hue is the accent drawn on its own glow — and at 12.5px in light
     mode the title was the one thing on the selected row that could not be
     read. The mark is a border and a fill, never the colour of the letters.
     `outline` rather than `box-shadow` so a pinned row, which already wears a
     ring, does not lose it by being selected. */
  .row.active {
    background: var(--accent-soft);
    color: var(--text);
    outline: 1px solid color-mix(in srgb, var(--accent) 45%, transparent);
    outline-offset: -1px;
    border-radius: 5px;
  }

  /* Both marks on one row: the pin's own ring is the stronger claim about what
     this row is, so it keeps the edge, and the selection keeps the fill. */
  .row.pinned.active,
  .feed.pinned.active {
    outline-color: color-mix(in srgb, var(--tone-pinned) 45%, transparent);
  }

  .row.strong .label {
    font-weight: 600;
  }

  /* Buzz: the ⚡ is drawn at the row's ink, not in the accent, because the
     accent on this row means "the section is open", and a bolt that is always
     yellow says the opposite of what the fill says. */
  .bolt {
    display: inline-flex;
    flex: none;
    width: 13px;
    height: 13px;
    margin-left: -1px;
  }

  .bolt svg {
    width: 100%;
    height: 100%;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.6;
    stroke-linejoin: round;
  }

  .row.buzz-toggle[aria-expanded="true"] .bolt {
    color: var(--accent);
    fill: color-mix(in srgb, var(--accent) 22%, transparent);
  }

  .row.buzz-toggle[aria-expanded="true"] .bolt svg {
    fill: color-mix(in srgb, var(--accent) 30%, transparent);
  }

  /* Videos: a play triangle in the row's own ink; the accent marks the open
     list, the same as Buzz's bolt. */
  .video-glyph {
    display: inline-flex;
    flex: none;
    width: 13px;
    height: 13px;
    margin-left: -1px;
  }

  .video-glyph svg {
    width: 100%;
    height: 100%;
    fill: currentColor;
  }

  .row.videos-toggle.active .video-glyph {
    color: var(--accent);
  }

  /* The chevron is its own target at the row's left edge, so the name is free
     to mean "show me this topic" and nothing else. */
  .buzz-topic .group {
    align-items: stretch;
  }

  /* The category's glyph keeps the row's own tone: muted on a resting row, the
     pin's colour when the row is pinned (it is the row's mark, not a second
     claim), and dimmed with the rest of a hidden row. */
  .cat-glyph {
    display: inline-flex;
    align-items: center;
    flex: none;
    margin-right: 6px;
    color: var(--muted);
  }

  .row.group-title:hover .cat-glyph,
  .row.group-title.active .cat-glyph {
    color: var(--text-dim);
  }

  .row.group-title.pinned .cat-glyph {
    color: color-mix(in srgb, var(--tone-pinned, var(--accent)) 70%, var(--muted));
  }

  .row.group-title.is-hidden .cat-glyph {
    opacity: 0.55;
  }

  .buzz-fold {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex: none;
    width: 22px;
    padding: 0;
    border: 0;
    background: none;
    color: var(--muted);
    cursor: pointer;
  }

  .buzz-fold:hover {
    color: var(--text);
  }

  .buzz-fold svg {
    width: 11px;
    height: 11px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.7;
    stroke-linecap: round;
    stroke-linejoin: round;
    transition: transform 120ms ease;
  }

  .buzz-fold.up svg {
    transform: rotate(90deg);
  }

  .buzz-name {
    flex: 1;
    min-width: 0;
    width: auto;
    padding-left: 2px;
    font-size: 12.5px;
  }

  .buzz-topic.on .buzz-name .label {
    font-weight: 600;
  }

  /* A feed under a topic is a step in: smaller, quieter, and indented to the
     same edge the topics' names sit on so the tree reads as one ladder. */
  .buzz-feed {
    padding: 5px 10px 5px 34px;
    font-size: 12px;
    color: var(--text-dim);
  }

  .buzz-feed .label {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .buzz-note {
    margin: 0;
    padding: 3px 10px 5px 34px;
    font-size: 11.5px;
    color: var(--muted);
  }

  /* The feeds carrying a topic, as pictures before it is opened: four at most,
     then a count, because a tenth icon is no longer a recognisable face. They
     overlap by a third so five names read as one cluster rather than a queue. */
  .buzz-icons {
    display: inline-flex;
    align-items: center;
    flex: none;
    margin-left: auto;
    padding-left: 6px;
  }

  .buzz-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 15px;
    height: 15px;
    margin-left: -5px;
    overflow: hidden;
    border-radius: 3px;
    background: var(--surface-raised, var(--surface));
    box-shadow: 0 0 0 1px var(--edge-soft);
    color: var(--text-dim);
    font-size: 7.5px;
    font-weight: 600;
    letter-spacing: -0.02em;
    line-height: 1;
  }

  .buzz-icon:first-child {
    margin-left: 0;
  }

  .buzz-icon img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .buzz-more {
    margin-left: 3px;
    font-size: 10px;
    color: var(--muted);
    font-variant-numeric: tabular-nums;
  }

  /* A topic's count still sits at the same right edge as every other count, so
     the icons borrow the space the label did not need. */
  .buzz-name .count {
    flex: none;
    margin-left: 6px;
  }

  .buzz-remove {
    display: block;
    margin: 2px 10px 6px 34px;
    padding: 4px 0;
    border: 0;
    background: none;
    color: var(--muted);
    font: inherit;
    font-size: 11px;
    text-align: left;
    cursor: pointer;
  }

  .buzz-remove:hover {
    color: var(--text-dim);
  }

  .buzz-remove.asked {
    color: var(--danger, #d06a6a);
    font-weight: 600;
  }

  .buzz-add {
    padding-left: 34px;
    font-size: 12px;
    color: var(--muted);
  }

  .buzz-add .plus {
    margin-left: auto;
    font-size: 13px;
    line-height: 1;
  }

  .buzz-new {
    display: flex;
    flex-direction: column;
    gap: 5px;
    padding: 4px 10px 8px 34px;
  }

  .buzz-input {
    width: 100%;
    padding: 5px 7px;
    border: 1px solid var(--edge-soft);
    border-radius: 4px;
    background: var(--surface);
    color: var(--text);
    font: inherit;
    font-size: 12px;
  }

  .buzz-input:focus {
    outline: none;
    border-color: color-mix(in srgb, var(--accent) 55%, transparent);
  }

  /* A thumb device gets 16px: iOS scales the whole page in for a field under it
     and never scales back out (`app.css` says the same for every other field).
     12px is fine beside a cursor; it is a zoom on a phone. */
  @media (pointer: coarse) {
    .buzz-input {
      font-size: 16px;
    }
  }

  .buzz-actions {
    display: flex;
    gap: 6px;
  }

  .buzz-do {
    padding: 4px 9px;
    border: 1px solid var(--edge-soft);
    border-radius: 4px;
    background: var(--surface);
    color: var(--text);
    font: inherit;
    font-size: 11.5px;
    cursor: pointer;
  }

  .buzz-do.quiet {
    color: var(--muted);
  }

  .buzz-do:disabled {
    opacity: 0.5;
    cursor: default;
  }

  /* The row and the count sit side by side: the row is the fold, the count
     opens the category's posts. Whole-row tap, nothing lost. */
  .group {
    position: relative;
    display: flex;
    align-items: stretch;
  }

  /* A group that holds its own posts: the heading and the count stay on the
     first line and the list takes the next one at full width. `wrap` is what
     lets the list be a child of the same box as the row it belongs to — the box
     a pinned row is allowed to travel in. */
  .group.has-posts {
    flex-wrap: wrap;
  }

  .group.has-posts > :global(.list.nested) {
    flex: 1 1 100%;
    min-width: 0;
  }

  /* A feed row and the posts under it: one box, so the row can pin for exactly
     as long as its own posts are on screen. */
  .feedblock {
    display: block;
  }

  .group-title {
    flex: 1;
    min-width: 0;
    width: auto;
    padding-left: 8px;
    padding-right: 6px;
  }

  /* Categories as tiles: an auto-fill grid sized by the pane, so the same
     categories a row tree lists become thumb-sized targets that wrap. The
     heading and count keep the row's split: the tile opens in place, the
     count opens the posts. */
  .cat-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(100px, 1fr));
    gap: 6px;
    padding: 4px 10px 8px;
  }

  .cat-tile {
    min-width: 0;
  }

  /* An open tile is the card: it spans the grid and its feed rows sit under
     the heading in normal flow. Opening snaps; no custom motion is added. */
  .cat-tile.expanded {
    grid-column: 1 / -1;
  }

  .cat-tile.expanded .group {
    flex-wrap: wrap;
  }

  .cat-card {
    flex: 1 1 100%;
    min-width: 0;
    padding: 2px 0 4px;
  }

  .cat-card :global(.list.nested) {
    min-width: 0;
  }

  .cat-tile .group {
    position: relative;
    align-items: stretch;
    min-height: 34px;
    border: 1px solid var(--edge-soft);
    border-radius: 6px;
    background: var(--surface);
  }

  .cat-tile-main {
    display: flex;
    align-items: center;
    gap: 6px;
    flex: 1 1 auto;
    min-width: 0;
    min-height: 34px;
    padding: 4px 4px 4px 8px;
    border: 0;
    border-radius: 5px 0 0 5px;
    background: none;
    color: var(--text);
    font: inherit;
    font-size: 12px;
    text-align: left;
    cursor: pointer;
  }

  .cat-tile-main:hover {
    background: var(--hover);
  }

  .cat-tile-main .cat-glyph {
    margin-right: 0;
  }

  .cat-tile-main.is-hidden .cat-glyph {
    color: var(--tone-hidden);
  }

  .cat-tile .label {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .group-title .label {
    font-weight: 600;
    text-transform: none;
    /* Indenting an open category is a move, not a jump: the step in and the step
       back take the same 120ms every other small shift in the sidebar takes. */
    transition: padding-left 0.12s ease;
  }

  /* The open category says so in two ways, and the second one survives a glance:
     the row is filled and outlined (`.row.active`), and its name sits a few
     pixels in from the names that are not open. It is the same row whether the
     posts were opened into pane 2 or by a double tap in one-pane — both set the
     stream, and `active` is the stream — so the step in happens exactly when the
     category's posts are the ones on screen. Padding, not a transform: the label
     is the flexed, ellipsised child, so the indent moves the text and leaves the
     row's box, its caret and its count where they were. */
  .row.group-title.active .label {
    padding-left: 5px;
  }

  /* Pinned: the title takes the logo's blue, the row keeps a blue outline, a
     soft outer glow and an underlight along the bottom edge. Three quiet cues
     rather than one loud one, so a pinned row is obvious without shouting.
     A category's outline is drawn on the group, not on its title: the count is
     the title's neighbour rather than part of it, and an outline that stops
     before the number is an outline around the wrong thing. */
  .group.pinned,
  .search-title.pinned,
  .feed.pinned {
    outline: 1px solid color-mix(in srgb, var(--tone-pinned) 45%, transparent);
    outline-offset: -1px;
    border-radius: 5px;
    box-shadow:
      inset 0 -2px 0 color-mix(in srgb, var(--tone-pinned) 60%, transparent),
      0 0 9px color-mix(in srgb, var(--tone-pinned) 18%, transparent);
  }

  .group-title.pinned .label,
  .search-title.pinned .label,
  .feed.pinned .label {
    color: color-mix(in srgb, var(--tone-pinned) 70%, var(--text));
  }

  /* Hidden: red, the same red as the band's hidden control. Only ever visible
     in the revealed/only views, where the point is to show what is hidden. */
  .group-title.is-hidden .label {
    color: var(--tone-hidden);
  }

  .group-title.is-hidden .fold {
    color: var(--tone-hidden);
  }

  .pin {
    flex: 0 0 auto;
    width: 11px;
    height: 11px;
    fill: none;
    transition: fill 160ms ease, stroke 160ms ease, opacity 160ms ease;
    stroke: var(--tone-pinned);
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  .feed.pinned .label {
    color: color-mix(in srgb, var(--tone-pinned) 65%, var(--text-dim));
  }

  /* The control strip's caret, a size up so it reads at a glance in a dense
     tree, and drawn as a stroke rather than a font glyph so it looks the same
     everywhere. Down means a click unfolds, up means a click folds. */
  .fold {
    flex: none;
    width: 13px;
    height: 13px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.8;
    stroke-linecap: round;
    stroke-linejoin: round;
    color: var(--muted);
    transition: transform 0.15s ease;
  }

  .fold.up {
    transform: rotate(180deg);
  }

  /* The caret's hit box, and only that: a flex item the size of the glyph, so
     the row's gap and its own height are exactly what they were. On a phone the
     box inside it grows to 44px wide, and vertically only as far as the row —
     7px of padding, a 16px line and 7px again. The next row up is a different
     category, so a box that crossed that seam would fold the wrong one. */
  .fold-hit {
    display: inline-flex;
    flex: none;
    align-items: center;
    /* The pin and the picture live in here now, so the row's own gap has to be
       repeated inside: the row still spaces the fold's area from the name. */
    gap: 8px;
    /* A little wider than the glyph, because the point of the area is that a
       thumb does not have to find a 13px arrow. */
    padding: 0 2px 0 1px;
    margin: 0 -2px 0 -1px;
  }

  :global(html[data-device="phone"]) .fold-hit.tap44 {
    --tap44-h: 30px;
  }

  @media (prefers-reduced-motion: reduce) {
    .fold {
      transition: none;
    }
  }

  /* The count is its own target: the row folds, the number opens the category's
     posts, so folding takes the whole row without losing the other action. */
  .open {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    flex: none;
    min-width: 34px;
    padding: 0 10px 0 4px;
    border: 0;
    background: none;
    color: var(--muted);
    font: inherit;
    cursor: pointer;
  }

  .open:hover {
    color: var(--text);
    background: var(--hover);
  }

  .open:active {
    transform: scale(0.95);
  }

  .open .count {
    font-size: 11px;
    font-variant-numeric: tabular-nums;
  }

  /* Where the feed will land. A line above the row, not a gap: the row keeps its
     height so nothing under the pointer moves while the pointer is over it. */
  .feed.drop-before::before {
    content: "";
    position: absolute;
    left: 8px;
    right: 8px;
    top: -1px;
    height: 2px;
    border-radius: 1px;
    background: var(--accent);
  }

  /* The end of a folder: the line goes under the row that would become its
     last, because the slot itself has no row of its own to sit on. */
  .feed.drop-after::after {
    content: "";
    position: absolute;
    left: 8px;
    right: 8px;
    bottom: -1px;
    height: 2px;
    border-radius: 1px;
    background: var(--accent);
  }

  /* Same idea when the folder is folded or empty and draws no rows: its title
     says where the feed would go. */
  .group-title.drop-end::after {
    content: "";
    position: absolute;
    left: 6px;
    right: 6px;
    bottom: -1px;
    height: 2px;
    border-radius: 1px;
    background: var(--accent);
  }

  /* Where the dragged category will land: the same bar the feed rows use, on
     the folder title. The row keeps its height, so nothing shifts under the
     pointer while it is over a target. */
  .group-title.drop-cat-before::before {
    content: "";
    position: absolute;
    left: 6px;
    right: 6px;
    top: -1px;
    height: 2px;
    border-radius: 1px;
    background: var(--accent);
  }

  /* The last slot has no row below it to light up, so the end of the list says
     it itself — otherwise the only drop in the sidebar with no feedback would be
     the one that puts a category last. */
  .group-title.drop-cat-end::after {
    content: "";
    position: absolute;
    left: 6px;
    right: 6px;
    bottom: -1px;
    height: 2px;
    border-radius: 1px;
    background: var(--accent);
  }

  /* Dropped on the category itself: the end of that category's list. */
  .group-title.drop-into {
    box-shadow: inset 0 0 0 1px var(--accent);
    border-radius: 5px;
  }

  /* Feed rows take the server's indent on top of a small base inset. The base
     used to be 34px — a full caret column's width — which pushed the first
     child's icon 46px into a 250px sidebar and its name to ~70px, so the tree
     read as though it started in the middle of the panel. Children now begin
     near the edge (8px + the extension's indent) and are told apart from their
     category by size, weight and colour rather than by a deep column. Category
     rows still take no indent: that is the hierarchy the indent expresses. */
  /* **The opened row pins, above its own posts.**
     It used to pin and was taken out: at the time the post list's bar also
     pinned, one row down (`--feed-row-h`), and the owner read the pair as two
     bands with rows passing above and below. The bar stayed and the row went.
     He has since said the opposite — he wants the row he opened to stay at the
     top with the list's bar under it — so the row is back, and the bar's offset
     now measures from the row rather than from the top of the tree. Two pinned
     things, one above the other, in the order they were opened.
     Only on a phone: in the three-pane window the posts are their own column and
     nothing inside the tree scrolls under a row. */
  :global(html[data-device="phone"]) .feed.unfolded,
  :global(html[data-device="phone"]) .group-title.unfolded {
    position: sticky;
    top: 0;
    z-index: 3;
    /* Opaque, because the posts scroll under it: a row with no fill shows the
       list through its own letters. */
    background: var(--surface-solid);
    box-shadow: 0 1px 0 var(--edge-soft);
  }

  /* The count is a separate button beside a category's title, so it sticks and
     fills alongside it; otherwise the column shows the posts scrolling under. */
  :global(html[data-device="phone"]) .group-title.unfolded + .open {
    position: sticky;
    top: 0;
    z-index: 3;
    background: var(--surface-solid);
    box-shadow: 0 1px 0 var(--edge-soft);
  }

  /* Selected keeps its wash, made opaque over the solid row. */
  :global(html[data-device="phone"]) .feed.unfolded.active,
  :global(html[data-device="phone"]) .group-title.unfolded.active,
  :global(html[data-device="phone"]) .group-title.active.unfolded + .open {
    background: color-mix(in srgb, var(--accent) 16%, var(--surface-solid));
  }

  .feed {
    /* The drop line is drawn against the row's own box, so the row has to be
       the containing block for it. */
    position: relative;
    padding-left: calc(8px + var(--feed-indent, 12px));
    font-size: 12.5px;
    color: var(--text-dim);
  }

  /* Selected, a feed keeps the ink of every other row and is marked by the
     highlight its title wears — never by turning the letters the accent. */
  .feed.active {
    color: var(--text);
  }

  .feed.unfolded,
  /* A category whose posts are unfolded reads the same way, for the same
     reason: the heading is what the posts are, so it carries the ink. */
  .group-title.unfolded {
    color: var(--text);
    font-weight: 600;
  }

  /* Posts under an open feed, in the one-panel layout. Indented to the same
     column as the feed's name so the nesting is legible without the feed's icon
     column being repeated, and quiet enough that the feeds below still read as
     the list's spine. */
  .label {
    flex: 1;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* Search sits at the top of the sidebar, above the hidden/pinned band: it
     filters the whole tree below it, band included, so it belongs first. One quiet field — the magnifier and
     the mode mark live inside it, so there is no button beside the input. */
  /* The row the field lives in. On a phone it also holds the day / night switch,
     which is why the field is narrower there: the switch takes its 30px out of
     the same margin the field used to fill. */
  .findrow {
    display: flex;
    flex: none;
    align-items: center;
    gap: 6px;
    margin: 6px 12px 3px;
  }

  .findrow > :global(.find) {
    flex: 1 1 auto;
    min-width: 0;
  }

  .find {
    display: flex;
    flex: none;
    align-items: center;
    gap: 6px;
    margin: 0;
    padding: 0 6px 0 9px;
    height: 28px;
    border: 1px solid var(--border-soft);
    border-radius: 9px;
    background: var(--bg);
    transition:
      border-color 120ms ease,
      box-shadow 120ms ease;
  }

  .find:hover {
    border-color: var(--border);
  }

  /* Rows or tiles for the category list. A compact mark beside the field — the
     glyph is the view currently showing (pressed = tiles), and the label/title
     state where the press goes. */
  .category-view {
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 26px;
    height: 26px;
    padding: 0;
    border: 0;
    border-radius: 6px;
    background: none;
    color: var(--muted);
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
  }

  .category-view:hover {
    color: var(--text);
    background: var(--hover);
  }

  .category-view[aria-pressed="true"] {
    color: var(--accent-text);
    background: var(--accent-soft);
  }

  .category-view:active {
    transform: scale(0.95);
  }

  .category-view svg {
    width: 14px;
    height: 14px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.6;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  .find:focus-within {
    border-color: color-mix(in srgb, var(--accent) 55%, transparent);
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 13%, transparent);
  }

  .glass {
    flex: 0 0 auto;
    width: 13px;
    height: 13px;
    fill: none;
    stroke: var(--muted);
    stroke-width: 1.6;
    stroke-linecap: round;
    transition: stroke 120ms ease;
  }

  .find:focus-within .glass {
    stroke: var(--accent);
  }

  .find-input {
    flex: 1 1 auto;
    min-width: 0;
    height: 100%;
    padding: 0;
    border: 0;
    background: none;
    color: var(--text);
    font: inherit;
    font-size: 12.5px;
    outline: none;
    appearance: none;
  }

  .find-input::placeholder {
    color: var(--muted);
  }

  /* The browser's own clear affordance is a grey blob at a different size in
     every engine; the field draws its own. */
  .find-input::-webkit-search-cancel-button,
  .find-input::-webkit-search-decoration {
    appearance: none;
    display: none;
  }

  .find-clear,
  .find-deep {
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 18px;
    height: 18px;
    padding: 0;
    border: 0;
    border-radius: 5px;
    background: none;
    color: var(--muted);
    font: inherit;
    line-height: 1;
    cursor: pointer;
  }

  .find-clear {
    font-size: 14px;
  }

  .find-clear:hover,
  .find-deep:hover {
    color: var(--text);
    background: var(--hover);
  }

  .find-deep:active {
    transform: scale(0.95);
  }

  /* Quiet until wanted: the mode mark is dim in an idle field and states itself
     only when it is on. */
  .find-deep {
    font-size: 11.5px;
    opacity: 0.5;
  }

  .find:hover .find-deep,
  .find:focus-within .find-deep {
    opacity: 0.8;
  }

  .find-deep.on {
    opacity: 1;
    color: var(--accent-text);
    background: var(--accent-soft);
  }

  /* A phone's search field is the size of a thumb, not of a mouse pointer.
     28px with three 18px marks inside it is a field you hit by luck, so it grows
     on a phone — but it grew to 44, which is a toolbar's height spent on a field
     that is usually not being typed in, and on a short list it was the biggest
     thing in the column. 38 with 30px marks is still a thumb's target (the hit
     boxes in `app.css` are unchanged and still 40 wide by 40 tall), and it
     hands 6px back to the tree. Desktop keeps 28 and 18. */
  /* ...and 38 was still a toolbar: the field is narrower than it was (the day /
     night switch takes the rest of the row) and shorter, because a field that is
     not being typed in is a place to tap, not a bar to fill. The hit boxes in
     `app.css` follow it down. */
  :global(html[data-device="phone"]) .find {
    height: 30px;
    gap: 3px;
    margin: 0;
    padding: 0 3px 0 8px;
    border-radius: 9px;
  }

  :global(html[data-device="phone"]) .findrow {
    gap: 6px;
    margin: 6px 8px 3px;
  }

  :global(html[data-device="phone"]) .category-view {
    width: 30px;
    height: 30px;
    border-radius: 7px;
  }

  :global(html[data-device="phone"]) .category-view svg {
    width: 16px;
    height: 16px;
  }

  :global(html[data-device="phone"]) .find-input {
    /* 16 is the size iOS refuses to zoom the page for; 13.5 magnified the whole
       app when the search box took focus and never scaled back. */
    font-size: 16px;
  }

  /* The same floor for a thumb device that is not a phone — a tablet is coarse
     too, and its `.find-input` would otherwise be the 12.5px a cursor gets. */
  @media (pointer: coarse) {
    .find-input {
      font-size: 16px;
    }
  }

  :global(html[data-device="phone"]) .glass {
    width: 14px;
    height: 14px;
  }

  :global(html[data-device="phone"]) .find-clear,
  :global(html[data-device="phone"]) .find-deep {
    width: 30px;
    height: 30px;
    border-radius: 7px;
    font-size: 13.5px;
  }

  :global(html[data-device="phone"]) .find-deep {
    opacity: 0.75;
  }

  :global(html[data-device="phone"]) .find-deep svg {
    width: 18px;
    height: 18px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.7;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  /* The pin in the locked phone row: the band's own control at the field's
     height. It keeps the band's tone, so "Active"/"Only" still read at a glance
     and "Hidden" still looks switched off. Only drawn on a phone (the band keeps
     its pin everywhere else), so no device query is needed here. */
  .find-pin {
    --tone: var(--tone-pinned, var(--accent));
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 30px;
    height: 30px;
    padding: 0;
    border: 0;
    border-radius: 7px;
    background: none;
    color: var(--muted);
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
  }

  .find-pin.on {
    background: color-mix(in srgb, var(--tone) 11%, transparent);
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--tone) 32%, transparent);
    color: var(--tone);
  }

  .find-pin.only {
    --tone: color-mix(in srgb, var(--tone-pinned, var(--accent)) 68%, #fff);
  }

  .find-pin:active {
    transform: scale(0.95);
  }

  .find-pin svg {
    width: 16px;
    height: 16px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.8;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  /* The portrait mark is the same quiet control as the paragraph mark, with a
     glyph instead of a character: it inherits the size, the dimming and the
     "on" state, and only the drawing belongs to it. */
  .find-person svg {
    width: 13px;
    height: 13px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.9;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  /* A subscribed name with no feed behind it states the fact instead of
     offering a press that would do nothing. */
  .hit:disabled {
    cursor: default;
    opacity: 0.65;
  }

  .find-note {
    margin: 0;
    padding: 0 16px 6px;
    font-size: 10.5px;
    color: var(--muted);
  }

  .hit .why {
    flex: 0 1 auto;
    max-width: 45%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 10.5px;
    color: var(--muted);
  }

  /* A matched post is a row of its own under the feed that holds it: stepped in
     like a child row, two lines tall — the post, and the line the query landed
     on, so the row says why it is here. */
  .hit-post {
    align-items: flex-start;
    flex-wrap: wrap;
    padding-left: 26px;
    row-gap: 2px;
  }

  .hit-post .label {
    flex: 1 1 100%;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 12.5px;
  }

  .hit-post .why {
    flex: 1 1 100%;
    max-width: 100%;
    font-size: 10.5px;
    color: var(--muted);
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    white-space: normal;
    overflow: hidden;
  }

  /* The result heading opens the category's posts, so it is a control now: it
     keeps the label's quiet look and gets the pointer a button has. */
  .search-title {
    cursor: pointer;
    padding-right: 12px;
  }

  .search-title .why {
    flex: 0 0 auto;
    font-size: 10px;
    color: var(--muted);
  }

  /* The rail: the band, and on a phone the day / night switch beside it.
     `contents` on a window means the wrapper makes no box at all — the band's
     own margins and the sidebar's stacking are the ones it always had — and a
     phone turns it into the one row the two controls then share. */
  .rail {
    display: contents;
  }

  /* The band is the rail's only child now that the day / night switch lives in
     the title bar, so the rail carries no padding of its own: any it kept became
     a stripe of nothing on one side, and the band sat left of the search field
     above it instead of under it. Both states wear the same 8px the field wears,
     so the column reads straight and folding the band cannot move its handle. */
  :global(html[data-device="phone"]) .rail {
    display: flex;
    align-items: stretch;
    gap: 4px;
  }

  /* A thumb's target, drawn around a 20px glyph: the switch keeps its size and
     its place, and the box a finger lands in grows to the band's own height. */
  :global(html[data-device="phone"]) .rail > :global(.mode) {
    align-self: center;
    width: 34px;
    height: 34px;
    margin-bottom: 6px;
  }

  .count {
    font-size: 11px;
    font-variant-numeric: tabular-nums;
    /* The trim's own job: the quiet mark at the end of a row. It was a setting
       nothing but the read toggle ever read, so the tone the theme exposes for
       exactly this sat unused while every number on the panel was the same grey
       as the label it followed. */
    color: var(--tone-trim);
  }

  /* The empty library. It takes the footer's place rather than sitting beside
     it, so the panel offers each way in once: one lead line naming both, the
     two controls, then the sync offer underneath as an upgrade. Sized to be
     read at a glance in a phone's drawer — three short parts, no headings. */
  .start {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 12px 14px 12px 16px;
  }

  .start-lead {
    margin: 0;
    font-size: 12.5px;
    line-height: 1.45;
    color: var(--text-dim);
  }

  .start-lead b {
    color: var(--text);
    font-weight: 600;
  }

  .start-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .start-add,
  .start-import {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: 28px;
    padding: 0 11px;
    border: 1px solid var(--border-soft);
    border-radius: 7px;
    background: none;
    color: var(--text);
    font: inherit;
    font-size: 12px;
    cursor: pointer;
    transition:
      color 120ms ease,
      background 120ms ease,
      border-color 120ms ease;
  }

  .start-import {
    color: var(--text-dim);
  }

  .start-add:hover,
  .start-import:hover {
    color: var(--text);
    background: var(--hover);
    border-color: var(--border);
  }

  .start-import.busy {
    opacity: 0.55;
    cursor: default;
  }

  /* A thumb would rather have two more pixels than a tighter line, and the
     block has the height to spare in a drawer. */
  :global(html[data-device="phone"]) .start-add,
  :global(html[data-device="phone"]) .start-import {
    height: 32px;
  }

  .start-sync {
    margin: 0;
    font-size: 11.5px;
    line-height: 1.45;
    color: var(--muted);
  }

  /* A link drawn as a link, inside the sentence that makes it an offer: the
     account panel's own connect card is what it opens. The padding is for a
     thumb and the negative margin gives the paragraph its line spacing back, so
     the target grows without the words moving. */
  .start-connect {
    padding: 3px 0;
    margin: -3px 0;
    border: 0;
    background: none;
    color: var(--text-dim);
    font: inherit;
    font-size: inherit;
    text-decoration: underline;
    text-underline-offset: 2px;
    cursor: pointer;
  }

  .start-connect:hover {
    color: var(--text);
  }

  .start-note {
    margin: 0;
    font-size: 11px;
    line-height: 1.35;
    color: var(--text-dim);
  }

  .add {
    flex: none;
    padding: 5px 12px 8px;
  }

  /* Floating, not a row: it belongs to the unfolded feed, and a row would take
     pixels from the list it is there to leave. */
  .unfold-close {
    position: absolute;
    right: 10px;
    bottom: calc(30px + var(--safe-bottom));
    z-index: 30;
    display: grid;
    place-items: center;
    width: 40px;
    height: 40px;
    padding: 0;
    border: 1px solid var(--border);
    border-radius: 50%;
    background: var(--surface);
    color: var(--text-dim);
    box-shadow: 0 6px 18px rgb(0 0 0 / 0.35);
  }

  .unfold-close svg {
    width: 18px;
    height: 18px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.6;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  /* A phone has no room for a footer form: the keyboard covers the bottom of the
     screen, so the Add button was the first thing to go. The form is a sheet
     over the top of the column instead — where the `+` was pressed, over the
     search field, clear of the keyboard — and the tree keeps its own scroll
     underneath. */
  :global(html[data-device="phone"]) .sidebar {
    position: relative;
    /* The column's glass is the pane's (see `app.css`, ".slot.feeds"): a second
       opaque fill here would sit on top of the material and hide it. */
    background: none;
  }

  :global(html[data-device="phone"]) .add {
    position: absolute;
    z-index: 40;
    top: 6px;
    left: 6px;
    right: 6px;
    padding: 8px;
    border: 1px solid var(--border);
    border-radius: 12px;
    background: var(--surface);
    box-shadow: 0 14px 34px rgb(0 0 0 / 0.45);
  }

  /* One feed per line means three lines are visible, so a list of feeds is a
     list and not a single line that scrolls sideways. */
  :global(html[data-device="phone"]) .add .url {
    min-height: 64px;
  }

  .add-open {
    width: 100%;
    padding: 5px 8px;
    border: 1px dashed var(--border);
    border-radius: 7px;
    background: none;
    color: var(--text-dim);
    font: inherit;
    font-size: 12px;
    text-align: left;
    cursor: pointer;
  }

  .add-open:hover {
    background: var(--hover);
    color: var(--text);
  }

  .add-open:active {
    transform: scale(0.97);
  }

  /* One line by default; the height is set from the content by `fitFeedBox`,
     so the box grows with a pasted list and never leaves a blank row behind. */
  .url {
    display: block;
    width: 100%;
    min-height: 30px;
    padding: 6px 8px;
    border: 1px solid var(--border);
    border-radius: 7px;
    background: var(--bg);
    color: var(--text);
    font: inherit;
    font-size: 12px;
    line-height: 16px;
    resize: none;
    overflow-y: auto;
  }

  /* The add-a-feed box is the field the reader types a URL into, so it is the
     one that magnifies the app on iOS at 12px. A thumb device gets 16 and a
     line-height that keeps a pasted list readable. After the size it overrides,
     on purpose: same specificity, so the later rule wins. */
  @media (pointer: coarse) {
    .url {
      font-size: 16px;
      line-height: 1.35;
    }
  }

  .url.grow {
    /* A list is being built: two lines, before the height is set from the
       line count. */
    min-height: 46px;
  }

  .url:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }

  .url:disabled {
    opacity: 0.6;
  }

  .add-actions {
    display: flex;
    gap: 6px;
    margin-top: 6px;
  }

  .submit,
  .cancel {
    padding: 5px 10px;
    border: 1px solid var(--border);
    border-radius: 7px;
    background: none;
    color: var(--text-dim);
    font: inherit;
    font-size: 11.5px;
    cursor: pointer;
  }

  .submit:hover:not(:disabled),
  .cancel:hover:not(:disabled) {
    background: var(--hover);
    color: var(--text);
  }

  .submit:disabled,
  .cancel:disabled {
    opacity: 0.5;
    cursor: default;
  }

  /* Whose library a new feed lands in: stated under the field, quiet, before the
     press — the add form is the one place a feed changes hands. */
  .add-owner {
    margin: 6px 0 0;
    font-size: 11.5px;
    line-height: 1.4;
    color: var(--text-dim);
    overflow-wrap: anywhere;
  }

  .add-error {
    margin: 6px 0 0;
    font-size: 11.5px;
    line-height: 1.4;
    color: #d9534f;
    overflow-wrap: anywhere;
  }

  .visually-hidden {
    position: absolute;
    width: 1px;
    height: 1px;
    margin: -1px;
    padding: 0;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  /* Feed icons: cached image when FreshRSS has one, deterministic letter tile
     otherwise, so no row is ever a broken image. */
  .icon {
    flex: 0 0 16px;
    width: 16px;
    height: 16px;
    border-radius: 4px;
    object-fit: contain;
  }

  .icon.letter {
    display: grid;
    place-items: center;
    font-size: 9px;
    font-weight: 700;
    line-height: 1;
    background: hsl(var(--hue) 32% 26%);
    color: hsl(var(--hue) 45% 82%);
  }

  /* OPML sits under the add field as a second way in for a feed list. Both
     controls are the same quiet weight as "+ Add feed" above them. */
  .opml {
    margin-top: 4px;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .opml-row {
    display: flex;
    gap: 6px;
  }

  .opml-import,
  .opml-export {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 5px;
    height: 24px;
    padding: 0 9px;
    border: 1px solid var(--border-soft);
    border-radius: 7px;
    background: none;
    color: var(--text-dim);
    font: inherit;
    font-size: 11.5px;
    cursor: pointer;
    transition:
      color 120ms ease,
      background 120ms ease,
      border-color 120ms ease;
  }

  .opml-import {
    flex: 1;
  }

  .opml-import:hover,
  .opml-export:hover:not(:disabled) {
    color: var(--text);
    background: var(--hover);
    border-color: var(--border);
  }

  .opml-export:active:not(:disabled) {
    transform: scale(0.97);
  }

  .opml-import.busy,
  .opml-export:disabled {
    opacity: 0.55;
    cursor: default;
  }

  /* The file input is nobody's visible business: the labels in the footer and
     in the empty library are the controls, and the browser's own chrome would
     break the row. One input, two labels, one dialog. */
  .opml-input {
    position: absolute;
    width: 1px;
    height: 1px;
    opacity: 0;
    pointer-events: none;
  }

  .opml-import .up {
    flex: none;
    width: 12px;
    height: 12px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.5;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  /* The name of the file in play, on a line of its own so it has room: clipped
     with an ellipsis rather than wrapped, and dimmed to a hint when empty. */
  .opml-file {
    margin: 0;
    padding: 0 2px;
    font-size: 10.5px;
    line-height: 1.3;
    color: var(--text-dim);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .opml-file.none {
    color: var(--muted);
    opacity: 0.75;
  }

  .opml-note {
    margin: 0;
    padding: 0 2px;
    font-size: 10.5px;
    line-height: 1.35;
    color: var(--text-dim);
  }
</style>
