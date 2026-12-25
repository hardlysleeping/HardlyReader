<script lang="ts">
  /**
   * The settings panel: every preference the app has, in one place.
   *
   * Before this there were three surfaces — the gear's popover in the bar, the
   * Aa panel beside it, and the account's own sheet — and a phone had to reach
   * into all of them. Each was sized for a pointer: 268px wide, anchored under a
   * 28px glyph, capped at 72vh. On a phone that is a popover opened by a menu
   * row, which is a lot of precision asked of a thumb.
   *
   * So this file is the frame, not the settings. Nothing here is a control the
   * app did not already have: each section mounts the component that owns those
   * rows — `ThemePanel` for appearance, layout and the sync interval,
   * `ReadingPanel` for the Aa rows, `AccountsBody` for the account list,
   * `CloudAccountPanel` for the HardlyReader account itself. Two copies of
   * a slider is how the same setting ends up with two answers, so the rule is
   * one control per setting and this panel borrows all of them.
   *
   * It is a full-screen sheet under 700px, where the window is the sheet, and a
   * wide panel above it, where there is room for one. Sections are native
   * `<details>`: open and shut by keyboard, announced as disclosures, and still
   * working if this file's script never runs.
   */
  import AccountsBody from "./AccountsBody.svelte";
  import CloudAccountPanel from "./CloudAccountPanel.svelte";
  import DeviceSyncPanel from "./DeviceSyncPanel.svelte";
  import ExtensionsPanel from "./ExtensionsPanel.svelte";
  import FeaturesPanel from "./FeaturesPanel.svelte";
  import IconsPanel from "./IconsPanel.svelte";
  import RemovedPanel from "./RemovedPanel.svelte";
  import IndentControl from "./IndentControl.svelte";
  import MessagesPanel from "./MessagesPanel.svelte";
  import PostListPanel from "./PostListPanel.svelte";
  import GesturesPanel from "./GesturesPanel.svelte";
  import ReadingPanel from "./ReadingPanel.svelte";
  import BodyPanel from "./BodyPanel.svelte";
  import CopyFromServer from "./CopyFromServer.svelte";
  import ThemePanel from "./ThemePanel.svelte";
  import { exportFeedsOpml, importFeedsFile } from "../lib/feeds-io";
  import { APP_VERSION } from "../lib/version";
  import { openExternal } from "../lib/open-external";
  import { showsDeviceSync } from "../state/device-sync.svelte";
  import { showsSavedText } from "../state/bodies.svelte";
  import { cloudAccount } from "../state/cloud-account.svelte";
  import { inbox } from "../state/inbox.svelte";
  import { layout } from "../state/layout.svelte";
  import { reader } from "../state/reader.svelte";

  let {
    open = $bindable(false),
    name = "",
    server = "",
    onaddaccount,
    onsignout,
  }: {
    /** Whether the panel is up. The header owns it, so the sheet and the bar agree. */
    open?: boolean;
    /** The account's display name, as the bar shows it. */
    name?: string;
    /** The server this window is signed in to, exactly as it was entered. */
    server?: string;
    /** Opens the login form without dropping the account in use. */
    onaddaccount?: () => void;
    onsignout?: () => void;
  } = $props();

  type SectionId = "accounts" | "features" | "extensions" | "account" | "messages" | "feeds" | "removed" | "appearance" | "icons" | "reading" | "list" | "gestures" | "layout" | "bodies" | "refreshing" | "device-sync" | "copy" | "about";

  /**
   * The sections, in the order someone looks for them: who I am, what is in the
   * list, what it looks like, how it reads, how it is laid out, when it fetches,
   * how it reaches the other device, and what version this is. Accounts first
   * because it is the one that has to be found when something is wrong.
   *
   * The word **Sync** means one thing: reaching the other device. The interval
   * row is **Refreshing** — it is about fetching feeds on this machine and always
   * was, and two rows called Sync is how a reader concludes the paid feature is
   * already on.
   *
   * `phone` marks a section only a phone draws. There are two: Feeds, which
   * holds Import and Export for the sidebar's footer on a phone held upright,
   * where that footer has no room for them (see `compressedFooter` in `Sidebar`),
   * and the feed indent the phone's sidebar gives up for the same reason; and
   * Post list, which holds the four shape controls the phone's posts bar gives up
   * (see `ArticleList`), where a one-column bar has no room beside the four
   * views. A desktop keeps those controls where they have always been, so the
   * sections are filtered out of its sheet entirely rather than drawn as a
   * second home for a control that already has one.
   *
   * Device sync is filtered by something else: it is drawn for a library on this
   * device that has feeds in it, and nowhere else (`showsDeviceSync`). A reader
   * on first launch has nothing to sync and must not be sold anything; a reader
   * signed in to a server already has FreshRSS doing this for them.
   */
  const SECTIONS: { id: SectionId; label: string; note: string; phone?: boolean }[] = [
    { id: "accounts", label: "Accounts", note: "This account, this server" },
    { id: "features", label: "Features", note: "Buzz, Videos and Source" },
    { id: "extensions", label: "Extensions", note: "Installed, working, or missing" },
    { id: "account", label: "Account", note: "HardlyReader account, devices" },
    { id: "messages", label: "Messages", note: "Notes from HardlyReader" },
    { id: "feeds", label: "Feeds", note: "Indent, import and export", phone: true },
    { id: "removed", label: "Recently removed", note: "Thirty days to put it back" },
    { id: "appearance", label: "Appearance", note: "Colours, page, background" },
    { id: "icons", label: "Category icons", note: "A picture per category" },
    { id: "reading", label: "Reading", note: "Text, pictures, read state" },
    { id: "list", label: "Post list", note: "Row ends, corners, tiles", phone: true },
    { id: "gestures", label: "Gestures", note: "What a swipe, a pull and a hold do" },
    { id: "layout", label: "Layout", note: "Pane widths and arrangement" },
    { id: "bodies", label: "Saved text", note: "Article text kept on this device" },
    { id: "refreshing", label: "Refreshing", note: "Interval, and when it fetches" },
    { id: "device-sync", label: "Device sync", note: "Your own folder, both devices" },
    { id: "copy", label: "Copy from a server", note: "Bring a server's library here" },
    { id: "about", label: "About", note: "Version" },
  ];

  /**
   * The sections this device draws: the phone-only ones are filtered by the
   * device, and Device sync is filtered by the profile and its feeds
   * (`showsDeviceSync`) — a first launch has nothing to sync and is never sold
   * anything, and a signed-in reader already has FreshRSS keeping its library in
   * step. Both filters are inside the `$derived`, so switching a phone to a
   * desktop while the sheet is open redraws the list.
   */
  const sections = $derived(
    SECTIONS.filter((section) => section.phone !== true || layout.device === "phone")
      .filter(
        (section) =>
          section.id !== "device-sync" ||
          showsDeviceSync(reader.profile, reader.categories.length, reader.upgradePitch),
      )
      .filter((section) => section.id !== "bodies" || showsSavedText(reader.profile))
      // A copy writes into the library this window is reading, so it is offered
      // only when that library is the one on this device.
      .filter((section) => section.id !== "copy" || reader.profile?.kind === "local")
      // Messages belong to an account, so a device with none draws no section:
      // there is nothing addressed to it, and an empty bell would be a promise
      // the app cannot keep. Signing in draws it without reopening the sheet.
      .filter((section) => section.id !== "messages" || cloudAccount.userId !== null)
      // Extensions are a server's business: a library on this device has nothing to probe, so the
      // section is not drawn rather than drawn empty.
      .filter((section) => section.id !== "extensions" || reader.session !== null),
  );

  /** Which sections are open. Accounts starts open: it is the shortest one. */
  let opened = $state<Record<SectionId, boolean>>({
    accounts: true,
    features: false,
    extensions: false,
    account: false,
    messages: false,
    feeds: false,
    removed: false,
    appearance: false,
    icons: false,
    reading: false,
    list: false,
    gestures: false,
    layout: false,
    copy: false,
    // Every section in `SECTIONS`, including the ones a device filters out:
    // the record is keyed by the type, so a section added to the list and not
    // here is a type error rather than a section that silently cannot open.
    bodies: false,
    refreshing: false,
    "device-sync": false,
    about: false,
  });

  let sheetEl = $state<HTMLElement | null>(null);

  /**
   * The bell's line, beside the section's name.
   *
   * The count is drawn here and not only as a dot, so the state of the inbox is
   * readable without seeing a colour: "2 unread", "Nothing new", or that the
   * check did not finish.
   */
  const inboxNote = $derived(
    inbox.status === "failed"
      ? "Could not check"
      : inbox.unread > 0
        ? `${inbox.unread} unread`
        : inbox.status === "loading"
          ? "Checking…"
          : "Nothing new",
  );

  /**
   * One request when the sheet opens, so the dot is true before it is pressed.
   *
   * Deliberately here and nowhere else: there is no launch fetch, no timer and
   * no push. A reader who never opens Settings costs the server nothing, and the
   * list itself asks again (through the same in-flight promise) when it is
   * expanded, which is also what marks it read.
   */
  $effect(() => {
    if (!open || cloudAccount.userId === null) return;
    void inbox.load();
  });

  /** Where focus was before the sheet took it, so closing puts it back. */
  let returnTo: HTMLElement | null = null;

  function close(): void {
    open = false;
  }

  /** Opens the Device sync section and brings it into view, from Features. */
  function openDeviceSync(): void {
    opened["device-sync"] = true;
    document.getElementById("settings-device-sync")?.scrollIntoView({ block: "start" });
  }

  function signOut(): void {
    close();
    onsignout?.();
  }

  /** Everything a keyboard can land on. Closed sections are not in this list:
   *  a shut `<details>` is not rendered, so it is not focusable either. */
  const FOCUSABLE = "summary, button, input, select, textarea, [href], [tabindex]:not([tabindex='-1'])";

  /**
   * Escape closes, from anywhere in the sheet — including from inside a colour
   * picker's popup, where the platform may or may not forward the key. Closing
   * the sheet is the one thing a stuck-looking overlay must always be able to do.
   *
   * Tab stays inside it, because the sheet is drawn over the app: everything
   * behind the scrim is unreachable by pointer, so a keyboard that could walk
   * into it would be the only way to press controls nobody can see.
   */
  function onkeydown(event: KeyboardEvent): void {
    if (event.key === "Escape") {
      event.stopPropagation();
      close();
      return;
    }
    if (event.key !== "Tab" || sheetEl === null) return;
    const focusable = [...sheetEl.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
      (element) => !element.hasAttribute("disabled") && element.offsetParent !== null,
    );
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (first === undefined || last === undefined) return;
    const active = document.activeElement as HTMLElement | null;
    if (event.shiftKey && (active === first || active === sheetEl)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  }

  /**
   * Focus follows the sheet: in when it opens, back where it was when it shuts.
   * Without this a phone user who opened it by pressing the menu row was left
   * with focus on a menu that no longer exists.
   *
   * `returnTo` is only taken once per opening: the sheet's own element is a
   * binding, so it arrives a moment after the first run, and remembering the
   * sheet itself as "where focus was" would leave the close gesture pointing at
   * an element that is being removed.
   */
  $effect(() => {
    if (!open) return;
    if (returnTo === null) returnTo = (document.activeElement as HTMLElement | null) ?? null;
    // The sheet takes focus rather than its first control: the heading is then
    // read out, and the first Tab lands on the close button.
    sheetEl?.focus();
  });

  $effect(() => {
    if (open) return;
    const back = returnTo;
    returnTo = null;
    if (back !== null && back.isConnected) back.focus();
  });

  /* -------------------------------------------------------------------------
   * Feeds: the two file actions a phone's sidebar leaves here
   *
   * The reading, the subscribing, the download and the wording are
   * `lib/feeds-io.ts` — the sidebar's footer draws the same two actions and the
   * two must not disagree about what happened. This is only the sheet's own
   * state: the file in play and the sentence under it.
   *
   * There is no "No file chosen" row and no empty label: a line appears when
   * there is a file to name or something to report, and until then the two
   * controls are the whole section. A label that says nothing is a row of a
   * sheet spent on nothing.
   * ---------------------------------------------------------------------- */
  let feedsName = $state<string | null>(null);
  let feedsNote = $state<string | null>(null);

  async function pickFeedsFile(event: Event): Promise<void> {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (file === undefined) return;
    feedsNote = null;
    feedsName = file.name;
    try {
      const done = await importFeedsFile(file, (feeds) => reader.importOpml(feeds));
      feedsName = done.name;
      feedsNote = done.note;
    } finally {
      // So choosing the same file twice runs again instead of doing nothing.
      input.value = "";
    }
  }

  async function exportFeeds(): Promise<void> {
    const done = await exportFeedsOpml(reader.categories);
    feedsName = done.name;
    feedsNote = done.note;
  }

  /**
   * Updating every feed in the window, and what the control says meanwhile.
   *
   * `refreshAll` fetches the other accounts and then the one being read, so
   * this is the whole library rather than the account in front — the header's
   * sync mark is the narrower one, and this is the control that means "check
   * everything". Both states are drawn from the reader: there is no local flag
   * to fall out of step with a pass that was started elsewhere (a launch sync,
   * a resume) or with one that ended in a failure.
   */
  const updatingFeeds = $derived(reader.refreshingEveryAccount || reader.sync.active);
  const updateText = $derived(
    reader.sync.active && reader.sync.total > 0
      ? `Updating ${reader.sync.done}/${reader.sync.total}…`
      : updatingFeeds
        ? "Updating…"
        : "Update feeds",
  );
  const updateLabel = $derived(
    updatingFeeds ? "Checking every feed for new posts" : "Check every feed for new posts",
  );
</script>

{#if open}
  <!-- The scrim is the press-anywhere-else answer on a wide window, where the
       sheet is a panel over the app. On a phone the sheet is the window, and
       this is behind it. -->
  <div class="scrim" aria-hidden="true" onclick={close}></div>

  <div
    class="sheet"
    role="dialog"
    aria-modal="true"
    aria-labelledby="settings-title"
    tabindex="-1"
    bind:this={sheetEl}
    onkeydown={onkeydown}
  >
    <header class="head">
      <h2 id="settings-title">Settings</h2>
      <button class="close" aria-label="Close settings" title="Close settings" onclick={close}>
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M3.5 3.5 12.5 12.5M12.5 3.5 3.5 12.5" />
        </svg>
      </button>
    </header>

    <!-- Updating every feed lives at the top of Settings, a word rather than a
         glyph: the sync mark in the title bar is a small target with no word on
         it, and the sidebar footer is where a thumb reaching for the first feed
         could land on it. It sits outside the scrolling sections so it is at the
         top whenever the sheet is open. Not drawn for an empty library: there is
         nothing to update. -->
    {#if reader.subscriptions.length > 0}
      <div class="top-action">
        <button
          class="update-feeds"
          class:busy={updatingFeeds}
          disabled={updatingFeeds}
          onclick={() => void reader.refreshAll("manual")}
          aria-label={updateLabel}
          title={updateLabel}
        >
          <svg class="upd" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M20.5 12a8.5 8.5 0 0 1-14.8 5.7" />
            <path d="M3.5 12a8.5 8.5 0 0 1 14.8-5.7" />
            <path d="M18.3 2.9v3.8h-3.8" />
            <path d="M5.7 21.1v-3.8h3.8" />
          </svg>
          <span>{updateText}</span>
        </button>
      </div>
    {/if}

    <div class="body">
      {#each sections as section (section.id)}
        <details
          class="sec"
          id={`settings-${section.id}`}
          open={opened[section.id]}
          ontoggle={(event) => (opened[section.id] = event.currentTarget.open)}
        >
          <summary class="sum">
            <span class="label">{section.label}{#if section.id === "messages"}<!--
              The bell he asked for: a small glyph with a dot when something
              arrived. The count is in the note below it, so the dot is never the
              only way to know. -->
              <span class="bell" aria-hidden="true">
                <svg viewBox="0 0 16 16">
                  <path d="M8 2.4a3.3 3.3 0 0 0-3.3 3.3v2.5L3.3 10.6h9.4L11.3 8.2V5.7A3.3 3.3 0 0 0 8 2.4Z" />
                  <path d="M6.5 12.2a1.5 1.5 0 0 0 3 0" />
                </svg>
                {#if inbox.unread > 0}<i class="unread-dot"></i>{/if}
              </span>{/if}</span>
            <span class="note">{section.id === "messages" ? inboxNote : section.note}</span>
            <svg class="chev" viewBox="0 0 16 16" aria-hidden="true"><path d="M5 3.5 10.5 8 5 12.5" /></svg>
          </summary>
          <div class="content">
            {#if section.id === "accounts"}
              <!-- The account rows the bar's panel draws: one component, so adding,
                   switching and signing out can never disagree between the two
                   frames. -->
              <AccountsBody onadd={() => onaddaccount?.()} onsignout={signOut} />
            {:else if section.id === "features"}
              <!-- Optional sidebar additions, off on a fresh install and included
                   with HardlySyncing. The switches stay here while locked so the
                   premium note and the way to Device sync are one press apart. -->
              <FeaturesPanel
                upgradelink={sections.some((entry) => entry.id === "device-sync") &&
                  reader.upgradePitch !== "nothing"}
                onopenupgrade={openDeviceSync}
              />
            {:else if section.id === "account"}
              <!-- The HardlyReader account itself: sign-in, the doors it has, the
                   devices it is signed in on, and the deletion. A separate component
                   because `Accounts` above is the FreshRSS roster — two different
                   questions that only look alike. -->
              <CloudAccountPanel />
            {:else if section.id === "messages"}
              <!-- The bell's page: notes from the app's author, newest first.
                   Opening it marks them read, so there is nothing to press and
                   no badge to clear. It is drawn only for a signed-in account
                   (see the filter above) — the list is addressed to one. -->
              <MessagesPanel open={opened.messages} />
            {:else if section.id === "appearance"}
              <!-- The colours are the theme panel's rows, mounted — not a second
                   set written here. -->
              <ThemePanel part="colours" />
            {:else if section.id === "feeds"}
              <!-- The feed indent the phone's sidebar gives up, and the two file
                   actions its footer gives up, drawn in the panel's own idiom.
                   The indent is `IndentControl` — the very input the sidebar's
                   own row mounts — so this is a second home for one slider and
                   never a second slider: same store, same write, same reason
                   line. Nothing here is a new setting. -->
              <div class="indent-row">
                <span class="indent-key">Feed indent</span>
                <IndentControl id="settings-indent" />
                <span class="indent-px">{reader.sidebarIndent.px}</span>
              </div>
              <div class="feeds">
                <label
                  class="feeds-do"
                  class:busy={reader.feedBusy}
                  title="Import feeds from an OPML file — folders come too"
                >
                  <input
                    type="file"
                    accept=".opml,.xml,text/xml,application/xml,application/octet-stream"
                    disabled={reader.feedBusy}
                    onchange={pickFeedsFile}
                  />
                  <span>{reader.feedBusy ? "Importing…" : "Import feeds"}</span>
                </label>
                <button
                  class="feeds-do"
                  onclick={exportFeeds}
                  disabled={reader.feedBusy || reader.categories.length === 0}
                  title="Save every feed and folder as an OPML file"
                >Export feeds</button>
              </div>
              {#if feedsName !== null}
                <p class="feeds-file" title={feedsName}>{feedsName}</p>
              {/if}
              {#if feedsNote}
                <p class="hint" role="status">{feedsNote}</p>
              {/if}
            {:else if section.id === "removed"}
              <!-- The one place a removal can be undone or finished. A row's
                   record is the undo, so there is nothing else to restore from. -->
              <RemovedPanel />
            {:else if section.id === "icons"}
              <!-- The one place a wrong guess can be corrected. It lists every
                   category the sidebar draws, so a category with no glyph is
                   visible here as a gap rather than as a missing feature. -->
              <IconsPanel />
            {:else if section.id === "reading"}
              <ReadingPanel />
            {:else if section.id === "list"}
              <!-- The phone's posts bar gives up its shape controls; these are
                   the same stores the bar wrote, on rows with room for them. -->
              <PostListPanel />
            {:else if section.id === "gestures"}
              <!-- Every row here is a gesture that already exists: the pane
                   swipe, the pull at a list's top, drag-to-scroll and the long
                   press. Off removes the listener rather than the meaning. -->
              <GesturesPanel />
            {:else if section.id === "layout"}
              <!-- Pane widths, the one-pane width and the held-upright mode are
                   the layout tab, mounted whole: a phone now reaches the same
                   rows a desktop does, and they write the same state. -->
              <ThemePanel part="layout" />
            {:else if section.id === "bodies"}
              <!-- The article text this device keeps: the three answers, the
                   ceiling, and who sees the request. A library on a server has
                   no such section — nothing here would apply to it. -->
              <BodyPanel />
            {:else if section.id === "refreshing"}
              <ThemePanel part="sync" />
              <!-- Sign out is not repeated here: it is the account's one action,
                   and it is drawn once, in Accounts. -->
              <p class="hint">Signing out is in Accounts.</p>
            {:else if section.id === "device-sync"}
              <!-- Reaching the other device: the provider, its folder and the run.
                   Every row is the section's own — this is the one setting whose
                   component exists nowhere else — and it is handed the profile the
                   window is reading so the folder is remembered per profile. -->
              <DeviceSyncPanel profile={reader.profile} />
            {:else if section.id === "extensions"}
              <ExtensionsPanel />
            {:else if section.id === "copy"}
              <!-- The one control that moves a library toward this device from a
                   server. It reads the account and writes only the local store. -->
              <CopyFromServer profile={reader.profile} />
            {:else}
              <div class="row">
                <span class="key">Version</span>
                <span class="value">{APP_VERSION}</span>
              </div>
              <!-- The project, one press away: people ask where the source is, and
                   the answer belongs on the screen that already says what this is. -->
              <div class="row">
                <span class="key">Project</span>
                <button
                  class="link"
                  type="button"
                  onclick={() => void openExternal("https://github.com/hardlysleeping/HardlyReader")}
                >
                  github.com/hardlysleeping/HardlyReader
                </button>
              </div>
              <p class="hint">
                HardlyReader — a feed reader that runs on its own, or reads your
                FreshRSS.
              </p>
              <p class="hint">
                Library on this device, no account needed: your feeds, marks and saved
                text stay here. Moving it to another device is a hand-made archive, or
                your own cloud with a subscription.
              </p>
            {/if}
          </div>
        </details>
      {/each}
    </div>
  </div>
{/if}

<style>
  /* A panel over a dimmed app on a wide window. */
  .scrim {
    position: fixed;
    inset: 0;
    z-index: 78;
    background: rgba(0, 0, 0, 0.42);
    animation: scrim-in 140ms ease-out;
  }

  /* A wide panel, not a page: it hangs off the right edge the bar's own panels
     hang from, clear of the bar so the window still says what it is, and it is
     capped by the room the window has rather than by a fixed slice of it. */
  .sheet {
    position: fixed;
    top: 52px;
    right: 12px;
    z-index: 79;
    display: flex;
    flex-direction: column;
    width: min(560px, calc(100vw - 24px));
    max-height: calc(100vh - 68px);
    border: 1px solid var(--border);
    border-radius: 12px;
    background: var(--surface);
    box-shadow: 0 18px 48px rgba(0, 0, 0, 0.42);
    color: var(--text-dim);
    animation: sheet-drop 150ms ease-out;
  }

  .sheet:focus {
    outline: none;
  }

  .head {
    display: flex;
    align-items: center;
    gap: 8px;
    flex: 0 0 auto;
    padding: 10px 12px 8px 14px;
    border-bottom: 1px solid var(--border-soft);
  }

  h2 {
    flex: 1 1 auto;
    margin: 0;
    color: var(--text);
    font-size: 14px;
    font-weight: 650;
    letter-spacing: -0.01em;
  }

  .close {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex: 0 0 auto;
    width: 30px;
    height: 30px;
    padding: 0;
    border: 0;
    border-radius: 8px;
    background: none;
    color: var(--text-dim);
    cursor: pointer;
  }

  .close svg {
    width: 14px;
    height: 14px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.8;
    stroke-linecap: round;
  }

  .close:hover {
    background: var(--hover);
    color: var(--text);
  }

  /* A glyph: the posts bar's 0.95, not a text seat's 0.97. */
  .close:active {
    transform: scale(0.95);
  }

  .close:focus-visible {
    outline: 2px solid color-mix(in srgb, var(--accent) 55%, transparent);
    outline-offset: 1px;
  }

  /* The update row: full width, under the heading and above the sections. It is
     a fetch, not a change to the list, so it takes the sync colour and a plain
     border rather than the accent of a primary action. */
  .top-action {
    flex: 0 0 auto;
    padding: 8px 14px 6px;
    border-bottom: 1px solid var(--border-soft);
  }

  .update-feeds {
    display: flex;
    align-items: center;
    gap: 7px;
    width: 100%;
    min-height: 36px;
    padding: 7px 9px;
    border: 1px solid color-mix(in srgb, var(--tone-sync) 26%, var(--border));
    border-radius: 7px;
    background: none;
    color: var(--text-dim);
    font: inherit;
    font-size: 12px;
    text-align: left;
    cursor: pointer;
  }

  .update-feeds:hover:not(:disabled) {
    background: color-mix(in srgb, var(--tone-sync) 10%, transparent);
    color: var(--text);
    border-color: color-mix(in srgb, var(--tone-sync) 55%, transparent);
  }

  .update-feeds:focus-visible {
    outline: 2px solid var(--tone-sync);
    outline-offset: 1px;
  }

  .update-feeds:active:not(:disabled) {
    transform: scale(0.98);
  }

  .update-feeds:disabled {
    cursor: default;
    color: var(--tone-sync);
  }

  .update-feeds .upd {
    flex: 0 0 auto;
    width: 13px;
    height: 13px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.9;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  /* The same turn the header's mark makes, so "working" reads the same in both
     places — and it stops when the pass has its answer, which is when the count
     in the label does too. */
  .update-feeds.busy .upd {
    animation: update-turn 1.1s linear infinite;
  }

  @keyframes update-turn {
    to {
      transform: rotate(360deg);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .update-feeds.busy .upd {
      animation: none;
    }
  }

  /* The sheet's own scroll: the heading stays put and the sections move under
     it, so the way out is always where it was. */
  .body {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 2px 0 14px;
  }

  .sec {
    border-bottom: 1px solid var(--border-soft);
  }

  .sec:last-child {
    border-bottom: 0;
  }

  .sum {
    display: grid;
    grid-template-columns: 1fr auto;
    align-items: baseline;
    gap: 2px 10px;
    padding: 11px 14px;
    cursor: pointer;
    list-style: none;
  }

  /* The disclosure triangle is drawn, not the platform's marker: this is a list
     of sections under one heading, and a marker per row reads as a bullet list. */
  .sum::-webkit-details-marker {
    display: none;
  }

  .sum::marker {
    content: "";
  }

  .sum:hover {
    background: var(--hover);
  }

  .sum:focus-visible {
    outline: 2px solid color-mix(in srgb, var(--accent) 55%, transparent);
    outline-offset: -2px;
  }

  .label {
    grid-column: 1;
    display: flex;
    align-items: center;
    gap: 7px;
    color: var(--text);
    font-size: 13px;
    font-weight: 600;
  }

  /* The bell sits on the section's own line: 12px, muted, with a dot rather than
     a count of its own — the words in the note are what carry the number. */
  .bell {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 14px;
    height: 14px;
    flex: 0 0 auto;
  }

  .bell svg {
    width: 13px;
    height: 13px;
    fill: none;
    stroke: var(--muted);
    stroke-width: 1.4;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  .unread-dot {
    position: absolute;
    top: -1px;
    right: -2px;
    width: 5px;
    height: 5px;
    border-radius: 50%;
    background: var(--accent);
    box-shadow: 0 0 0 2px var(--surface-solid);
  }

  .note {
    grid-column: 1;
    grid-row: 2;
    color: var(--muted);
    font-size: 11px;
  }

  .chev {
    grid-column: 2;
    grid-row: 1 / span 2;
    align-self: center;
    width: 12px;
    height: 12px;
    fill: none;
    stroke: var(--muted);
    stroke-width: 1.8;
    stroke-linecap: round;
    stroke-linejoin: round;
    transition: transform 140ms ease;
  }

  .sec[open] > .sum .chev {
    transform: rotate(90deg);
  }

  .content {
    padding: 0 14px 12px;
    font-size: 12px;
  }

  .row {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 12px;
    padding: 5px 0;
  }

  .key {
    flex: 1 1 auto;
    color: var(--text-dim);
  }

  .value {
    color: var(--text);
    font-variant-numeric: tabular-nums;
  }

  .hint {
    margin: 2px 0 0;
    color: var(--muted);
    font-size: 11px;
    line-height: 1.4;
  }

  /* A value that is also a way out of the app: no chrome of its own, the accent
     for ink, and the underline on hover so it reads as a link rather than as a
     number sitting at the row's end. */
  .link {
    max-width: 60%;
    padding: 0;
    border: 0;
    background: none;
    color: var(--accent);
    font: inherit;
    text-align: right;
    overflow-wrap: anywhere;
    cursor: pointer;
  }

  .link:hover {
    text-decoration: underline;
  }

  /* The indent the sidebar gave up, as a named row: the slider takes the width
     between its name and its number, and a thumb gets a 34px box for it. */
  .indent-row {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 6px 0 8px;
  }

  .indent-key {
    flex: 0 0 auto;
    color: var(--text-dim);
  }

  .indent-px {
    flex: 0 0 auto;
    min-width: 1.6rem;
    color: var(--text);
    font-variant-numeric: tabular-nums;
    text-align: right;
  }

  /* The two file actions, as one row of two buttons: the sheet has the width a
     phone's footer does not, so neither is squeezed and both are a thumb tall. */
  .feeds {
    display: flex;
    gap: 8px;
    padding: 4px 0 2px;
  }

  .feeds-do {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex: 1 1 0;
    min-height: 38px;
    padding: 0 10px;
    border: 1px solid var(--border);
    border-radius: 9px;
    background: none;
    color: var(--text-dim);
    font: inherit;
    font-size: 13px;
    cursor: pointer;
  }

  .feeds-do:hover:not(:disabled) {
    color: var(--text);
    background: var(--hover);
    border-color: var(--border-soft);
  }

  .feeds-do.busy,
  .feeds-do:disabled {
    opacity: 0.55;
    cursor: default;
  }

  /* The file input is the label's business: the visible control is the label,
     and the browser's own chrome would break the row. */
  .feeds-do input {
    position: absolute;
    width: 1px;
    height: 1px;
    opacity: 0;
    pointer-events: none;
  }

  /* The name of the file in play, and only once there is one. */
  .feeds-file {
    margin: 2px 0 0;
    font-size: 11px;
    line-height: 1.35;
    color: var(--text-dim);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  @keyframes scrim-in {
    from {
      opacity: 0;
    }
  }

  @keyframes sheet-drop {
    from {
      opacity: 0;
      transform: translateY(-6px);
    }
  }

  /* A phone: the window is the sheet. The bar stays under it as the one thing
     that says which window this is, and nothing is anchored to a 28px glyph. */
  @media (max-width: 699px) {
    .sheet {
      inset: 0;
      width: auto;
      max-height: none;
      border: 0;
      border-radius: 0;
      animation: sheet-rise 180ms ease-out;
    }

    .head {
      padding: 12px 12px 10px 16px;
      /* Clear of a phone's status bar and its notch, where the platform reserves
         the top of the screen for itself. The inset itself is declared once, in
         `app.css`, so this sheet and the phone's header agree about it. */
      padding-top: max(12px, var(--safe-top));
    }

    .close {
      width: 34px;
      height: 34px;
    }

    .sum {
      padding: 13px 16px;
    }

    .label {
      font-size: 14px;
    }

    .content {
      padding: 0 16px 14px;
    }
  }

  @keyframes sheet-rise {
    from {
      opacity: 0;
      transform: translateY(12px);
    }
  }

  /* Asked for less motion: the sheet arrives instead of sliding. */
  @media (prefers-reduced-motion: reduce) {
    .scrim,
    .sheet {
      animation: none;
    }

    .chev {
      transition: none;
    }
  }
</style>
