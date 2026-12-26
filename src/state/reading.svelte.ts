/**
 * How reading behaves, as opposed to how it looks.
 *
 * Advance-on-scroll is on by default because it was asked for, but a fast
 * trackpad can run through a short feed in seconds, so it is one click to turn
 * off — and turning it off keeps the ↑/↓ buttons and Space-at-end working.
 */

import {
  READ_FILTER_DEFAULT,
  STAR_FILTER_DEFAULT,
  isReadFilter,
  isStarFilter,
  type ArticleFilter,
  type ReadFilter,
  type StarFilter,
} from "../lib/article-filter";
import {
  CARD_SIZE_DEFAULT,
  CATEGORY_VIEW_DEFAULT,
  CURVE_DEFAULT,
  CURVE_PILL_WAS,
  FLUSH_THUMB_DEFAULT,
  clampCurve,
  GRID_COLUMNS_DEFAULT,
  isCardSize,
  isCategoryView,
  isGridColumns,
  isListView,
  isRowEnd,
  LIST_VIEW_DEFAULT,
  ROW_END_DEFAULT,
  TURN_DEFAULT,
  isTurnEdge,
  isTurnSide,
  type RowEnd,
  type TurnEdge,
  type TurnSide,
  type CardSize,
  type CategoryView,
  type GridColumns,
  type ListView,
} from "../lib/list-view";
import { clampDwellSeconds, DWELL_SECONDS_DEFAULT } from "../lib/dwell";
import {
  ALIGN_INITIAL,
  ARTICLE_IMAGE_INITIAL,
  LEADING_INITIAL,
  ROW_SCALE,
  TEXT_SCALE,
  STEP_INITIAL,
  THUMB_SCALE,
  IMAGE_SCALE,
  FLIP_EDGE,
  clampFlipEdge,
  THUMB_SIDE_INITIAL,
  clampScale,
  isLeading,
  isStepPercent,
  isTextAlign,
  isThumbSide,
  stepScale,
  type Leading,
  type StepPercent,
  type TextAlign,
  type ThumbSide,
} from "../lib/reading-layout";
import { clampEffort, EFFORT_DEFAULT } from "../lib/scroll-advance";
import { EXTRACT_DEFAULT } from "../lib/extract";
import { readSettings, writeSettings } from "../lib/settings-scope";

/**
 * The base of the reading key; an account's copy is `base:<slug>`.
 *
 * One blob for every reading choice, which is why it is scoped as a unit: a second
 * login must not open with the first one's text scale, list view or mark-read mode.
 * The bare key is the pre-accounting one, read before sign-in and adopted by the
 * first account.
 */
const STORAGE_KEY = "hardlyreader.reading.v1";

/** How read state is decided: by you, or by a clock while the post is open. */
export type MarkReadMode = "manual" | "auto";

/** Both options, and nothing else: a corrupt value falls back to manual. */
export function isMarkReadMode(value: unknown): value is MarkReadMode {
  return value === "manual" || value === "auto";
}

/** Where the article's own bar sits: over the words, or under the thumb. */
export type ArticleBarSide = "top" | "bottom";

/** Both answers, and nothing else: a corrupt value falls back to the bottom. */
export function isArticleBarSide(value: unknown): value is ArticleBarSide {
  return value === "top" || value === "bottom";
}

class ReadingState {
  advanceOnScroll = $state(true);

  /**
   * The article's bar — text size, star, read, the arrows — starts at the
   * bottom of the article, where a thumb is. It holds eleven controls on a
   * phone, and at the top of the pane they sit in the furthest corner a hand
   * can reach. Flipping it back to the top is one press, on the bar itself.
   */
  articleBar = $state<ArticleBarSide>("bottom");

  /**
   * Which posts the list shows, everywhere.
   *
   * Unread on the read half, nothing on the star half: a reader opens on what
   * is new, which is what the owner asked for, and the empty unread list says so
   * and offers the read half in one press. Each half is its own pair of buttons
   * in the posts bar — unread/read, starred/not starred — with neither pressed
   * meaning every post, so one press never disturbs the other.
   */
  readFilter = $state<ReadFilter>(READ_FILTER_DEFAULT);
  starFilter = $state<StarFilter>(STAR_FILTER_DEFAULT);

