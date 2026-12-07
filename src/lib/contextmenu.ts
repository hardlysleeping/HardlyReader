/**
 * Context-menu primitives for the feed sidebar.
 *
 * Three separate concerns, all pure so they can be exercised without a DOM:
 *
 * 1. `LongPressTracker` turns a touch pointerdown into a single action after
 *    500 ms, unless the finger wanders or lifts first. A mouse never arms: it
 *    has a right button, and the `contextmenu` event is the better trigger.
 * 2. `isMenuKey` / `anchorForRect` are the keyboard route (`Shift+F10` and the
 *    dedicated context-menu key) that every right-click user expects but that
 *    is easy to forget exists.
 * 3. `categoryMenu` decides the items and their wording, in the extension's own
 *    words (`Hide` / `Show`, view `hidden` / `revealed` / `only`).
 *
 * `placeMenu` lives here too, so the component measures and calls rather than
 * doing geometry inside event handlers.
 */
import { categoryIdForLabel, isHiddenCategory, type HiddenCategoriesState } from "../api/hardlyread";
import type { HiddenAuthority } from "../state/hidden";
import { pinWords } from "./theme";
import {
  FULL_TEXT_DEFAULT,
  FULL_TEXT_LABELS,
  FULL_TEXT_MODES,
  type FullTextMode,
} from "./full-text";

/* ---------------------------------------------------------------------------
 * Long press
 * ------------------------------------------------------------------------- */

export const LONG_PRESS_MS = 500;

/**
 * How far a finger may drift before the gesture counts as a drag or a scroll.
 * The card asks for a cancel on `pointermove`; cancelling on the first pixel of
 * jitter would make the gesture unusable on a real touchscreen, so movement is
 * measured against a tolerance instead.
 */
export const LONG_PRESS_TOLERANCE_PX = 10;

export interface PointerSample {
  pointerType: string;
  clientX: number;
  clientY: number;
}

export interface Point {
  x: number;
  y: number;
}

/** Timer seam, so the delay can be tested without waiting for it. */
export interface Timer {
  set(callback: () => void, ms: number): number;
  clear(handle: number): void;
}

export const realTimers: Timer = {
  set: (callback, ms) => globalThis.setTimeout(callback, ms) as unknown as number,
  clear: (handle) => globalThis.clearTimeout(handle),
};

/** Only touch and pen get a long press. */
export function armsLongPress(pointerType: string): boolean {
  return pointerType === "touch" || pointerType === "pen";
}

export class LongPressTracker {
  private timer: number | null = null;
  private origin: Point | null = null;

  private readonly fire: (point: Point) => void;
  private readonly timers: Timer;
  private readonly delay: number;
  private readonly tolerance: number;

  constructor(
    fire: (point: Point) => void,
    timers: Timer = realTimers,
    delay = LONG_PRESS_MS,
    tolerance = LONG_PRESS_TOLERANCE_PX,
  ) {
    this.fire = fire;
    this.timers = timers;
    this.delay = delay;
    this.tolerance = tolerance;
  }

  /** Arms on pointerdown. Returns false when the pointer cannot long-press. */
  start(event: PointerSample): boolean {
    this.cancel();
    if (!armsLongPress(event.pointerType)) return false;

    this.origin = { x: event.clientX, y: event.clientY };
    this.timer = this.timers.set(() => {
      const point = this.origin;
      this.timer = null;
      this.origin = null;
      if (point !== null) this.fire(point);
    }, this.delay);
    return true;
  }

  /** Cancels once the pointer has moved far enough to be a drag, not a press. */
  move(event: PointerSample): void {
    if (this.origin === null) return;
    const dx = event.clientX - this.origin.x;
    const dy = event.clientY - this.origin.y;
    if (Math.hypot(dx, dy) > this.tolerance) this.cancel();
  }

  /** Lifting, leaving or a browser-cancelled pointer always cancels. */
  cancel(): void {
    if (this.timer !== null) {
      this.timers.clear(this.timer);
      this.timer = null;
    }
    this.origin = null;
  }

  get armed(): boolean {
    return this.timer !== null;
  }
}

/* ---------------------------------------------------------------------------
 * Keyboard trigger and anchor
 * ------------------------------------------------------------------------- */

export interface MenuKeyEvent {
  key: string;
  shiftKey: boolean;
}

