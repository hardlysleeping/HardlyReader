/**
 * The procedural ground: a soft ink wash, drawn once, in the place a
 * photograph would go.
 *
 * A reader with no wallpaper had a flat page. The picture treatment already
 * knows how to make a ground feel like a surface — blur, a dimming veil, a
 * bloom on the highlights, panels thinned to let it through — but all of it
 * needed a photo to work on. This is the same slot, filled by arithmetic: a
 * domain-warped value-noise field, its 0.5 contour taken as the ink, everything
 * else left alone. Organic because the warp folds the noise back over itself,
 * not because anything moves.
 *
 * One rasterisation per choice, then a data URL on the document. Nothing here
 * runs per frame: the picture behind a scrolling list is fixed, and a shader
 * painting 60 frames a second of a texture nobody is looking at is a battery
 * bill, not a look.
 *
 * The pure half is exported so the field can be checked in Node; the drawing
 * half is guarded, because it needs a canvas.
 */

/** Ink: contour ridges. Paper: a flat mottle, no edges. */
export type TextureKind = "ink" | "paper";

/**
 * The square a texture is drawn at, in pixels.
 *
 * `cover` stretches it across the window, so this is a resolution, not a size:
 * 384 across a 1440px pane is a 3.75x upscale of something already smooth, which
 * reads as air rather than as pixels. Larger costs a linear amount of time for
 * detail that the 20px blur would eat anyway.
 */
export const TEXTURE_SIZE = 384;

/**
 * Noise cells across the square.
 *
 * The whole character is here: 8 cells is a weather map, 96 is static. 24 is
 * roughly one cell per 90px of a desktop pane — a fold you can see while
 * scrolling past it, not a pattern you can count.
 */
export const TEXTURE_CELLS = 24;

/** How far the field is folded before it is sampled. Small numbers: this is air, not marble. */
const WARP = 2.6;

/**
 * The ceiling on the mask's alpha.
 *
 * The drawing carries no colour (it is a mask; the ink is a CSS colour on top of
 * it), so this is the most opaque any pixel may be — reached only on the contour
 * ridges. The light page thins the whole layer again (`--texture-opacity`),
 * because dark ink on a white page needs a fraction of the alpha that a light
 * ink needs on a black one to read as the same amount of ground.
 */
export const INK_CEILING = 0.72;

function smooth(t: number): number {
  return t * t * (3 - 2 * t);
}

/** A value lattice: the same coordinates always give the same number. */
function value(x: number, y: number, period: number, seed: number): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = smooth(x - x0);
  const fy = smooth(y - y0);
  const wrap = (n: number) => ((n % period) + period) % period;
  const top = lattice(wrap(x0), wrap(y0), seed) * (1 - fx) + lattice(wrap(x0 + 1), wrap(y0), seed) * fx;
  const bottom =
    lattice(wrap(x0), wrap(y0 + 1), seed) * (1 - fx) + lattice(wrap(x0 + 1), wrap(y0 + 1), seed) * fx;
  return top * (1 - fy) + bottom * fy;
}

/** One lattice corner, 0..1. An integer hash, so nothing depends on call order. */
function lattice(x: number, y: number, seed: number): number {
  let h = Math.imul(x, 0x27d4eb2d) ^ Math.imul(y, 0x165667b1) ^ Math.imul(seed, 0x9e3779b1);
  h ^= h >>> 15;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Octaves of `value`, halving in amplitude: the usual fractal sum. */
function fbm(x: number, y: number, period: number, seed: number, octaves: number): number {
  let sum = 0;
  let amplitude = 1;
  let total = 0;
  let px = x;
  let py = y;
  let pc = period;
  for (let i = 0; i < octaves; i++) {
    sum += amplitude * value(px, py, pc, seed + i * 101);
    total += amplitude;
    amplitude *= 0.5;
    px *= 2;
    py *= 2;
    pc *= 2;
  }
  return sum / total;
}

/**
 * The field, as alpha in 0..1 for every pixel of a `size` square.
 *
 * The square fades to nothing along its own border. `cover` crops a square to a
 * window, so the edges that survive were never going to meet; fading them means
 * the wash lands as a wash instead of as a rectangle with a line where it stops.
 */
export function textureField(kind: TextureKind, size = TEXTURE_SIZE): Float32Array {
  const out = new Float32Array(size * size);
  const step = TEXTURE_CELLS / size;
  const seed = kind === "paper" ? 41 : 7;
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const u = px * step;
      const v = py * step;
      // Fold the sample point itself, so the cells bend into each other.
      const wx = u + WARP * (fbm(u * 0.5 + 3.1, v * 0.5 + 7.4, TEXTURE_CELLS, seed + 31, 2) - 0.5);
      const wy = v + WARP * (fbm(u * 0.5 + 11.7, v * 0.5 + 1.9, TEXTURE_CELLS, seed + 67, 2) - 0.5);
      let alpha: number;
      if (kind === "ink") {
        // The ridge is the contour a Voronoi cell would have: `1 - |2v - 1|`
        // peaks where the field crosses a half, so what is drawn is where two
        // flows meet rather than a blob at the top of the field.
        const ridge = 1 - Math.abs(2 * fbm(wx, wy, TEXTURE_CELLS, seed, 4) - 1);
        const wash = fbm(u * 0.22 + 5.3, v * 0.22 + 2.7, TEXTURE_CELLS, seed + 13, 2);
        alpha = 0.08 + 0.14 * wash + 0.52 * ridge * ridge * ridge;
      } else {
        // Paper has no contour: the ground is tinted evenly and the mottle is
        // there to stop a large flat area from banding on an 8-bit panel.
        alpha = 0.07 + 0.16 * fbm(wx * 0.5, wy * 0.5, TEXTURE_CELLS, seed, 3);
      }
      // Square vignette, not a radial one: a radial fade over a cropped square
      // leaves dark corners and a lit middle, which reads as a spotlight.
      //
      // Measured from the pixel, not from the normalised coordinate, so the
      // outermost row is exactly zero: a fade that is merely *nearly* zero
      // still lands a hairline where the ground stops.
      const inset = Math.min(px, py, size - 1 - px, size - 1 - py) / (size * 0.08);
      const fade = smooth(Math.min(1, inset));
      out[py * size + px] = Math.min(INK_CEILING, Math.max(0, alpha * fade));
    }
  }
  return out;
}

