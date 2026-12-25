/**
 * The open post's per-article switch, for the phone's top bar.
 *
 * On a phone the article toolbar sits along the bottom edge, where the most
 * important per-post action is hard to spot and easy to miss. The view's
 * `PhoneHeader` therefore draws the same switch at the top of the article, next
 * to settings and add feed. Both buttons are the same operation on the same
 * `ReaderPane`, so this store is the one hand-off: the pane reports what the
 * open post can do and how the switch is doing, and the header draws and
 * presses it. No second copy of the choice lives here.
 *
 * A phone only ever has one article pane mounted, so one report is enough;
 * teardown clears it so a closed article never leaves a stale switch behind.
 */

export interface ArticleSwitchReport {
  /** Whether this post has a page that can be fetched. */
  available: boolean;
  /** Whether the full article, rather than the feed's text, is on screen. */
  showingArticle: boolean;
  /** A fetch for this post is in flight. */
  fetching: boolean;
  /** Ask the pane for the other text, exactly as its toolbar button does. */
  toggle: () => void;
}

class ArticleSwitchState {
  available = $state(false);
  showingArticle = $state(false);
  fetching = $state(false);
  private toggleFn = $state<(() => void) | null>(null);

  report(next: ArticleSwitchReport): void {
    this.available = next.available;
    this.showingArticle = next.showingArticle;
    this.fetching = next.fetching;
    this.toggleFn = next.toggle;
  }

  /** The pane went away: there is nothing left to toggle. */
  clear(): void {
    this.available = false;
    this.showingArticle = false;
    this.fetching = false;
    this.toggleFn = null;
  }

  /** One press, through the pane's own toggle. */
  toggle(): void {
    if (!this.available || this.fetching) return;
    this.toggleFn?.();
  }
}

export const articleSwitch = new ArticleSwitchState();