/**
 * The two ways a keyboard asks for a context menu. `Apps` is the legacy name
 * Windows reports for the dedicated key, so it is accepted alongside the
 * standard `ContextMenu` value.
 */
export function isMenuKey(event: MenuKeyEvent): boolean {
  if (event.key === "ContextMenu" || event.key === "Apps") return true;
  return event.key === "F10" && event.shiftKey;
}

export interface RowRect {
  left: number;
  top: number;
  bottom: number;
}

/** A keyboard-triggered menu hangs under the row, at its text rather than its edge. */
export function anchorForRect(rect: RowRect): Point {
  return { x: rect.left + 12, y: rect.bottom };
}

/* ---------------------------------------------------------------------------
 * Placement
 * ------------------------------------------------------------------------- */

export const MENU_MARGIN_PX = 8;

export interface Size {
  width: number;
  height: number;
}

/**
 * Keeps the menu on screen: it grows down-right from the anchor when there is
 * room, flips above or to the left of it when there is not, and is clamped as a
 * last resort so a menu taller than the window still shows from the top.
 */
export function placeMenu(anchor: Point, menu: Size, viewport: Size): Point {
  const maxX = Math.max(MENU_MARGIN_PX, viewport.width - menu.width - MENU_MARGIN_PX);
  const maxY = Math.max(MENU_MARGIN_PX, viewport.height - menu.height - MENU_MARGIN_PX);

  const x = anchor.x + menu.width > viewport.width - MENU_MARGIN_PX ? anchor.x - menu.width : anchor.x;
  const y = anchor.y + menu.height > viewport.height - MENU_MARGIN_PX ? anchor.y - menu.height : anchor.y;

  return {
    x: Math.min(Math.max(x, MENU_MARGIN_PX), maxX),
    y: Math.min(Math.max(y, MENU_MARGIN_PX), maxY),
  };
}

/* ---------------------------------------------------------------------------
 * What the menu says
 * ------------------------------------------------------------------------- */

export type MenuAction =
  | { type: "hidden"; hidden: boolean }
  | { type: "pin"; pinned: boolean }
  | { type: "full-text"; mode: FullTextMode }
  | { type: "refresh" }
  | { type: "remove-feed" }
  | { type: "confirm-remove" }
  | { type: "cancel-remove" }
  // A category removal asks what happens to its feeds before it asks to confirm:
  // one word for two very different outcomes would be a trap.
  | { type: "remove-category" }
  | { type: "category-unfile" }
  | { type: "category-remove-feeds" }
  | { type: "confirm-category-unfile" }
  | { type: "confirm-category-remove-feeds" }
  // The move is one question with two ways in: pick a category that exists, or
  // name a new one. `to` is null for Uncategorized, which is the absence of a
  // label everywhere else in this app.
  | { type: "open-move" }
  | { type: "move-to"; to: string | null }
  | { type: "open-new-category" }
  | { type: "new-category"; name: string }
  | { type: "cancel-move" }
  // Not a write: the chooser it opens is UI, and the choice lands through the
  // icons store when one is made.
  | { type: "icon" };

/**
 * How far a menu has walked into a removal.
 *
 * A feed's `confirm` is the second step of one question. A category's walks:
 * `choose` asks what happens to the feeds, then `unfile`/`feeds` is the second
 * step that confirms the answer. A feed's move has its own pair: `move` is the
 * list of places, `name` is the new category being typed.
 */
export type MenuStage =
  | "none"
  | "confirm"
  | "choose"
  | "unfile"
  | "feeds"
  | "move"
  | "name";

export interface MenuItemModel {
  action: MenuAction;
  label: string;
  /** Selected state, for the view radios. */
  checked: boolean;
  disabled: boolean;
  /** Optional leading glyph, when the item's meaning has a marker. */
  glyph?: string;
  /** One line of explanation, read as a tooltip rather than drawn in the list. */
  hint?: string;
}

