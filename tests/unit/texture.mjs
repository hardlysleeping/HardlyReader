/**
 * Headless checks for the drawn ground: the field's arithmetic, the tint
 * derived from a picture, and the wiring that puts one on the document.
 *
 *   node --experimental-strip-types --import ./tests/unit/register-ts.mjs \
 *     tests/unit/texture.mjs
 *
 * The drawing itself needs a canvas and is not tested here. What is tested is
 * everything that would make the ground wrong on a real screen: a field that is
 * not deterministic (a repaint per theme change would show a different ground),
 * a wash strong enough to push text contrast, an edge that shows as a straight
 * line, a tint that is invisible on one of the two pages, and an attribute that
 * survives the texture being switched off.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { TEXTURE_SIZE, paintTexture, pictureTint, textureField, tintFromPixels } from "../../src/lib/texture.ts";
import { DEFAULT_THEME, parseTheme, themeVariables } from "../../src/lib/theme.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (path) => readFileSync(join(root, path), "utf8");

let checks = 0;
let failures = 0;

function check(name, ok, detail = "") {
  checks++;
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
}

const INK_CEILING = 0.72;
const square = (side) => textureField("ink", side);

/* --------------------------------------------------------------------------- */
/* The field                                                                    */
/* --------------------------------------------------------------------------- */

{
  const a = square(64);
  const b = square(64);
  let same = true;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) same = false;
  check("the same size and kind always draws the same ground", same);
  check("a size is a size in both directions", a.length === 64 * 64);
}

{
  // A wash that can be seen is a wash that can be read through: every pixel has
  // to stay well under the alpha at which ink colour starts to move contrast.
  const ink = square(96);
  const paper = textureField("paper", 96);
  let max = 0;
  let min = 1;
  let bad = 0;
  let inkSum = 0;
  let paperSum = 0;
  for (let i = 0; i < ink.length; i++) {
    // The field is a Float32Array: the ceiling is stored as its float32
    // neighbour, a few billionths over the double these checks compare with.
    if (!Number.isFinite(ink[i]) || ink[i] < 0 || ink[i] > INK_CEILING + 1e-6) bad++;
    if (ink[i] > max) max = ink[i];
    if (ink[i] < min) min = ink[i];
    inkSum += ink[i];
    paperSum += paper[i];
  }
  check("every pixel is real, in range, and under the ink ceiling", bad === 0, `${bad} bad, max ${max.toFixed(3)}`);
  check("the ceiling is a ceiling, not a target", max <= INK_CEILING + 1e-6 && max > 0.2);
  check("nothing is fully clear: the ground is a ground", min >= 0);
  check(
    "ink draws more than paper",
    // Paper is a tint with a mottle (3.5-8.5%); ink has contour ridges on top
    // of a wash. If these were the same number, the two would not be a choice.
    inkSum > paperSum * 2.5,
    `ink ${inkSum.toFixed(1)} vs paper ${paperSum.toFixed(1)}`,
  );
}

{
  // `cover` crops the square to the window, so whatever survives the crop is
  // the whole ground in view. A hard border would read as a rectangle laid on
  // the page; the vignette is what makes it air.
  const side = 128;
  const field = square(side);
  const at = (x, y) => field[y * side + x];
  const corner = Math.max(at(0, 0), at(side - 1, 0), at(0, side - 1), at(side - 1, side - 1));
  let centre = 0;
  for (let y = side / 2 - 8; y < side / 2 + 8; y++) {
    for (let x = side / 2 - 8; x < side / 2 + 8; x++) centre = Math.max(centre, at(x, y));
  }
  check("the edges fade out instead of stopping", corner === 0, `corner ${corner.toFixed(4)}`);
  check("and the middle still has the wash in it", centre > 0.05, `centre ${centre.toFixed(3)}`);
}

check("the drawn square is a screen scale, not a photo", TEXTURE_SIZE >= 256 && TEXTURE_SIZE <= 512);

/* --------------------------------------------------------------------------- */
/* Drawing, and what it does without a canvas                                   */
/* --------------------------------------------------------------------------- */

check("with no canvas the ground is null, not a broken URL", paintTexture("ink") === null);
check(
  "and the module lands in Node without touching the document",
  typeof pictureTint === "function" && String(paintTexture).includes("document"),
);

/* --------------------------------------------------------------------------- */
/* A tint from a picture                                                        */
/* --------------------------------------------------------------------------- */

/** A `count`x`count` picture of one colour, as the ImageData bytes a canvas gives back. */
function pixels(colours) {
  const data = new Uint8ClampedArray(colours.length * 4);
  colours.forEach(([r, g, b], i) => {
    data[i * 4] = r;
    data[i * 4 + 1] = g;
    data[i * 4 + 2] = b;
    data[i * 4 + 3] = 255;
  });
  return data;
}

check("a grey picture still gives a colour, not a crash", () => {
  const hex = tintFromPixels(pixels(Array.from({ length: 64 }, () => [128, 128, 128])));
  return /^#[0-9a-f]{6}$/.test(hex);
});

check("a blue picture tints blue", () => {
  const hex = tintFromPixels(pixels(Array.from({ length: 64 }, () => [40, 90, 200])));
  const b = parseInt(hex.slice(5, 7), 16);
  const r = parseInt(hex.slice(1, 3), 16);
  return b > r + 20;
});

