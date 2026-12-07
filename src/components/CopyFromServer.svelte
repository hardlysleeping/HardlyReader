<script module lang="ts">
  import { accountRows, sessionFor } from "../lib/accounts";

  /**
   * The servers a copy can be taken from.
   *
   * The account list, not the focused profile: the reader has to be on this
   * device's library to receive the copy, so the server it copies *from* is by
   * definition not the one being read. A row with no session left is listed as
   * unavailable rather than hidden — a server that was signed in yesterday and is
   * not today is a fact worth seeing.
   */
  export function copySources(): { slug: string; label: string; available: boolean }[] {
    return accountRows().map((row) => ({
      slug: row.slug,
      label: row.email === undefined || row.email === "" ? row.serverUrl : `${row.email} — ${row.serverUrl}`,
      available: sessionFor(row.slug) !== null,
    }));
  }

  /** Where the last host map was typed, so a second copy does not retype it. */
  export const HOSTMAP_KEY = "hardlyreader.copy.hostmap";

  export function readHostMap(): Record<string, string> {
    if (typeof localStorage === "undefined") return {};
    try {
      const raw = localStorage.getItem(HOSTMAP_KEY);
      if (raw === null) return {};
      const parsed = JSON.parse(raw) as unknown;
      if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
      const out: Record<string, string> = {};
      for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
        if (typeof value === "string") out[key] = value;
      }
      return out;
    } catch {
      return {};
    }
  }

  export function writeHostMap(map: Record<string, string>): void {
    if (typeof localStorage === "undefined") return;
    try {
      localStorage.setItem(HOSTMAP_KEY, JSON.stringify(map));
    } catch {
      // A full or blocked store costs a retyped address, never the copy itself.
    }
  }
</script>

