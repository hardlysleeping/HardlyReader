/**
 * The reading list, in the shape the sidebar is showing.
 *
 * The reading list is every post on the account, newest first — but "every" is
 * the server's answer, not the reader's. A hidden category, a pin view that
 * leaves one thing out, or a feed that is no longer subscribed still has posts
 * in that stream, and drawing them under a tree that says the feed is not there
 * is the same list twice with two different answers.
 *
 * So `reader.listItems` filters the rows to the feeds the sidebar is showing,
 * then orders what is left by publication and drops repeats. This module is the
 * last two steps, pure and offline: given the posts and the feeds that may
 * appear, it returns what the reader should see.
 *
 * **Duplicates are real.** Two accounts subscribed to the same feed emit the
 * same entry with two different composed ids (`mergePages` only dedupes inside
 * one account), and the same post can arrive from a feed and from a category
 * fetch. The address the post names for itself is the identity: canonical first,
 * then alternate, and only for a post that names no address at all does the
 * title and its own time stand in.
 */

import type { StreamItem } from "../api/freshrss";

/** When the post says it was published, in milliseconds. */
function publishedAt(item: StreamItem): number {
  if (item.timestampUsec !== undefined) {
    const usec = Number(item.timestampUsec);
    if (Number.isFinite(usec)) return usec / 1000;
  }
  return (item.published ?? 0) * 1000;
}

/**
 * The post's own identity, or `null` for one that says nothing about itself.
 *
 * A link is the strongest claim a post makes: two rows pointing at the same
 * address are the same thing however they were fetched. A post with no address
 * still needs an identity, or a feed of untitled notes would collapse to one
 * row; title and publication time is the best a row with no link can offer, and
 * a post that has neither is left alone rather than merged with its neighbours.
 */
export function postKey(item: StreamItem): string | null {
  const href = (item.canonical?.[0]?.href ?? item.alternate?.[0]?.href ?? "").trim();
  if (href !== "") return `link:${href}`;
  const title = (item.title ?? "").trim().toLowerCase();
  if (title === "") return null;
  return `title:${title}@${publishedAt(item)}`;
}

/**
 * What the reading list draws: newest first, one row per post.
 *
 * Sorted here rather than trusted from the server because a merged column is
 * grouped by account before it reaches this list, so concatenating sections is
 * not chronological. Ties break on the id, which is stable within a page, so
 * two posts published in the same second cannot swap places between renders.
 */
export function readingListOrder(items: StreamItem[]): StreamItem[] {
  const seen = new Set<string>();
  const kept: StreamItem[] = [];
  for (const item of items) {
    const key = postKey(item);
    if (key !== null) {
      if (seen.has(key)) continue;
      seen.add(key);
    }
    kept.push(item);
  }
  return kept.sort((left, right) => {
    const byTime = publishedAt(right) - publishedAt(left);
    if (byTime !== 0) return byTime;
    return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
  });
}