  /**
   * Whether the posts column reads oldest-first instead of newest-first.
   *
   * Off by default: a stream opens on what is new, and the toggle reverses the
   * loaded list without asking the server for a different one — the same
   * cached stream and the same place in it.
   */
  reverseOrder = $state(false);

  /**
   * The shape of the posts column: regular rows, one-line list, cards or grid.
   *
   * Global and device-local like the rest of reading, because it is how you
   * read, not a property of a feed. `regular` is the default, so the column
   * looks the way it always did until it is told otherwise.
   */
  listView = $state<ListView>(LIST_VIEW_DEFAULT);

  /** Pane 1's category block as ordinary rows or as tiles. */
  categoryView = $state<CategoryView>(CATEGORY_VIEW_DEFAULT);

  /**
   * Whether a tapped row is read in the posts column itself.
   *
   * Off by default: the column is a list, and a tap that swaps it for a page is
   * not what a list is for unless you ask. On, the article takes the column
   * (and the article column beside it) and the toolbar's back button returns
   * the list — reading without leaving the list's place in the frame.
   */
  readInPane = $state(false);

  /**
   * How a regular row's end is shaped: `half` turns the bottom corners and runs
   * the accent along the foot, `pill` is both right-hand corners as they were.
   * Device-local like every other reading setting, and reversible so the look
   * that shipped before this existed is never lost.
   */
  rowsEnd = $state<RowEnd>(ROW_END_DEFAULT);

  /**
   * How far each shape's end turns, in pixels — the pill's right-hand corners and
   * the foot's bottom ones. Kept apart because they are two shapes, not one
   * setting with two names, and stored with the rest of the reading preferences
   * so a chosen curve is there next time.
   */
  curvePill = $state(CURVE_DEFAULT.pill);
  curveHalf = $state(CURVE_DEFAULT.half);

  /**
   * Which way those turns face.
   *
   * The pill turns a side, the foot turns an edge, and both only ever went one way. Kept apart for
   * the same reason the radii are: a reader who hangs their accent on the left has no reason for
   * their foot to move to the top, and the two shapes are two shapes.
   */
  turnSide = $state<TurnSide>(TURN_DEFAULT.side);
  turnEdge = $state<TurnEdge>(TURN_DEFAULT.edge);

  /** Which side the pill turns, and which edge the foot turns. */
  setTurnSide(side: TurnSide): void {
    if (this.turnSide === side) return;
    this.turnSide = side;
    this.save();
  }

  setTurnEdge(edge: TurnEdge): void {
    if (this.turnEdge === edge) return;
    this.turnEdge = edge;
    this.save();
  }

  /** The picture fills the row's corner in the footed shape, or sits inside it. */
  flushThumb = $state(FLUSH_THUMB_DEFAULT);

  /** Tiles per row in the grid; `auto` is the grid's own judgement. */
  gridColumns = $state<GridColumns>(GRID_COLUMNS_DEFAULT);

  /** How tall a card's picture is. `auto` is the height cards always had. */
  cardSize = $state<CardSize>(CARD_SIZE_DEFAULT);

  /**
   * Whether a post is marked read without being asked.
   *
   * Manual is the default: opening a post is not
   * reading it, and a post flipped past should still be there when he comes
   * back. The automatic option stays, because it is a real preference — just
   * not the one to start with.
   */
  autoMarkRead = $state(false);

  /**
   * How long a post must stay open before it counts as read, in seconds.
   *
   * A setting rather than a constant because reading speed is personal: three
   * seconds suits skimming headlines, longer suits prose. It only matters while
   * the ⏱ button is on.
   */
  autoMarkSeconds = $state(DWELL_SECONDS_DEFAULT);

