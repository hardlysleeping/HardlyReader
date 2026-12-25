/**
 * Feeds grouped by the site they come from.
 *
 * A subscription knows where its XML is fetched from (`url`) and, when the feed
 * says so, its own web page (`htmlUrl`). Person feeds from one site share both,
 * so the site is the source; the category labels FreshRSS carries are folders
 * the reader arranged, not sources. The grouping is pure so the sidebar and the
 * reader cannot disagree about which source a feed belongs to, and so the rule
 * can be argued with in a test that never opens a feed.
 */
import type { Subscription } from "../api/freshrss";

export interface SourceGroup {
  /** Stable key for this source, safe to use in a stream id. */
  key: string;
  /** What the sidebar draws: the site's name without `www.` or its suffix. */
  label: string;
  feeds: Subscription[];
}

/** Synthetic stream prefix for all the posts of one source's feeds. */
export const SOURCE_PREFIX = "source:";
/** The fallback bucket when a feed carries no usable site address. */
export const OTHER_SOURCE = "other";

/**
 * Hosts that are an aggregator or this machine's own network rather than the
 * publisher. Pol-ler serves its generated feeds from its own host and FreshRSS
 * may be reached on a container name or a tailnet address; grouping every one
 * of those under one name would hide the sites the reader actually follows.
 */
function isAggregatorHost(host: string): boolean {
  const bare = host.replace(/^www\./, "");
  if (bare === "pol-ler" || bare.startsWith("pol-ler.")) return true;
  if (bare === "localhost" || bare === "::1" || bare.startsWith("127.")) return true;
  if (bare.startsWith("10.") || bare.startsWith("192.168.")) return true;
  if (/^172\.(?:1[6-9]|2\d|3[01])\./.test(bare)) return true;
  if (bare.endsWith(".local") || bare.endsWith(".internal")) return true;
  if (bare.endsWith(".ts.net")) return true;
  // A bare name has no TLD, so it is a container or intranet host.
  return !bare.includes(".");
}

/**
 * A host found inside an aggregator URL.
 *
 * Some generated feeds are addressed by query (`?site=famousboard.com`) or by a
 * path segment that is a domain (`/famousboard.com/feed`). Those are worth
 * reading when the direct host is the aggregator; anything else about the
 * aggregator URL is not.
 */
function hostInsideAggregatorUrl(value: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return null;
  }
  const candidates: string[] = [];
  for (const name of ["site", "source", "url", "feed", "host", "domain"]) {
    const raw = parsed.searchParams.get(name);
    if (raw !== null) candidates.push(raw);
  }
  for (const segment of parsed.pathname.split("/")) {
    if (segment.includes(".")) candidates.push(segment);
  }
  for (const candidate of candidates) {
    let host: string | null = candidate;
    try {
      const asUrl = new URL(candidate.includes("://") ? candidate : `https://${candidate}`);
      host = asUrl.hostname;
    } catch {
      continue;
    }
    host = normalizeHost(host);
    if (host !== null && !isAggregatorHost(host)) return host;
  }
  return null;
}

function normalizeHost(host: string): string | null {
  const trimmed = host.trim().toLowerCase().replace(/\.$/, "");
  if (trimmed === "") return null;
  return trimmed.replace(/^(?:www|m|mobile)\./, "");
}

function hostOfUrl(raw: string | undefined): string | null {
  const value = raw?.trim();
  if (value === undefined || value === "" || value.startsWith("feed/")) return null;
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  return normalizeHost(parsed.hostname);
}

/** The publisher host behind a feed, ignoring an aggregator when a real site is known. */
export function feedHost(feed: Pick<Subscription, "url" | "htmlUrl">): string | null {
  const candidates = [feed.htmlUrl, feed.url];
  let fallback: string | null = null;
  for (const candidate of candidates) {
    const host = hostOfUrl(candidate);
    if (host === null) continue;
    if (!isAggregatorHost(host)) return host;
    if (fallback === null) fallback = host;
    const inside = candidate === undefined ? null : hostInsideAggregatorUrl(candidate);
    if (inside !== null) return inside;
  }
  return fallback;
}

