/**
 * Colours and words the user owns.
 *
 * The accents are not decoration: the tone tells you what a control *is* — red
 * is hidden, blue is pinned, yellow and orange are the lock, green is
 * sync — so the
 * meaningful ones are separately settable rather than derived from one hue.
 * `accent` is the fourth: the colour of focus, selection and "chosen" states.
 *
 * Everything here is pure. The CSS variables are produced as a plain map so a
 * test can assert the names, and the stored blob is validated field by field:
 * a half-written theme must never leave a control with `undefined` as a colour,
 * which CSS silently drops.
 */

import type { TextureKind } from "./texture";

export type ThemeMode = "dark" | "light" | "system";

/**
 * Modes that used to be their own choice.
 *
 * `oled` was a fourth mode that existed only to make the page pure black, and it
 * was the better dark the whole time. There is one dark now — this table is what
 * keeps a reader who picked OLED from being thrown back to the light on the
 * update, without keeping a mode nobody can pick again.
 */
const RETIRED_MODES: Record<string, ThemeMode> = { oled: "dark" };

export interface Theme {
  /** `system` follows the OS; the other two pin it. */
  mode: ThemeMode;
  /** Focus rings, selected rows, the "on" state of a filter. */
  accent: string;
  /**
   * Whether the lines between panes take a little of the accent.
   *
   * On, because a window with three panes is four grey lines and the accent is
   * the only thing that says they belong to one chosen theme. Off restores the
   * plain borders for anyone who wants the panels to disappear into each other.
   */
  accentEdges: boolean;
  hidden: string;
  /** The pinned mark: one blue, because there is one mark. */
  pinned: string;
  lockOpen: string;
  lockClosed: string;
  /** The unlock confirmation: green, the opposite of the red that hides. */
  unlock: string;
  /** The sync control: its glyph, its ring and its progress fill. */
  sync: string;
  /**
   * The trim: the quiet edge colour a row's end is marked with, and the colour
   * of the read toggle. Exposed rather than derived, because it is the one tone
   * that is a shade before it is a signal.
   */
  trim: string;
  /** A post's own page: the colour of the open-at-source mark. */
  link: string;
  /** The starred mark. Gold unless the theme says otherwise. */
  star: string;
  /**
   * Draw the three row actions in one quiet ink instead of their own colours.
   *
   * Colour is a signal in the rest of the app, and three coloured glyphs on
   * every row is a lot of signal for a place the eye passes through. Off by
   * default — the star, the read mark and the link say what they are — and on
   * for anyone who wants the rows to stay one grey.
   */
  monotoneActions: boolean;
  /**
   * The page itself, or `null` for the mode's own colour.
   *
   * `null` is the important case: dark and light each have a page colour that
   * was chosen to sit under their ink, and a theme that has never picked one
   * keeps following the mode instead of freezing whichever was on screen when
   * it was set. Clearing it is how you get back.
   */
  bg: string | null;
  /** A picture behind everything, already downscaled, as a data URL. */
  bgImage: string | null;
  /**
   * The drawn ground, for a reader who has no picture.
   *
   * It fills the same slot: `ink` is a folded wash with contour ridges, `paper`
   * a flat tint with a mottle in it. Drawn once at `TEXTURE_SIZE` and stretched
   * by `cover`, so it costs nothing while scrolling — see `lib/texture.ts`.
   */
  bgTexture: TextureKind | "off";
  /**
   * What colour the ground is drawn in.
   *
   * `"theme"` follows the accent, so a colour change reaches the wash with no
   * second picker; `"picture"` takes its hue from the wallpaper (a blue photo
   * gets a blue wash); anything else is a colour the reader chose.
   */
  bgTint: string;
  /** How far the picture is out of focus, in px. */
  bgBlur: number;
  /** A veil of the page colour over the picture, as a percentage. */
  bgDim: number;
  /**
   * How much the picture's bright parts glow, as a percentage.
   *
   * One extra layer: the same picture, blurred, brightened, and blended with
   * `screen` — which adds almost nothing over a dark area and a lot over a
   * bright one, so what lifts is the highlights rather than the whole frame. It
   * is static and fixed, so it costs one rasterisation, not one per frame.
   */
  bgBloom: number;
  /**
   * Let the panels show the page through them.
   *
   * With a picture behind it, an opaque panel is a card laid on a photo; with
   * the panels thinned and the picture already blurred, the whole window reads
   * as one surface. Off by default: text on a photograph is a reading problem
   * before it is a look.
   */
  bgGlass: boolean;
  /**
   * Drop the picture while the reader is locked.
   *
   * A photograph is the one part of the page that says something about the
   * person holding the phone — a room, a face, a place. The lock already covers
   * what is *in* the list; this covers what is *behind* it, swapping the picture
   * for the page's own colour until the lock opens again. Off by default: hiding
   * something nobody asked to hide is its own surprise.
   */
  bgHideWhenLocked: boolean;
}