  /**
   * How much wheel travel it takes to leave a post, as a multiplier.
   *
   * 1 keeps the tuned default; below makes posts easier to leave, above holds
   * you in one longer. Both directions scale together.
   */
  scrollEffort = $state(EFFORT_DEFAULT);

  /**
   * Whether the next post comes into view at the end of a pull.
   *
   * On: the last stretch of the pull slides the open post away and shows the
   * next one's feed and headline behind it, so the switch is decided by what is
   * coming rather than by a line filling alone. Off, letting go simply loads the
   * next post with no fanfare. The owner asked for the reveal to happen, so it
   * is the default; the switch is still there for the quiet reading.
   *
   * Saved as `revealNext`, not as `apexPeek`: the old key was written by an
   * earlier default that was off, and reading it back would keep every existing
   * install quiet for ever. The old key is not read at all.
   */
  apexPeek = $state(true);

  /**
   * Text size in the article, as a multiple of the tuned size.
   *
   * Global and device-local: one setting for every feed, category and post.
   * Per-post sizing would need a decision per post and would make the A−/A+
   * buttons mean something different depending on what is open.
   */
  textScale = $state(TEXT_SCALE.initial);

  /** List rows: title, preview and thumbnail scale together. */
  rowScale = $state(ROW_SCALE.initial);

  /** Line spacing in articles. */
  leading = $state<Leading>(LEADING_INITIAL);

  /** Which way article text hangs. */
  textAlign = $state<TextAlign>(ALIGN_INITIAL);

  /**
   * The picture's own size, multiplied on top of the row scale.
   *
   * Independent of the row because "bigger picture" and "bigger text" are
   * different asks; it rides the row scale so rows still stay in proportion.
   */
  thumbScale = $state(THUMB_SCALE.initial);

  /**
   * Pictures in the article, against the automatic fit. Saved with the rest of
   * the reading settings: it is how this reader likes to read, not a property of
   * one post, so it holds from article to article and across runs.
   */
  imageScale = $state(IMAGE_SCALE.initial);

  /** Left, right, or off. Off is not the same as "no picture": feeds decide that. */
  thumbSide = $state<ThumbSide>(THUMB_SIDE_INITIAL);

  /**
   * How wide a card's flip edge is, as a percentage of the card's width.
   *
   * A multi-picture card turns a page when its edge is tapped; everything in the
   * middle opens the post. How much of the card is "the edge" is a taste, and a
   * narrow pane makes a fifth of the card very little to hit, so it is a setting
   * rather than a constant.
   */
  flipEdge = $state(FLIP_EDGE.initial);

  /**
   * Reader view: fetch the original page and show only the article.
   *
   * Global and device-local like the rest of reading — one choice for every
   * feed. Off by default: it costs a request per post and some publishers
   * refuse the fetch, and a fresh install should read what the feed sent rather
   * than wait on a page that may never arrive.
   */
  extract = $state(EXTRACT_DEFAULT);

  /** A lead picture above the article text in the reading pane. */
  articleImage = $state(ARTICLE_IMAGE_INITIAL);

  /**
   * Percent per press, for every size control in the panel.
   *
   * One number for text, rows and pictures: three steps that disagree would mean
   * the same gesture moved different amounts depending on which row it was in.
   */
  stepPercent = $state<StepPercent>(STEP_INITIAL);