/* ------------------------------------------------------------------------- */
/* Drawing                                                                   */
/* ------------------------------------------------------------------------- */

/**
 * The drawn texture, as a `data:` URL, or `null` where there is no canvas.
 *
 * White pixels and an alpha channel: what is drawn is a *mask*, not a picture.
 * The colour arrives as `--texture-ink`, which is a CSS colour, so the ground
 * follows the palette (`--text` is near-black on the light page and near-white
 * on the dark one) and a tint change costs one property write instead of a
 * redraw.
 *
 * Cached: the sliders beside it (blur, dim, bloom) re-apply the theme on every
 * input event, and regenerating a 147k-pixel field for a blur change would make
 * a slider stutter for a ground that did not change.
 */
const drawn = new Map<string, string>();

export function paintTexture(kind: TextureKind, size = TEXTURE_SIZE): string | null {
  const key = `${kind}|${size}`;
  const known = drawn.get(key);
  if (known !== undefined) return known;
  if (typeof document === "undefined") return null;
  const field = textureField(kind, size);
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d");
  if (context === null) return null;
  const image = context.createImageData(size, size);
  for (let i = 0; i < field.length; i++) {
    const at = i * 4;
    image.data[at] = 255;
    image.data[at + 1] = 255;
    image.data[at + 2] = 255;
    image.data[at + 3] = Math.round(field[i] * 255);
  }
  context.putImageData(image, 0, 0);
  const url = canvas.toDataURL("image/png");
  // Two grounds in play at most (one shown, one just replaced); a tint change
  // never redraws, so the cache cannot grow with the colour picker.
  if (drawn.size > 2) drawn.clear();
  drawn.set(key, url);
  return url;
}

/* ------------------------------------------------------------------------- */
/* Tint from a picture                                                       */
/* ------------------------------------------------------------------------- */

function toHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h: number;
  if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) / 6;
  else if (max === gn) h = ((bn - rn) / d + 2) / 6;
  else h = ((rn - gn) / d + 4) / 6;
  return [h, s, l];
}

function fromHsl(h: number, s: number, l: number): string {
  const hue = (p: number, q: number, t: number): number => {
    let x = t;
    if (x < 0) x += 1;
    if (x > 1) x -= 1;
    if (x < 1 / 6) return p + (q - p) * 6 * x;
    if (x < 1 / 2) return q;
    if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6;
    return p;
  };
  if (s === 0) {
    const v = Math.round(l * 255);
    return `#${v.toString(16).padStart(2, "0").repeat(3)}`;
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const to = (n: number) => Math.round(n * 255).toString(16).padStart(2, "0");
  return `#${to(hue(h + 1 / 3, q, p))}${to(hue(h, q, p))}${to(hue(h - 1 / 3, q, p))}`;
}

/**
 * The hue of a picture, as an ink colour.
 *
 * A photograph averages to grey — a sky, a room, a face are mostly neutral, so
 * a plain mean gives a tint that is not a colour at all. Each pixel is weighted
 * by how far it sits off its own grey, which finds the colour the picture is
 * *about* rather than the colour it mostly is.
 *
 * Lightness and saturation are then clamped into a range that survives being
 * laid at 5-34% alpha over a page: a near-black tint is invisible on the dark
 * page, and a near-white one is invisible on the light page.
 */
export function tintFromPixels(data: ArrayLike<number>): string {
  let total = 0;
  let r = 0;
  let g = 0;
  let b = 0;
  for (let i = 0; i + 3 < data.length; i += 4) {
    const red = data[i];
    const green = data[i + 1];
    const blue = data[i + 2];
    const chroma = Math.max(red, green, blue) - Math.min(red, green, blue);
    // +12 keeps a grey picture from dividing by zero and gives flat photos a
    // neutral answer instead of no answer.
    const weight = chroma + 12;
    r += red * weight;
    g += green * weight;
    b += blue * weight;
    total += weight;
  }
  if (total === 0) return "#613583";
  const [h, s, l] = toHsl(r / total, g / total, b / total);
  return fromHsl(h, Math.min(0.62, Math.max(0.24, s * 1.6)), Math.min(0.68, Math.max(0.42, l)));
}

const sampled = new Map<string, string>();

/** The tint of a stored picture, decoded once per data URL. */
export function pictureTint(dataUrl: string): Promise<string | null> {
  const known = sampled.get(dataUrl);
  if (known !== undefined) return Promise.resolve(known);
  if (typeof document === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = 24;
        canvas.height = 24;
        const context = canvas.getContext("2d", { willReadFrequently: true });
        if (context === null) return resolve(null);
        context.drawImage(image, 0, 0, 24, 24);
        const hex = tintFromPixels(context.getImageData(0, 0, 24, 24).data);
        if (sampled.size > 4) sampled.clear();
        sampled.set(dataUrl, hex);
        resolve(hex);
      } catch {
        // A tainted or unreadable picture is not worth a dialog; the theme's
        // own accent is still a tint.
        resolve(null);
      }
    };
    image.onerror = () => resolve(null);
    image.src = dataUrl;
  });
}