export const DEFAULT_THEME: Theme = {
  mode: "system",
  // The look the app ships with is the owner's: an Adwaita purple accent over a
  // neutral page. A new install should open as his does, not as a blank canvas
  // with a default blue — every other tone was already his.
  accent: "#613583",
  accentEdges: true,
  hidden: "#e5484d",
  pinned: "#0078e0",
  lockOpen: "#e6b93f",
  lockClosed: "#f08c2e",
  unlock: "#3fbf6f",
  sync: "#28a06b",
  trim: "#7c8492",
  link: "#0078e0",
  star: "#e8b93c",
  monotoneActions: false,
  bg: null,
  bgImage: null,
  // Off: a reader who has never asked for a ground keeps the page they have.
  bgTexture: "off",
  bgTint: "theme",
  bgBlur: 0,
  bgDim: 0,
  bgBloom: 35,
  bgGlass: false,
  bgHideWhenLocked: false,
};

/** The page each mode uses when the theme has not picked one. */
export const PAGE_COLOURS: Record<Exclude<ThemeMode, "system">, string> = {
  // Nothing is drawn, so nothing glows: on an OLED panel a black page is the
  // only dark that is also a saving, and on an LCD it is simply the darkest.
  dark: "#000000",
  light: "#fdfdfd",
};

/**
 * Whether a mode draws light ink on a dark page.
 *
 * Every place that asks "is this dark?" — the day/night button, the page colour
 * under a swatch — has to get the same answer, or the button offers the mode the
 * page is already in.
 */
export function isDarkChoice(mode: ThemeMode, prefersDark = false): boolean {
  if (mode === "dark") return true;
  if (mode === "light") return false;
  return prefersDark;
}

export const THEME_KEY = "hardlyreader.theme.v1";

export const THEME_MODES: ThemeMode[] = ["system", "dark", "light"];
export const THEME_MODE_LABELS: Record<ThemeMode, string> = {
  system: "Auto",
  dark: "Dark",
  light: "Light",
};

/** `#rgb` or `#rrggbb`, the two forms `input type="color"` can produce. */
export function isHexColor(value: unknown): value is string {
  return typeof value === "string" && /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(value.trim());
}

function colour(value: unknown, fallback: string): string {
  return isHexColor(value) ? value.trim().toLowerCase() : fallback;
}

export const MAX_BG_BLUR = 24;
export const MAX_BG_DIM = 60;

/** The ceiling for the bloom slider. Subtle is the brief: past this it is a haze. */
export const MAX_BG_BLOOM = 100;