export interface MenuModel {
  /** A category row offers hide/show and the mark; a feed row offers removal. */
  kind: "category" | "feed";
  label: string;
  /** Why the items cannot be used, when they cannot. */
  note: string | null;
  /**
   * Refresh this row: read it from the server again, now.
   *
   * First, and never disabled, because it is the only item here that is not a
   * write and the only one that can be asked for at any moment. What it can
   * promise is the server's answer, not the server's crawl: a GReader endpoint
   * has no "fetch this feed now" call, so on an account the row asks for that
   * stream's newest page and the counts beside it, and a feed's new posts appear
   * when the server has crawled them — which it does on its own. A library on
   * this device does have a fetch, and that one really does go and get the feed.
   */
  refresh: MenuItemModel;
  /** Hide/Show. Null for a feed row. */
  toggle: MenuItemModel | null;
  /**
   * Pin/Unpin. One state, one item, one word, both kinds of row: a row is
   * either pinned or it is not. Where the mark is kept decides the storage, not
   * the meaning — Pinned Categories owns a category on the server when it is
   * installed, and this device keeps it otherwise; a feed is always this
   * device. It is a pin in every case, so it is called one in every case.
   */
  pin: MenuItemModel | null;
  /**
   * The category's picture. A category row only: a feed's mark is the feed's own
   * favicon and there is nothing to choose, and giving a feed an arbitrary glyph
   * would be a second thing called "icon" in the same menu.
   */
  icon: MenuItemModel | null;
  /** Remove, for a feed row. Replaced by `confirm` once it is chosen. */
  remove: MenuItemModel | null;
  /** The second half of a removal: confirm or back out. Empty otherwise. */
  confirm: MenuItemModel[];
  /**
   * Where a feed's text comes from: Auto, Feed, Full webpage. A feed row's
   * question, and empty on a category — a category is a folder, and its posts
   * come from whichever feeds are in it.
   */
  fullText: MenuItemModel[];
  /**
   * Move to…, for a feed row. Replaced by `destinations` once it is chosen: the
   * places are one question and naming a new one is the other way to answer it.
   */
  move: MenuItemModel | null;
  /**
   * Where this feed can go, in the order they are drawn: Uncategorized first,
   * then the categories that exist, then the two ways out of the list. The
   * feed's current category is ticked and disabled — moving a feed where it
   * already is would be a write with nothing to show for it.
   */
  destinations: MenuItemModel[];
  /** The category the feed is filed under now, for the list's own labels. */
  currentCategory: string | null;
  /** True while the new-category name is being typed. */
  naming: boolean;
}


/**
 * The menu for one category row: hide or show it, pin or unpin it.
 *
 * Views are not here on purpose. Revealing hidden categories from a row menu
 * defeats the point of hiding them; the view lives on the sidebar band, next to
 * the lock.
 *
 * `state` is whichever block is deciding (see `resolveHidden`), and `authority`
 * says which one that is. It matters for one word: with this device deciding,
 * the item is offered with no note at all, because there is nothing wrong with
 * the server — the hide simply lands here rather than there.
 */