  /**
   * Every reading choice back to what a fresh install has.
   *
   * This store outlives a session. Switching accounts re-reads the blob for the
   * new account, and a field the new account never saved has to come back as the
   * default rather than as whatever the account before it had chosen — otherwise
   * the second login opens at the first one's text scale and list shape and there
   * is no control that says why.
   */
  private defaults(): void {
    this.advanceOnScroll = true;
    this.articleBar = "bottom";
    this.readFilter = READ_FILTER_DEFAULT;
    this.starFilter = STAR_FILTER_DEFAULT;
    this.reverseOrder = false;
    this.listView = LIST_VIEW_DEFAULT;
    this.categoryView = CATEGORY_VIEW_DEFAULT;
    this.readInPane = false;
    this.rowsEnd = ROW_END_DEFAULT;
    this.curvePill = CURVE_DEFAULT.pill;
    this.curveHalf = CURVE_DEFAULT.half;
    this.flushThumb = FLUSH_THUMB_DEFAULT;
    this.gridColumns = GRID_COLUMNS_DEFAULT;
    this.cardSize = CARD_SIZE_DEFAULT;
    this.autoMarkRead = false;
    this.autoMarkSeconds = DWELL_SECONDS_DEFAULT;
    this.scrollEffort = EFFORT_DEFAULT;
    this.apexPeek = true;
    this.textScale = TEXT_SCALE.initial;
    this.rowScale = ROW_SCALE.initial;
    this.leading = LEADING_INITIAL;
    this.textAlign = ALIGN_INITIAL;
    this.thumbScale = THUMB_SCALE.initial;
    this.imageScale = IMAGE_SCALE.initial;
    this.thumbSide = THUMB_SIDE_INITIAL;
    this.flipEdge = FLIP_EDGE.initial;
    this.articleImage = ARTICLE_IMAGE_INITIAL;
    this.stepPercent = STEP_INITIAL;
    this.extract = EXTRACT_DEFAULT;
  }

  load(): void {
    this.defaults();
    if (typeof localStorage === "undefined") return;
    try {
      // Settings follow the person (or this device), never the feed account:
      // `lib/settings-scope` also carries a per-server copy across on upgrade.
      const raw = readSettings(localStorage, STORAGE_KEY);
      if (raw === null) return;
      this.applySaved(JSON.parse(raw) as Record<string, unknown>);
    } catch {
      // Same rule as the layout: a corrupt preference is not worth a dialog.
    }
  }

  /**
   * Every reading choice as one object.
   *
   * The same shape the local key holds, because it is also the shape that
   * travels: one namespace, replaced whole. `save()` writes exactly this, so a
   * preference cannot exist locally and be missing from the account's copy.
   */
  snapshot(): Record<string, unknown> {
    return {
      advanceOnScroll: this.advanceOnScroll,
      articleBar: this.articleBar,
      readFilter: this.readFilter,
      starFilter: this.starFilter,
      reverseOrder: this.reverseOrder,
      listView: this.listView,
      categoryView: this.categoryView,
      readInPane: this.readInPane,
      rowsEnd: this.rowsEnd,
      curvePill: this.curvePill,
      curveHalf: this.curveHalf,
      turnSide: this.turnSide,
      turnEdge: this.turnEdge,
      flushThumb: this.flushThumb,
      gridColumns: this.gridColumns,
      cardSize: this.cardSize,
      markReadMode: this.autoMarkRead ? "auto" : "manual",
      autoMarkSeconds: this.autoMarkSeconds,
      scrollEffort: this.scrollEffort,
      revealNext: this.apexPeek,
      textScale: this.textScale,
      rowScale: this.rowScale,
      leading: this.leading,
      textAlign: this.textAlign,
      thumbScale: this.thumbScale,
      imageScale: this.imageScale,
      thumbSide: this.thumbSide,
      flipEdge: this.flipEdge,
      articleImage: this.articleImage,
      stepPercent: this.stepPercent,
      extract: this.extract,
    };
  }

  /**
   * Takes the account's copy of this namespace.
   *
   * Back to the defaults first, then the value's own fields: the namespace is
   * replaced whole, so a choice cleared on another device is cleared here too,
   * instead of surviving as a field the newer copy happens not to mention.
   */
  adopt(value: Record<string, unknown>): void {
    this.defaults();
    this.applySaved(value);
    this.save();
  }