function clamp(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

/** A stored mode, including one that has since been folded into another. */
function readMode(value: unknown): ThemeMode {
  if (THEME_MODES.includes(value as ThemeMode)) return value as ThemeMode;
  const retired = RETIRED_MODES[String(value)];
  return retired ?? DEFAULT_THEME.mode;
}

/** Reads a stored theme, keeping the default for anything missing or wrong. */
export function parseTheme(raw: unknown): Theme {
  if (typeof raw !== "object" || raw === null) return { ...DEFAULT_THEME };
  const saved = raw as Record<string, unknown>;
  return {
    mode: readMode(saved.mode),
    accent: colour(saved.accent, DEFAULT_THEME.accent),
    accentEdges: typeof saved.accentEdges === "boolean" ? saved.accentEdges : DEFAULT_THEME.accentEdges,
    hidden: colour(saved.hidden, DEFAULT_THEME.hidden),
    // Pins used to be called favourites and the key changed with the word.
    pinned: colour(saved.pinned ?? saved.favourite, DEFAULT_THEME.pinned),
    lockOpen: colour(saved.lockOpen, DEFAULT_THEME.lockOpen),
    lockClosed: colour(saved.lockClosed, DEFAULT_THEME.lockClosed),
    unlock: colour(saved.unlock, DEFAULT_THEME.unlock),
    sync: colour(saved.sync, DEFAULT_THEME.sync),
    trim: colour(saved.trim, DEFAULT_THEME.trim),
    link: colour(saved.link, DEFAULT_THEME.link),
    star: colour(saved.star, DEFAULT_THEME.star),
    monotoneActions:
      typeof saved.monotoneActions === "boolean"
        ? saved.monotoneActions
        : DEFAULT_THEME.monotoneActions,
    bg: isHexColor(saved.bg) ? saved.bg.trim().toLowerCase() : null,
    // Only an image the app itself produced: a data URL, so the stored theme
    // never points at a file that has since moved.
    bgImage:
      typeof saved.bgImage === "string" && saved.bgImage.startsWith("data:image/")
        ? saved.bgImage
        : null,
    bgTexture:
      saved.bgTexture === "ink" || saved.bgTexture === "paper"
        ? saved.bgTexture
        : DEFAULT_THEME.bgTexture,
    bgTint:
      saved.bgTint === "picture" || isHexColor(saved.bgTint)
        ? String(saved.bgTint).trim().toLowerCase()
        : DEFAULT_THEME.bgTint,
    bgBlur: clamp(saved.bgBlur, 0, MAX_BG_BLUR, DEFAULT_THEME.bgBlur),
    bgDim: clamp(saved.bgDim, 0, MAX_BG_DIM, DEFAULT_THEME.bgDim),
    bgBloom: clamp(saved.bgBloom, 0, MAX_BG_BLOOM, DEFAULT_THEME.bgBloom),
    bgGlass: typeof saved.bgGlass === "boolean" ? saved.bgGlass : DEFAULT_THEME.bgGlass,
    bgHideWhenLocked:
      typeof saved.bgHideWhenLocked === "boolean"
        ? saved.bgHideWhenLocked
        : DEFAULT_THEME.bgHideWhenLocked,
  };
}

/**
 * The CSS custom properties a theme sets.
 *
 * Only the *choices* are written; the derived shades live in `app.css` as
 * `color-mix()` against these, so one colour change reaches every hover, fill
 * and glow without the app recomputing a palette in JavaScript.
 */
export function themeVariables(theme: Theme): Record<string, string> {
  return {
    "--accent": theme.accent,
    "--tone-hidden": theme.hidden,
    "--tone-pinned": theme.pinned,
    "--tone-lock-open": theme.lockOpen,
    "--tone-lock-closed": theme.lockClosed,
    "--tone-unlock": theme.unlock,
    "--tone-sync": theme.sync,
    "--tone-trim": theme.trim,
    "--tone-link": theme.link,
    // The three row actions, resolved here so the stylesheet never has to know
    // whether it is drawing in colour: one switch, three names.
    "--act-star": theme.monotoneActions ? "var(--muted)" : theme.star,
    "--act-read": theme.monotoneActions ? "var(--muted)" : theme.trim,
    "--act-link": theme.monotoneActions ? "var(--muted)" : theme.link,
    // The page: a colour the user picked, or nothing at all, so the mode's own
    // --bg stands (see state/theme.svelte.ts, which removes the property).
    ...(theme.bg ? { "--bg": theme.bg } : {}),
    "--bg-image": theme.bgImage ? `url("${theme.bgImage}")` : "none",
    "--bg-blur": `${theme.bgBlur}px`,
    // **No filter at all when the blur is zero**, rather than `blur(0px)`.
    // A filtered element is its own composited layer, and on iOS a full-screen
    // fixed one is rasterised once at a coarser size than the screen and then
    // scaled — the picture reads as blurry at 0 in the slider, which is the one
    // thing a blur slider must never do. `none` skips the layer entirely.
    "--bg-filter": theme.bgBlur > 0 ? `blur(${theme.bgBlur}px)` : "none",
    "--bg-dim": (theme.bgDim / 100).toFixed(2),
    /** The bloom layer's opacity; 0 hides it outright (see `app.css`). */
    "--bg-bloom": (theme.bgBloom / 100).toFixed(2),
    /** Panels are as solid as the theme wants them; 100% is the plain surface. */
    "--glass": theme.bgGlass ? "82%" : "100%",
    // Derived here rather than in CSS because it is a choice, not a shade:
    // `var(--border)` follows the mode, and the mix has to land on top of it.
    "--edge": theme.accentEdges ? "color-mix(in srgb, var(--accent) 24%, var(--border))" : "var(--border)",
    "--edge-soft": theme.accentEdges
      ? "color-mix(in srgb, var(--accent) 15%, var(--border-soft))"
      : "var(--border-soft)",
  };
}

/**
 * The SVG path for the pinned mark: a push pin, drawn rather than the emoji so
 * it takes the theme's colour. There is one mark, so there is one path.
 */
export const MARKER_PATH = "M9 3h6l-1 6 4 4H6l4-4-1-6zM12 13v8";

export interface Words {
  /** Footer count, e.g. "Pinned 3". */
  count: string;
  /** Menu item that adds the mark. */
  add: string;
  /** Menu item that removes it. */
  remove: string;
}

export function pinWords(): Words {
  return { count: "Pinned", add: "Pin", remove: "Unpin" };
}