/** The registrable site a host belongs to: `www.famousboard.com` -> `famousboard.com`. */
export function siteOfHost(host: string): string {
  const labels = host.split(".");
  if (labels.length <= 2) return host;
  const last = labels[labels.length - 1] ?? "";
  const secondLast = labels[labels.length - 2] ?? "";
  const countrySecond = ["co", "com", "org", "net", "ac", "gov", "edu"];
  if (last.length === 2 && countrySecond.includes(secondLast)) {
    return labels.slice(-3).join(".");
  }
  return labels.slice(-2).join(".");
}

function labelOfHost(host: string): string {
  const site = siteOfHost(host);
  const labels = site.split(".");
  if (labels.length === 2) return labels[0] ?? site;
  // A three-label site is a country suffix (`bbc.co.uk`): the name is the first.
  return labels[0] ?? site;
}

/** The source a feed belongs to, as a stable key and a display label. */
export function sourceOfFeed(feed: Pick<Subscription, "url" | "htmlUrl">): {
  key: string;
  label: string;
} {
  const host = feedHost(feed);
  if (host === null || isAggregatorHost(host)) return { key: OTHER_SOURCE, label: "Other" };
  const site = siteOfHost(host);
  return { key: site, label: labelOfHost(host) };
}

/** The stream id for one source's combined posts. */
export function sourceStreamId(source: Pick<SourceGroup, "key">): string {
  return `${SOURCE_PREFIX}${source.key}`;
}

/** True when a stream id names a source rather than a feed, label or list. */
export function isSourceStream(streamId: string): boolean {
  return streamId.startsWith(SOURCE_PREFIX);
}

/** The source key inside a synthetic source stream id. */
export function sourceKeyOfStream(streamId: string): string {
  return streamId.startsWith(SOURCE_PREFIX) ? streamId.slice(SOURCE_PREFIX.length) : "";
}

/**
 * Every source with its feeds.
 *
 * Sources are ordered by how many feeds they carry, most first, then by name.
 * A feed's count is passed in rather than read here so the caller can use the
 * live number the sidebar draws; the source order itself never depends on it.
 * Feeds inside a source are ordered by that count, most articles first, then
 * by title so equal counts stay in one stable order.
 */
export function groupSources(
  feeds: readonly Subscription[],
  countOf: (feed: Subscription) => number = () => 0,
): SourceGroup[] {
  const groups = new Map<string, { key: string; label: string; feeds: Subscription[] }>();
  // The same feed can arrive through two categories; a source lists it once.
  const seen = new Set<string>();
  for (const feed of feeds) {
    if (seen.has(feed.id)) continue;
    seen.add(feed.id);
    const source = sourceOfFeed(feed);
    const group = groups.get(source.key) ?? { key: source.key, label: source.label, feeds: [] };
    group.feeds.push(feed);
    groups.set(source.key, group);
  }
  const value = [...groups.values()].map((group) => ({
    ...group,
    feeds: [...group.feeds].sort((a, b) => {
      const difference = countOf(b) - countOf(a);
      if (difference !== 0) return difference;
      return a.title.localeCompare(b.title);
    }),
  }));
  value.sort((a, b) => {
    const difference = b.feeds.length - a.feeds.length;
    if (difference !== 0) return difference;
    return a.label.localeCompare(b.label);
  });
  return value;
}

/** The feeds that belong to a source stream id. */
export function feedsOfSource(
  feeds: readonly Subscription[],
  streamId: string,
): Subscription[] {
  if (!isSourceStream(streamId)) return [];
  const key = sourceKeyOfStream(streamId);
  const seen = new Set<string>();
  const result: Subscription[] = [];
  for (const feed of feeds) {
    if (seen.has(feed.id)) continue;
    if (sourceOfFeed(feed).key !== key) continue;
    seen.add(feed.id);
    result.push(feed);
  }
  return result;
}