  /** Validates and applies one saved blob. Shared by the local read and a pull. */
  private applySaved(saved: Record<string, unknown>): void {
    if (typeof saved.advanceOnScroll === "boolean") this.advanceOnScroll = saved.advanceOnScroll;
    if (isArticleBarSide(saved.articleBar)) this.articleBar = saved.articleBar;
    if (isReadFilter(saved.readFilter)) this.readFilter = saved.readFilter;
    if (isStarFilter(saved.starFilter)) this.starFilter = saved.starFilter;
    if (typeof saved.reverseOrder === "boolean") this.reverseOrder = saved.reverseOrder;
    // Before the two switches existed the filters were one of four words. A
    // saved choice still means what it meant — "starred" now sits on the star
    // half — so an upgrade opens on the same list it was left on.
    if (saved.readFilter === undefined && saved.starFilter === undefined) {
      if (saved.articleFilter === "unread") this.readFilter = "unread";
      if (saved.articleFilter === "read") this.readFilter = "read";
      if (saved.articleFilter === "starred") this.starFilter = "starred";
    }
    if (isListView(saved.listView)) this.listView = saved.listView;
    if (isCategoryView(saved.categoryView)) this.categoryView = saved.categoryView;
    if (typeof saved.readInPane === "boolean") this.readInPane = saved.readInPane;
    if (isRowEnd(saved.rowsEnd)) this.rowsEnd = saved.rowsEnd;
    // The pill's shipped radius came down from 24 to 10; a stored 24 is that
    // old default, not a choice, so it moves with the new one.
    if (saved.curvePill !== undefined) {
      const pill = clampCurve(saved.curvePill);
      this.curvePill = pill === CURVE_PILL_WAS ? CURVE_DEFAULT.pill : pill;
    }
    if (saved.curveHalf !== undefined) this.curveHalf = clampCurve(saved.curveHalf);
    if (isTurnSide(saved.turnSide)) this.turnSide = saved.turnSide;
    if (isTurnEdge(saved.turnEdge)) this.turnEdge = saved.turnEdge;
    if (typeof saved.flushThumb === "boolean") this.flushThumb = saved.flushThumb;
    if (isGridColumns(saved.gridColumns)) this.gridColumns = saved.gridColumns;
    if (isCardSize(saved.cardSize)) this.cardSize = saved.cardSize;
    // An explicit choice of mode is honoured; the old bare `autoMarkRead`
    // boolean is not read at all. It was a single icon next to the star, and
    // it stayed on without being meant to — automatic
    // marking is now something you have to pick twice (the setting or the
    // button), and manual is what a fresh install gets.
    if (isMarkReadMode(saved.markReadMode)) this.autoMarkRead = saved.markReadMode === "auto";
    if (saved.autoMarkSeconds !== undefined) this.autoMarkSeconds = clampDwellSeconds(saved.autoMarkSeconds);
    if (saved.scrollEffort !== undefined) this.scrollEffort = clampEffort(saved.scrollEffort);
    // `revealNext` only: `apexPeek` was saved while the reveal defaulted to off,
    // and honouring it would silence the reveal on every install that has ever
    // written a preference.
    if (typeof saved.revealNext === "boolean") this.apexPeek = saved.revealNext;
    this.textScale = clampScale(saved.textScale, TEXT_SCALE);
    this.rowScale = clampScale(saved.rowScale, ROW_SCALE);
    if (isLeading(saved.leading)) this.leading = saved.leading;
    if (isTextAlign(saved.textAlign)) this.textAlign = saved.textAlign;
    this.thumbScale = clampScale(saved.thumbScale, THUMB_SCALE);
    this.imageScale = clampScale(saved.imageScale, IMAGE_SCALE);
    if (typeof saved.flipEdge === "number") this.flipEdge = clampFlipEdge(saved.flipEdge);
    if (isThumbSide(saved.thumbSide)) this.thumbSide = saved.thumbSide;
    if (typeof saved.articleImage === "boolean") this.articleImage = saved.articleImage;
    if (isStepPercent(saved.stepPercent)) this.stepPercent = saved.stepPercent;
    // Absent, or not a boolean, means off: a prefs blob written before this
    // setting existed must not switch extraction on by accident.
    if (typeof saved.extract === "boolean") this.extract = saved.extract;
  }