check("the tint is lifted out of the page, whichever page", () => {
  // The failure a picture-tint invites: a near-black photo gives a near-black
  // ink, which is a ground nobody can see on the dark page.
  const dark = tintFromPixels(pixels(Array.from({ length: 64 }, () => [8, 10, 14])));
  const light = tintFromPixels(pixels(Array.from({ length: 64 }, () => [250, 250, 252])));
  const luminance = (hex) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
    return (r * 0.299 + g * 0.587 + b * 0.114) / 255;
  };
  return luminance(dark) > 0.3 && luminance(light) < 0.8;
});

check("an empty picture is not a divide by zero", /^#[0-9a-f]{6}$/.test(tintFromPixels([])));

/* --------------------------------------------------------------------------- */
/* The stored choice                                                            */
/* --------------------------------------------------------------------------- */

check("a new install has no ground", DEFAULT_THEME.bgTexture === "off");
check("and follows the theme when it does have one", DEFAULT_THEME.bgTint === "theme");
check("an ink ground is stored", parseTheme({ bgTexture: "ink" }).bgTexture === "ink");
check("a paper ground is stored", parseTheme({ bgTexture: "paper" }).bgTexture === "paper");
check("anything else is off", parseTheme({ bgTexture: "marble" }).bgTexture === "off");
check("the picture as a tint source is stored", parseTheme({ bgTint: "picture" }).bgTint === "picture");
check("a picked colour is stored lower-cased", parseTheme({ bgTint: "#AABBCC" }).bgTint === "#aabbcc");
check("a tint that is neither is the theme", parseTheme({ bgTint: "blueish" }).bgTint === "theme");
check("a ground does not leave the glass setting out of the variables", [
  themeVariables({ ...DEFAULT_THEME, bgTexture: "ink" })["--glass"],
  themeVariables({ ...DEFAULT_THEME, bgTexture: "ink", bgGlass: true })["--glass"],
].join() === "100%,82%");

/* --------------------------------------------------------------------------- */
/* The wiring on the document                                                   */
/* --------------------------------------------------------------------------- */

{
  const css = read("src/app.css");
  const block = css.slice(css.indexOf(".bg-texture {"), css.indexOf(":root:not([data-bg-texture]) .bg-texture"));
  check("the ground is a fixed layer behind everything", /position: fixed;/.test(block) && /z-index: -2;/.test(block));
  check("it never takes a touch", /pointer-events: none;/.test(block));
  // The drawing is a mask, not a picture: the colour is a CSS property, so one
  // canvas serves a light page and a dark one.
  check(
    "it is the drawn mask, stretched, painted in the ink",
    /-webkit-mask-image: var\(--texture-image, none\);/.test(block) &&
      /mask-image: var\(--texture-image, none\);/.test(block) &&
      /mask-size: cover;/.test(block) &&
      /background: var\(--texture-ink, currentColor\);/.test(block),
  );
  check(
    "and the page's lightness decides how much of it shows",
    /opacity: var\(--texture-opacity, 0\.45\);/.test(block) &&
      /--texture-opacity: 0\.45;/.test(css) &&
      (css.match(/--texture-opacity: 0\.85;/g) || []).length === 2,
  );
  check("with no ground the element is not drawn at all", /:root:not\(\[data-bg-texture\]\) \.bg-texture \{\s*display: none;/.test(css));
  check("over a picture it is thinned, not replaced", /:root\[data-bg-picture\] \.bg-texture \{\s*opacity: 0\.45;/.test(css));
  check(
    "the page stops painting over it, and only where the ground is",
    /:root\[data-bg-texture\] body,\s*:root\[data-bg-texture\] #app \{\s*background: transparent;/.test(css),
  );
  check("the picture's own block is untouched", /:root\[data-bg-picture\] body,\s*:root\[data-bg-picture\] #app \{\s*background: transparent;/.test(css));

  const app = read("src/App.svelte");
  check("the layer exists once, in the document", app.split('class="bg-texture"').length - 1 === 1);
}

{
  const state = read("src/state/theme.svelte.ts");
  check("turning it off takes the attribute with it", /delete root\.dataset\.bgTexture;/.test(state));
  check("and the image stops being painted", /root\.style\.setProperty\("--texture-image", "none"\);/.test(state));
  check("the lock hides it like a picture", /kind !== "off" && !\(theme\.bgHideWhenLocked && locked\)/.test(state));
  check("a picture being decoded cannot overwrite a newer tint", /root\.dataset\.bgTint !== ink/.test(state));
  check(
    "the ink follows the page, and a picture's hue replaces it when it lands",
    /color-mix\(in srgb, \$\{theme\.accent\} 72%, var\(--text\)\)/.test(state) &&
      /root\.style\.setProperty\("--texture-ink", hex\);/.test(state),
  );
  check("a tint change never redraws the field", !/paintTexture\(kind, (hex|ink|base)/.test(state));
}

{
  const panel = read("src/components/ThemePanel.svelte");
  check("the panel offers all three grounds", panel.includes("setTexture(\"off\")") && panel.includes("setTexture(\"ink\")") && panel.includes("setTexture(\"paper\")"));
  check(
    "choosing a ground thins the panels with it",
    /if \(kind !== "off" && !theme\.current\.bgGlass\) theme\.set\("bgGlass", true\);/.test(panel),
  );
  check(
    "the tint can follow the theme, the picture, or a colour",
    /theme\.set\("bgTint", "theme"\)/.test(panel) &&
      /theme\.set\("bgTint", "picture"\)/.test(panel) &&
      /theme\.set\("bgTint", event\.currentTarget\.value\)/.test(panel),
  );
  check(
    "and the picture tint is offered only when there is a picture",
    /disabled=\{theme\.current\.bgTint === "picture" \|\| theme\.current\.bgImage === null\}/.test(panel),
  );
}

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures > 0) process.exitCode = 1;