export function categoryMenu(
  state: HiddenCategoriesState,
  label: string,
  pinned: boolean,
  authority: HiddenAuthority = "extension",
  /**
   * Whether this device is keeping the mark, because Pinned Categories is not
   * answering. Nothing about the item changes — the pin works either way — so
   * this is a hint, not a note: the menu says where the mark is going.
   */
  pinsOnDevice = false,
  /**
   * How far into a removal this menu is. `none` is the ordinary menu; the rest
   * is the removal's own two questions (what happens to the feeds, then confirm).
   */
  stage: "none" | "choose" | "unfile" | "feeds" = "none",
  /** How many feeds the category holds, so the choices can name a number. */
  feedCount = 0,
): MenuModel {
  const words = pinWords();
  const id = categoryIdForLabel(state, label);
  const hidden = isHiddenCategory(state, label);
  const usable = authority === "local" || (state.available && id !== null);
  const removing = stage !== "none";
  const feeds = feedCount === 1 ? "its feed" : `its ${feedCount} feeds`;

  const notes: string[] = [];
  // With this device deciding there is nothing to note: hiding works, it simply
  // stays here, and a note would read as an apology for a control that does
  // exactly what it promises.
  if (!removing && authority !== "local") {
    if (!state.available) {
      notes.push("The Hidden Categories extension is not answering, so nothing can be hidden right now.");
    } else if (id === null) {
      notes.push("This category has no id on the server, so it cannot be hidden.");
    } else if (state.locked) {
      notes.push("Hidden Categories is locked; the server will refuse changes.");
    }
  }
  if (stage === "choose") {
    notes.push(`The category waits in Recently removed. Choose what happens to ${feeds}.`);
  } else if (stage === "unfile") {
    notes.push(`Delete “${label}”? Its feeds stay subscribed and move to Uncategorized, and it waits in Recently removed for thirty days.`);
  } else if (stage === "feeds") {
    notes.push(`Delete “${label}” and unsubscribe ${feeds}? Everything waits in Recently removed for thirty days.`);
  }

  return {
    kind: "category",
    label,
    note: notes.length === 0 ? null : notes.join(" "),
    refresh: {
      action: { type: "refresh" },
      label: "Refresh",
      checked: false,
      disabled: false,
      hint: "Reads this category's feeds and counts from the server again. New posts arrive once the server has crawled them.",
    },
    // One entry, whichever storage it lands in. There is one mark on a
    // category, and it is a pin. Where it is kept is the half the reader cannot
    // see, so the hint says it — in the same words the band's pin uses.
    pin: removing
      ? null
      : {
          action: { type: "pin", pinned: !pinned },
          label: pinned ? words.remove : words.add,
          glyph: "📌",
          checked: false,
          disabled: false,
          ...(pinsOnDevice ? { hint: "Kept on this device" } : {}),
        },
    // Always offered: hiding is the one thing a category row is for, and an item
    // that disappears when the extension is slow or absent reads as "this app
    // cannot hide things" rather than "the server is not answering". It is
    // disabled, with the reason in the note, only when there is nowhere to write.
    toggle: removing
      ? null
      : {
          action: { type: "hidden", hidden: !hidden },
          label: hidden ? "Show" : "Hide",
          checked: false,
          disabled: !usable,
        },
    // Always offered and never disabled: the picture is this device's (and the
    // account's) taste, so neither the extension being absent nor a category
    // with no server id has anything to say about it.
    icon: removing
      ? null
      : {
          action: { type: "icon" },
          label: "Icon…",
          checked: false,
          disabled: false,
          hint: "A picture for this category, on this device and in your sync",
        },
    remove: stage === "none"
      ? {
          action: { type: "remove-category" },
          label: "Delete category…",
          checked: false,
          disabled: false,
        }
      : null,
    confirm: stage === "choose"
      ? [
          {
            action: { type: "category-unfile" },
            label: "Keep its feeds",
            checked: false,
            disabled: false,
            hint: "The feeds stay subscribed and move to Uncategorized.",
          },
          {
            action: { type: "category-remove-feeds" },
            label: "Remove its feeds too",
            checked: false,
            disabled: false,
            hint: "This unsubscribes every feed in the category.",
          },
          { action: { type: "cancel-remove" }, label: "Cancel", checked: false, disabled: false },
        ]
      : stage === "unfile"
        ? [
            {
              action: { type: "confirm-category-unfile" },
              label: "Delete category",
              checked: false,
              disabled: false,
            },
            { action: { type: "cancel-remove" }, label: "Back", checked: false, disabled: false },
          ]
        : stage === "feeds"
          ? [
              {
                action: { type: "confirm-category-remove-feeds" },
                label: "Delete category and feeds",
                checked: false,
                disabled: false,
              },
              { action: { type: "cancel-remove" }, label: "Back", checked: false, disabled: false },
            ]
          : [],
    fullText: [],
    move: null,
    destinations: [],
    currentCategory: null,
    naming: false,
  };
}

/**
 * The menu for one feed row.
 *
 * Two things a feed can be given that the row itself cannot show: the removal
 * (destructive, so it arrives in two steps — `confirm` is that second step, and
 * it holds both answers so backing out is as reachable as going ahead), and the
 * answer to where its text comes from.
 *
 * **Auto / Feed / Full webpage** is per feed because the publisher's habit is:
 * one feed sends the piece, the next sends two sentences and a link. `mode` is
 * what the reader answered for this feed (Auto until they say otherwise), and
 * `truncated` is what Auto has seen it do — which is why the Auto item can say
 * what it will do next instead of leaving the reader to find out. The three
 * words and their order live in `full-text.ts`, not here.
 */