  toggleAdvance(): void {
    this.advanceOnScroll = !this.advanceOnScroll;
    this.save();
  }

  /** The bar's own flip: bottom (the default) or top. */
  toggleArticleBar(): void {
    this.articleBar = this.articleBar === "bottom" ? "top" : "bottom";
    this.save();
  }

  /** Reader view is one global switch, so it stays where it was left. */
  setExtract(on: boolean): void {
    if (this.extract === on) return;
    this.extract = on;
    this.save();
  }

  toggleExtract(): void {
    this.setExtract(!this.extract);
  }

  toggleAutoMarkRead(): void {
    this.setAutoMarkRead(!this.autoMarkRead);
  }

  /** The setting behind the ⏱ button, one place for both. */
  setAutoMarkRead(on: boolean): void {
    if (this.autoMarkRead === on) return;
    this.autoMarkRead = on;
    this.save();
  }

  setScrollEffort(effort: number): void {
    const next = clampEffort(effort);
    if (this.scrollEffort === next) return;
    this.scrollEffort = next;
    this.save();
  }

  /**
   * The phone's stepper: one press is a tenth of the tuned distance, about 27px
   * of thumb. A tenth rather than a pixel so the same number the desktop row
   * shows moves in step with the distance the phone row shows.
   */
  stepScrollEffort(steps: number): void {
    const bumped = Math.round((this.scrollEffort + steps * 0.1) * 10) / 10;
    this.setScrollEffort(bumped);
  }

  setApexPeek(on: boolean): void {
    if (this.apexPeek === on) return;
    this.apexPeek = on;
    this.save();
  }

  setAutoMarkSeconds(seconds: number): void {
    const next = clampDwellSeconds(seconds);
    if (this.autoMarkSeconds === next) return;
    this.autoMarkSeconds = next;
    this.save();
  }

  setListView(view: ListView): void {
    if (!isListView(view) || this.listView === view) return;
    this.listView = view;
    this.save();
  }

  setCategoryView(view: CategoryView): void {
    if (!isCategoryView(view) || this.categoryView === view) return;
    this.categoryView = view;
    this.save();
  }

  /**
   * Read in the posts column, or in the article column beside it.
   *
   * Only Rows offers this: the other three views answer "scan many
   * posts", and a page inside one of them would be a second kind of card.
   */
  toggleReadInPane(): void {
    this.readInPane = !this.readInPane;
    this.save();
  }

  /**
   * The other end of a row: half a turn, or the full pill it used to be.
   *
   * One press, two looks, and the choice is saved — "drop the option" later
   * means going back to `pill`, not hunting for the CSS that made it.
   */
  setRowsEnd(next: RowEnd): void {
    if (!isRowEnd(next) || this.rowsEnd === next) return;
    this.rowsEnd = next;
    this.save();
  }

  toggleRowsEnd(): void {
    this.setRowsEnd(this.rowsEnd === "half" ? "pill" : "half");
  }

  /** The turn of one shape, in pixels. Clamped, and saved as it is dragged. */
  setCurve(which: RowEnd, px: number): void {
    const value = clampCurve(px);
    if (which === "pill") {
      if (this.curvePill === value) return;
      this.curvePill = value;
    } else {
      if (this.curveHalf === value) return;
      this.curveHalf = value;
    }
    this.save();
  }

  /** The picture fills the corner, or sits inside it. */
  toggleFlushThumb(): void {
    this.flushThumb = !this.flushThumb;
    this.save();
  }

  /** Both back to what each shape came with. */
  resetCurves(): void {
    this.curvePill = CURVE_DEFAULT.pill;
    this.curveHalf = CURVE_DEFAULT.half;
    this.save();
  }

  /** Tiles per row, for the grid. */
  setGridColumns(columns: GridColumns): void {
    if (!isGridColumns(columns) || this.gridColumns === columns) return;
    this.gridColumns = columns;
    this.save();
  }

  /** Card picture height, for the cards. */
  setCardSize(size: CardSize): void {
    if (!isCardSize(size) || this.cardSize === size) return;
    this.cardSize = size;
    this.save();
  }