<script lang="ts">
  /**
   * Copying a server's library onto this device.
   *
   * The one control in the app that moves a library *toward* this device from a
   * server, and the only caller of `api/migrate-source.ts`. It exists in this
   * panel and nowhere else for a reason: the destination is always the open local
   * library — that store is the one already open, and opening a second handle on
   * one SQLite file is corruption rather than a conflict — so the section is drawn
   * only when the window is reading this device (the panel filters it; the guard
   * at the top of the markup repeats it).
   *
   * Two presses, in this order, and never one:
   *
   * 1. **Plan** reads the account and writes nothing. It shows the feed and folder
   *    counts, the stars, and — the part that is worth the press — the feeds whose
   *    address only works from the server (`pol-ler:8088` and its kind). Those get
   *    an address field right there, because a copy that subscribed them unchanged
   *    would look successful and fetch nothing forever.
   * 2. **✓ Copy** applies the capture the plan already took, then asks the reader
   *    to redraw its tree. Changing an address clears the plan: applying a capture
   *    read before the address was typed would subscribe the old one.
   *
   * Nothing is silent. The four things a copy cannot bring are printed before the
   * confirm, the skipped counts come back from the merge, and a failure is one
   * line rather than a modal.
   */
  import { localStoreOf, type ReaderProfile } from "../api/profile";
  import {
    applyCapture,
    previewMigration,
    type MigrationResult,
    type MigrationRun,
  } from "../api/migrate-source";
  import {
    describeCopy,
    describeMigration,
    MIGRATION_UNSUPPORTED,
    type HostMap,
    type MigrationCapture,
    type MigrationPlan,
  } from "../api/migrate";
  import { transport } from "../api/transport";
  import { importCrawl } from "../api/local/refresh";
  import { reader } from "../state/reader.svelte";
  import { syncPrefs } from "./DeviceSyncPanel.svelte";

  let { profile = null }: { profile?: ReaderProfile | null } = $props();

  const sources = $derived(copySources());
  let slug = $state("");
  let includeStars = $state(true);
  let busy = $state<"plan" | "copy" | null>(null);
  let note = $state<string | null>(null);
  let problem = $state<string | null>(null);
  let plan = $state<MigrationPlan | null>(null);
  let capture = $state<MigrationCapture | null>(null);
  let addresses = $state<Record<string, string>>(readHostMap());
  let crawling = $state(false);
  /** A copy has landed in this session: the crawl is offered only then. */
  let copied = $state(false);
  let crawlNote = $state<string | null>(null);

  /** The server this copy would read, or null when none is chosen. */
  const session = $derived(slug === "" ? null : sessionFor(slug));

  /** The hosts the plan could not reach, one row each, as `host:port`. */
  const hosts = $derived.by(() => {
    const found = new Set<string>();
    for (const url of capture?.unreachable ?? []) {
      try {
        found.add(new URL(url).host);
      } catch {
        // A URL this build cannot parse is left to `unreachable`'s own sentence.
      }
    }
    return [...found].sort();
  });

  /** What the reader typed, as a host map. Empty values are left out. */
  const hostMap = $derived.by(() => {
    const map: Record<string, string> = {};
    for (const host of hosts) {
      const value = addresses[host]?.trim() ?? "";
      if (value !== "") map[host] = value;
    }
    return map as HostMap;
  });

  function run(): MigrationRun | null {
    const store = localStoreOf(profile);
    if (store === null || session === null || profile === null) return null;
    return {
      session,
      transport,
      tier: includeStars ? "stars" : "structure",
      hostMap,
      store,
      prefs: syncPrefs(),
      device: profile.label,
    };
  }

  /** An address was typed: the plan no longer describes what a copy would do. */
  function retype(host: string, event: Event): void {
    const value = (event.currentTarget as HTMLInputElement).value;
    addresses = { ...addresses, [host]: value };
    writeHostMap(addresses);
    if (plan !== null) {
      plan = null;
      capture = null;
      note = "Press Plan again to look at the new address.";
    }
  }

  async function look(): Promise<void> {
    const options = run();
    if (options === null || busy !== null) return;
    busy = "plan";
    note = null;
    problem = null;
    try {
      const preview = await previewMigration(options);
      plan = preview.plan;
      capture = preview.capture;
      note = describeMigration(preview.plan);
      if (preview.capture.problems.length > 0) problem = preview.capture.problems.join(" ");
    } catch (error) {
      problem = error instanceof Error ? error.message : "The server could not be read.";
    } finally {
      busy = null;
    }
  }

  /**
   * The pass that makes the copy readable.
   *
   * A copy carries no articles, so a library of 1,274 feeds arrives organised and
   * empty. This is `importCrawl`: every feed once through the same bounded pool a
   * wake uses, which is the only difference between it and a wake. It is offered
   * after the copy rather than run automatically, because it is the one part with
   * a cost the reader might not want to pay right now (a phone on mobile data).
   */
  async function fetchEverything(): Promise<void> {
    const store = localStoreOf(profile);
    if (store === null || crawling) return;
    crawling = true;
    crawlNote = "Fetching every feed once…";
    try {
      const report = await importCrawl({
        store,
        fetch: (url, request) => transport(url, { headers: request.headers, signal: request.signal }),
        concurrency: 6,
      });
      const failed = report.failures.length;
      crawlNote =
        `${report.added} article${report.added === 1 ? "" : "s"} from ${report.changed} ` +
        `feed${report.changed === 1 ? "" : "s"}` +
        (failed > 0 ? `; ${failed} could not be read.` : ".");
      if (report.aborted) crawlNote += " It stopped early — press again to continue.";
      await reader.loadSidebar();
    } catch (error) {
      crawlNote = error instanceof Error ? error.message : "The feeds could not be fetched.";
    } finally {
      crawling = false;
    }
  }

  async function copy(): Promise<void> {
    const options = run();
    if (options === null || capture === null || busy !== null) return;
    busy = "copy";
    note = null;
    problem = null;
    try {
      const result: MigrationResult = await applyCapture(options, capture);
      note = describeCopy(result.applied, result.conflicts.length);
      if (result.problems.length > 0) problem = result.problems.join(" ");
      plan = null;
      capture = null;
      // The library changed underneath the tree: this is the redraw.
      await reader.loadSidebar();
      copied = true;
      crawlNote = "The feeds are here and their articles are not: they arrive by being fetched.";
    } catch (error) {
      problem = error instanceof Error ? error.message : "The copy did not finish.";
    } finally {
      busy = null;
    }
  }
</script>

