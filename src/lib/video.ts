/**
 * Direct video, from what a feed actually declared.
 *
 * A clip is either an explicit video enclosure / Media RSS item, or a
 * `<video>`/`<source>` in the post's own markup. Embed players and pages are
 * deliberately absent: nothing here opens an iframe or fetches a link.
 *
 * Every URL is resolved to an absolute http(s) address before it is handed
 * back, so a relative `src` in feed HTML is usable and an unsafe scheme never
 * reaches a player.
 */

export const VIDEO_MAX_ITEMS = 500;

export interface VideoSource {
  url: string;
  type?: string;
  poster?: string;
}

export interface VideoItem {
  alternate?: { href: string }[] | null;
  canonical?: { href: string }[] | null;
  content?: { content: string } | null;
  summary?: { content: string } | null;
  enclosure?: { href: string; type?: string }[] | null;
  media?: {
    thumbnail?: { url: string }[] | null;
    content?: { url: string; type?: string }[] | null;
  } | null;
}

const VIDEO_EXT = /\.(?:mp4|m4v|webm|mov|ogv|ogg)$/i;
const IMAGE_EXT = /\.(?:jpe?g|png|gif|webp|avif)$/i;

function decode(value: string): string {
  return value
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">");
}

/**
 * Tokenize a tag's attribute list and return the ones that carry values.
 *
 * Scanning names at tag level (rather than a regex per sought name) keeps
 * `data-src` from reading as `src` and stops a `src=` inside another quoted
 * value from matching.
 */
function tagAttributes(source: string): Record<string, string> {
  const attributes: Record<string, string> = {};
  const body = source.replace(/\/\s*$/, "");
  const pattern = /([^\s"'<>/=]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(body)) !== null) {
    const name = (match[1] ?? "").toLowerCase();
    const value = match[2] ?? match[3] ?? match[4] ?? "";
    attributes[name] = decode(value).trim();
  }
  return attributes;
}

function attr(attributes: Record<string, string>, name: string): string | null {
  const value = attributes[name];
  return value === undefined ? null : value;
}

function baseOf(item: VideoItem): string | null {
  const href = item.alternate?.[0]?.href ?? item.canonical?.[0]?.href ?? "";
  return href === "" ? null : href;
}

function resolve(raw: string | null | undefined, base: string | null): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = decode(raw).trim();
  if (trimmed === "") return null;
  if (/^(?:javascript|vbscript|data|blob|file):/i.test(trimmed)) return null;
  try {
    const url = new URL(trimmed, base ?? undefined);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.toString();
  } catch {
    return null;
  }
}

function isVideoType(type: string | undefined): boolean {
  return typeof type === "string" && type.trim().toLowerCase().startsWith("video/");
}

function isImageType(type: string | undefined): boolean {
  return typeof type === "string" && type.trim().toLowerCase().startsWith("image/");
}

function isAudioType(type: string | undefined): boolean {
  return typeof type === "string" && type.trim().toLowerCase().startsWith("audio/");
}

function looksVideoUrl(url: string): boolean {
  try {
    return VIDEO_EXT.test(new URL(url).pathname);
  } catch {
    return false;
  }
}

function looksImageUrl(url: string): boolean {
  try {
    return IMAGE_EXT.test(new URL(url).pathname);
  } catch {
    return false;
  }
}

function posterOf(item: VideoItem, base: string | null): string | undefined {
  for (const thumb of item.media?.thumbnail ?? []) {
    const url = resolve(thumb?.url, base);
    if (url !== null && !looksVideoUrl(url)) return url;
  }
  for (const enclosure of item.enclosure ?? []) {
    if (!enclosure) continue;
    if (isVideoType(enclosure.type) || isAudioType(enclosure.type)) continue;
    const url = resolve(enclosure.href, base);
    if (url === null) continue;
    if (!isImageType(enclosure.type) && !looksImageUrl(url)) continue;
    return url;
  }
  return undefined;
}

function declaredVideo(item: VideoItem, base: string | null): VideoSource | null {
  for (const enclosure of item.enclosure ?? []) {
    if (!enclosure) continue;
    const url = resolve(enclosure.href, base);
    if (url === null) continue;
    if (isAudioType(enclosure.type) || isImageType(enclosure.type)) continue;
    if (!isVideoType(enclosure.type) && !looksVideoUrl(url)) continue;
    const type = enclosure.type?.trim();
    return type ? { url, type } : { url };
  }
  for (const content of item.media?.content ?? []) {
    if (!content) continue;
    const url = resolve(content.url, base);
    if (url === null) continue;
    if (isAudioType(content.type) || isImageType(content.type)) continue;
    if (!isVideoType(content.type) && !looksVideoUrl(url)) continue;
    const type = content.type?.trim();
    return type ? { url, type } : { url };
  }
  return null;
}

/**
 * Every direct video in a fragment of feed HTML, in document order.
 *
 * A `<video>` is followed until its closing tag; a `<source>` only counts while
 * inside one. Audio and images are ignored, and a `<video src>` needs an
 * http(s) address just like an enclosure.
 */
function scanHtml(html: string | null | undefined, base: string | null): VideoSource[] {
  if (typeof html !== "string" || html === "") return [];
  const found: VideoSource[] = [];
  const seen = new Set<string>();
  const add = (source: VideoSource): void => {
    if (seen.has(source.url)) return;
    seen.add(source.url);
    found.push(source);
  };
  let inside = false;
  let poster: string | undefined;
  const tokens = /<(\/?)video\b([^>]*)>|<source\b([^>]*)>/gi;
  let match: RegExpExecArray | null;
  while ((match = tokens.exec(html)) !== null) {
    if (match[3] !== undefined) {
      if (!inside) continue;
      const attributes = tagAttributes(match[3]);
      const src = attr(attributes, "src");
      const type = attr(attributes, "type") ?? undefined;
      if (isImageType(type) || isAudioType(type)) continue;
      const url = resolve(src, base);
      if (url === null) continue;
      add(type ? { url, type, ...(poster ? { poster } : {}) } : { url, ...(poster ? { poster } : {}) });
      continue;
    }
    const closing = match[1] === "/";
    if (closing) {
      inside = false;
      poster = undefined;
      continue;
    }
    const attributes = tagAttributes(match[2]);
    const selfClosing = /\/\s*$/.test(match[2]);
    const declaredPoster = attr(attributes, "poster");
    const resolvedPoster = resolve(declaredPoster, base) ?? undefined;
    if (selfClosing) {
      inside = false;
      poster = undefined;
    } else {
      inside = true;
      poster = resolvedPoster;
    }
    const src = attr(attributes, "src");
    const url = resolve(src, base);
    if (url === null) continue;
    add(resolvedPoster ? { url, poster: resolvedPoster } : { url });
  }
  return found;
}

/** The body's own direct clips, used to avoid drawing one twice. */
export function videoSourcesIn(html: string | null | undefined, base: string | null): VideoSource[] {
  return scanHtml(html, base);
}

/** The first playable direct clip for a post, or null when it has none. */
export function videoOf(item: VideoItem | null | undefined): VideoSource | null {
  if (!item) return null;
  const base = baseOf(item);
  const poster = posterOf(item, base);
  const declared = declaredVideo(item, base);
  if (declared !== null) {
    return poster ? { ...declared, poster } : declared;
  }
  for (const html of [item.content?.content, item.summary?.content]) {
    const first = scanHtml(html, base)[0];
    if (first !== undefined) {
      return first.poster === undefined && poster !== undefined ? { ...first, poster } : first;
    }
  }
  return null;
}