  /** What the list is filtered by right now, both halves. */
  get articleFilter(): ArticleFilter {
    return { read: this.readFilter, star: this.starFilter };
  }

  setReadFilter(filter: ReadFilter): void {
    if (!isReadFilter(filter) || this.readFilter === filter) return;
    this.readFilter = filter;
    this.save();
  }

  setStarFilter(filter: StarFilter): void {
    if (!isStarFilter(filter) || this.starFilter === filter) return;
    this.starFilter = filter;
    this.save();
  }

  toggleReverseOrder(): void {
    this.reverseOrder = !this.reverseOrder;
    this.save();
  }

  /** A− / A+ for article text. Returns the value actually applied. */
  stepTextScale(direction: 1 | -1): number {
    const next = stepScale(this.textScale, direction, TEXT_SCALE, this.stepPercent);
    if (next !== this.textScale) {
      this.textScale = next;
      this.save();
    }
    return next;
  }

  /** The same for list rows, so the two can be sized independently. */
  stepRowScale(direction: 1 | -1): number {
    const next = stepScale(this.rowScale, direction, ROW_SCALE, this.stepPercent);
    if (next !== this.rowScale) {
      this.rowScale = next;
      this.save();
    }
    return next;
  }

  /** − / + for the picture alone. Returns the value actually applied. */
  stepThumbScale(direction: 1 | -1): number {
    const next = stepScale(this.thumbScale, direction, THUMB_SCALE, this.stepPercent);
    if (next !== this.thumbScale) {
      this.thumbScale = next;
      this.save();
    }
    return next;
  }

  /** ⊖ / ⊕ for the pictures in an article. Returns the value applied. */
  stepImageScale(direction: 1 | -1): number {
    const next = stepScale(this.imageScale, direction, IMAGE_SCALE, this.stepPercent);
    if (next !== this.imageScale) {
      this.imageScale = next;
      this.save();
    }
    return next;
  }

  /** How far one press moves every size control. */
  setStepPercent(percent: StepPercent): void {
    if (!isStepPercent(percent) || this.stepPercent === percent) return;
    this.stepPercent = percent;
    this.save();
  }

  setThumbSide(side: ThumbSide): void {
    if (!isThumbSide(side) || this.thumbSide === side) return;
    this.thumbSide = side;
    this.save();
  }

  toggleArticleImage(): void {
    this.articleImage = !this.articleImage;
    this.save();
  }

  setLeading(leading: Leading): void {
    if (!isLeading(leading) || this.leading === leading) return;
    this.leading = leading;
    this.save();
  }

  setTextAlign(align: TextAlign): void {
    if (!isTextAlign(align) || this.textAlign === align) return;
    this.textAlign = align;
    this.save();
  }


  /** Back to 100%, normal spacing, no indent, left. Picture side is a position, not a size, so it stays. */
  /** The card runner's edge as a percentage of the card, clamped and saved. */
  setFlipEdge(percent: number): void {
    const next = clampFlipEdge(percent);
    if (next === this.flipEdge) return;
    this.flipEdge = next;
    this.save();
  }

  resetReadingLayout(): void {
    this.textScale = TEXT_SCALE.initial;
    this.rowScale = ROW_SCALE.initial;
    this.leading = LEADING_INITIAL;
    this.textAlign = ALIGN_INITIAL;
    this.thumbScale = THUMB_SCALE.initial;
    this.imageScale = IMAGE_SCALE.initial;
    this.flipEdge = FLIP_EDGE.initial;
    this.articleImage = ARTICLE_IMAGE_INITIAL;
    this.stepPercent = STEP_INITIAL;
    this.save();
  }

  private save(): void {
    if (typeof localStorage === "undefined") return;
    try {
      writeSettings(localStorage, STORAGE_KEY, JSON.stringify(this.snapshot()));
    } catch {
      // Best effort: the setting still applies for this session.
    }
  }
}

export const reading = new ReadingState();