export function feedMenu(
  title: string,
  confirming: boolean,
  pinned = false,
  mode: FullTextMode = FULL_TEXT_DEFAULT,
  truncated = false,
  /**
   * The move's own steps: `move` is the list of places, `name` is the new
   * category being typed. Anything else is the ordinary feed menu.
   */
  stage: "none" | "confirm" | "move" | "name" = "none",
  /**
   * Every category that exists, in the order the sidebar draws them, each with
   * whether this feed is already in it. Uncategorized is included because it is
   * a place a feed can be moved to — the absence of a label, not a label.
   */
  categories: readonly { label: string; current: boolean }[] = [],
): MenuModel {
  const words = pinWords();
  const moving = stage === "move" || stage === "name";
  const currentCategory = categories.find((entry) => entry.current)?.label ?? null;
  const hints: Record<FullTextMode, string> = {
    auto: truncated
      ? "This feed cuts its posts short; the page is fetched for each"
      : "Fetch the page when the feed's text stops short",
    feed: "Always show the text the feed sent — nothing is fetched",
    article: "Always fetch the publisher's page for this feed",
  };
  return {
    kind: "feed",
    label: title,
    note: confirming
      ? "Moves this feed to Recently removed, where it waits thirty days. Restore puts it back exactly as it was; after that it is unsubscribed."
      : stage === "name"
        ? "A category exists on the server only while a feed is in it, so this feed is filed there as soon as you name it."
        : null,
    refresh: {
      action: { type: "refresh" },
      label: "Refresh",
      checked: false,
      disabled: false,
      hint: "Reads this feed from the server again. New posts arrive once the server has crawled it.",
    },
    toggle: null,
    pin: confirming || moving
      ? null
      : { action: { type: "pin", pinned: !pinned }, label: pinned ? words.remove : words.add, glyph: "📌", checked: false, disabled: false },
    // A feed's mark is its own favicon; there is nothing here to choose.
    icon: null,
    fullText: confirming || moving
      ? []
      : FULL_TEXT_MODES.map((asked) => ({
          action: { type: "full-text" as const, mode: asked },
          label: FULL_TEXT_LABELS[asked],
          checked: mode === asked,
          disabled: false,
          hint: hints[asked],
        })),
    move: confirming || moving || categories.length === 0
      ? null
      : {
          action: { type: "open-move" },
          label: "Move to…",
          checked: false,
          disabled: false,
          hint: currentCategory === null ? "This feed is in no category" : `Now in ${currentCategory}`,
        },
    destinations: moving
      ? [
          ...categories.map((entry) => ({
            action: { type: "move-to" as const, to: entry.label === "Uncategorized" ? null : entry.label },
            label: entry.label,
            checked: entry.current,
            disabled: entry.current,
            ...(entry.current ? { hint: "The feed is already here" } : {}),
          })),
          {
            action: { type: "open-new-category" as const },
            label: "New category…",
            checked: false,
            disabled: false,
            hint: "File this feed in a category that does not exist yet",
          },
          { action: { type: "cancel-move" as const }, label: "Back", checked: false, disabled: false },
        ]
      : [],
    currentCategory,
    naming: stage === "name",
    remove: confirming || moving
      ? null
      : {
          action: { type: "confirm-remove" },
          label: "Remove feed…",
          checked: false,
          disabled: false,
        },
    confirm: confirming
      ? [
          {
            action: { type: "remove-feed" },
            label: "Remove feed",
            checked: false,
            disabled: false,
          },
          {
            action: { type: "cancel-remove" },
            label: "Cancel",
            checked: false,
            disabled: false,
          },
        ]
      : [],
  };
}

/**
 * What a typed category name needs before it can be sent, and the name itself
 * once trimmed.
 *
 * The server files a label by URL segment (`user/-/label/<name>`), so a slash is
 * refused here rather than becoming a feed nobody can find. "Uncategorized" is
 * refused because it is the name this app gives to having no category at all,
 * and a real label with that name would read as two of the same place.
 */
export function checkCategoryName(
  raw: string,
  taken: readonly string[] = [],
): { name: string; problem: string | null } {
  const name = raw.trim().replace(/\s+/gu, " ");
  if (name === "") return { name, problem: "Give the category a name." };
  if (name.length > CATEGORY_NAME_MAX) {
    return { name, problem: `Keep the name to ${CATEGORY_NAME_MAX} characters.` };
  }
  if (name.includes("/")) return { name, problem: "A category name cannot contain a slash." };
  if (name.toLocaleLowerCase() === "uncategorized") {
    return { name, problem: "“Uncategorized” is what a feed with no category is called." };
  }
  const clash = taken.find(
    (existing) => existing.localeCompare(name, undefined, { sensitivity: "accent" }) === 0,
  );
  if (clash !== undefined) {
    return { name, problem: `There is already a category called “${clash}”.` };
  }
  return { name, problem: null };
}

/** How long a category name may be, in the name's own characters. */
export const CATEGORY_NAME_MAX = 64;