{#if profile === null || profile.kind !== "local"}
  <p class="hint">
    Copying a server onto this device writes into the library this window is reading. Read "On
    this device" to do it.
  </p>
{:else}
  <p class="hint">
    Feeds, folders, the sidebar's arrangement and your stars come across. Article history does not:
    the articles arrive as each feed is fetched here.
  </p>

  {#if sources.length === 0}
    <p class="hint">
      There is no server signed in to copy from. Sign one in from Accounts first, and it will be
      listed here.
    </p>
  {:else}
    <div class="row wide">
      <label class="key" for="copy-source">Copy from</label>
      <select
        id="copy-source"
        bind:value={slug}
        onchange={() => {
          plan = null;
          capture = null;
          note = null;
          problem = null;
        }}
      >
        <option value="">Choose a server…</option>
        {#each sources as source (source.slug)}
          <option value={source.slug} disabled={!source.available}>
            {source.label}{source.available ? "" : " (signed out)"}
          </option>
        {/each}
      </select>
    </div>

    <div class="row">
      <label class="key" for="copy-stars">Include starred articles</label>
      <input
        id="copy-stars"
        type="checkbox"
        bind:checked={includeStars}
        onchange={() => {
          plan = null;
          capture = null;
        }}
      />
    </div>

    <div class="row end">
      <button class="action" type="button" disabled={session === null || busy !== null} onclick={() => void look()}>
        {busy === "plan" ? "Reading…" : "Plan"}
      </button>
      <button
        class="action go"
        type="button"
        disabled={capture === null || busy !== null}
        onclick={() => void copy()}
      >
        {busy === "copy" ? "Copying…" : "✓ Copy"}
      </button>
    </div>
  {/if}

  {#if hosts.length > 0}
    <p class="hint">
      These feeds are subscribed at an address only the server can reach. Give the address they
      should use from this device, or they will subscribe here and never fetch.
    </p>
    {#each hosts as host (host)}
      <div class="row wide">
        <label class="key mono" for={`copy-host-${host}`}>{host}</label>
        <input
          id={`copy-host-${host}`}
          type="text"
          placeholder="host:port"
          value={addresses[host] ?? ""}
          onchange={(event) => retype(host, event)}
        />
      </div>
    {/each}
  {/if}

  {#if plan !== null}
    <p class="lede">{describeMigration(plan)}</p>
    <ul class="warnings">
      {#each plan.warnings as warning (warning)}
        <li>{warning}</li>
      {/each}
      {#each MIGRATION_UNSUPPORTED as line (line)}
        <li>{line}</li>
      {/each}
    </ul>
  {/if}

  {#if note !== null}
    <p class="hint" role="status">{note}</p>
  {/if}

  {#if copied}
    <div class="row end">
      <button class="action" type="button" disabled={crawling} onclick={() => void fetchEverything()}>
        {crawling ? "Fetching…" : "Fetch the articles now"}
      </button>
    </div>
  {/if}
  {#if crawlNote !== null}
    <p class="hint" role="status">{crawlNote}</p>
  {/if}
  {#if problem !== null}
    <p class="hint bad" role="status">{problem}</p>
  {/if}

  <p class="hint">
    Nothing is written to the server. The copy only reads it, and a feed or folder already here is
    left as it is.
  </p>
{/if}

<style>
  .row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 5px 0;
  }

  .row.wide {
    flex-wrap: wrap;
    row-gap: 4px;
  }

  .row.end {
    justify-content: flex-start;
    margin-top: 6px;
    padding-top: 8px;
    border-top: 1px solid var(--border-soft);
  }

  .key {
    flex: 1 1 auto;
    min-width: 0;
    color: var(--text-dim);
  }

  .mono {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 12px;
  }

  select,
  input[type="text"] {
    min-width: 0;
    max-width: 100%;
    padding: 5px 7px;
    border: 1px solid var(--border);
    border-radius: 7px;
    background: var(--surface-2, transparent);
    color: var(--text);
    font: inherit;
  }

  .action {
    padding: 6px 12px;
    border: 1px solid var(--border);
    border-radius: 8px;
    background: transparent;
    color: var(--text);
    font: inherit;
    cursor: pointer;
  }

  .action.go {
    border-color: var(--accent);
    color: var(--accent);
  }

  .action:disabled {
    opacity: 0.45;
    cursor: default;
  }

  .lede {
    margin: 8px 0 2px;
    color: var(--text);
    font-size: 13px;
  }

  .warnings {
    margin: 2px 0 6px;
    padding-left: 16px;
    color: var(--text-dim);
    font-size: 12px;
    line-height: 1.45;
  }

  .bad {
    color: var(--danger, #e0655b);
  }
</style>
