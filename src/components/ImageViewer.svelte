<script lang="ts">
  /**
   * One picture, whole, on the app's own background.
   *
   * A grid tile is a square crop: the one view whose shape throws away most of
   * a picture. Pressing a tile therefore opens the picture rather than the post —
   * and a long press on the tile still opens the post, so the tap changed meaning
   * in exactly one view and nothing was taken away.
   *
   * It walks the frames it was opened with (see `state/carousel.svelte.ts`), so
   * the swipe goes where the grid would have gone. The picture is `contain`, not
   * `cover`: a viewer that crops is the crop the reader just asked to escape.
   *
   * It portals itself into `body` for the reason `Sheet` documents: it is mounted
   * inside the view, and a `position: fixed` overlay left in a pane that carries
   * `backdrop-filter` or a transform is clipped to that pane.
   */
  import { onDestroy, onMount } from "svelte";
  import { isRead, isStarred } from "../api/freshrss";
  import { feedNameOf } from "../lib/byline";
  import { relativeTime } from "../lib/format";
  import { closesOnDrag, dragProgress, stepsForTravel } from "../lib/carousel";
  import {
    armsLongPress,
    LongPressTracker,
    placeMenu,
    realTimers,
    type Point,
  } from "../lib/contextmenu";
  import { canSavePhotos, saveNote, savePhoto } from "../lib/photos";
  import { isExternalHttp } from "../lib/sanitize";
  import { carousel } from "../state/carousel.svelte";
  import { chrome } from "../state/chrome.svelte";
  import { picture as drawPicture } from "../state/pictures.svelte";

  const PHOTO_NOTE_MS = 2400;

  /** The one node this component owns: the whole overlay moves as one. */
  let shell = $state<HTMLElement | null>(null);

  const session = $derived(carousel.session);
  const frame = $derived(carousel.frame);
  const store = $derived(session?.store ?? null);

  /** How far the picture has been dragged, in CSS pixels. */
  let dx = $state(0);
  let dy = $state(0);
  let dragging = $state(false);

  /** A long press on the picture, and the little menu that lands under it. */
  let press: LongPressTracker | null = null;
  let saveMenu = $state<Point | null>(null);
  let menuEl = $state<HTMLElement | null>(null);
  let menuAt = $state<Point | null>(null);

  /** What the photo library said after a save, in the reader's words. */
  let photoNote = $state<string | null>(null);
  let photoNoteTimer: ReturnType<typeof setTimeout> | null = null;

  /** Pinch and double-tap zoom, 1 = fit the screen. */
  let zoom = $state(1);

  /** Pointers down, so a pinch can be told from a swipe. */
  const pointers = new Map<number, { x: number; y: number }>();
  let pinchFrom = 0;
  let pinchBase = 1;
  let startX = 0;
  let startY = 0;
  let lastTap = 0;

  function close(): void {
    zoom = 1;
    dx = 0;
    dy = 0;
    saveMenu = null;
    photoNote = null;
    if (photoNoteTimer !== null) {
      clearTimeout(photoNoteTimer);
      photoNoteTimer = null;
    }
    carousel.close();
  }

  function step(delta: number): void {
    carousel.step(delta);
    zoom = 1;
    dx = 0;
    dy = 0;
    saveMenu = null;
  }

  /**
   * A long press on the picture is the phone's own gesture for "what can I do
   * with this": on iOS the system menu offers Save to Photos, and this is the
   * same menu drawn where the finger is. The menu is placed below the finger
   * first (then kept on screen by `placeMenu`), and only offered where the
   * native library can actually be written and the picture is a real http(s)
   * address — the same rule the article's picture view keeps.
   */
  function openSaveMenu(point: Point): void {
    if (frame === null || !canSavePhotos() || !isExternalHttp(frame.url)) return;
    dragging = false;
    dx = 0;
    dy = 0;
    pointers.clear();
    saveMenu = { x: point.x, y: point.y + 12 };
  }

  async function saveFromMenu(): Promise<void> {
    const showing = frame;
    saveMenu = null;
    if (showing === null) return;
    const outcome = await savePhoto(showing.url);
    const note = saveNote(outcome);
    if (note === null) return;
    if (photoNoteTimer !== null) clearTimeout(photoNoteTimer);
    photoNote = note;
    photoNoteTimer = setTimeout(() => {
      photoNote = null;
      photoNoteTimer = null;
    }, PHOTO_NOTE_MS);
  }

  /**
   * The title is a way into the article for this post: the viewer closes and
   * the reader selects the frame's post, which is the same press a list row
   * makes (and lands the article pane on the sliding stack through its own
   * reader effect). The picture stays where it was in the walk; closing the
   * viewer is what makes the article visible rather than left behind it.
   */
  function openArticle(): void {
    const current = session;
    const showing = frame;
    if (current === null || showing === null) return;
    const item = showing.item;
    close();
    current.store.select(item);
  }

  function down(event: PointerEvent): void {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    // A press while the picture's menu is open dismisses the menu rather than
    // starting a swipe behind it.
    if (saveMenu !== null) {
      saveMenu = null;
      return;
    }
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.size === 2) {
      press?.cancel();
      press = null;
      const [first, second] = [...pointers.values()];
      pinchFrom = Math.hypot(first.x - second.x, first.y - second.y);
      pinchBase = zoom;
      return;
    }
    dragging = true;
    startX = event.clientX;
    startY = event.clientY;
    dx = 0;
    dy = 0;
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);

    if (armsLongPress(event.pointerType)) {
      press?.cancel();
      press = new LongPressTracker(
        (point) => openSaveMenu(point),
        realTimers,
        chrome.gestures.longPressMs,
      );
      press.start({
        pointerType: event.pointerType,
        clientX: event.clientX,
        clientY: event.clientY,
      });
    }
  }

  function move(event: PointerEvent): void {
    const known = pointers.get(event.pointerId);
    if (known === undefined) return;
    press?.move({ pointerType: event.pointerType, clientX: event.clientX, clientY: event.clientY });
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });

    if (pointers.size === 2 && pinchFrom > 0) {
      const [first, second] = [...pointers.values()];
      const now = Math.hypot(first.x - second.x, first.y - second.y);
      zoom = Math.min(4, Math.max(1, (pinchBase * now) / pinchFrom));
      return;
    }

    if (!dragging) return;
    // Zoomed in, a drag pans the picture instead of walking the carousel: the
    // swipe is how you leave, and it cannot also be how you look closer.
    if (zoom > 1) {
      dx = event.clientX - startX;
      dy = event.clientY - startY;
      return;
    }
    dx = event.clientX - startX;
    dy = event.clientY - startY;
  }

  function up(event: PointerEvent): void {
    press?.cancel();
    press = null;
    pointers.delete(event.pointerId);
    if (pointers.size > 0) {
      if (pointers.size === 0) dragging = false;
      return;
    }
    if (!dragging) return;
    dragging = false;

    if (zoom > 1) {
      dx = 0;
      dy = 0;
      return;
    }

    // A downward drag past the distance is a dismissal; the fade already said so.
    if (dy > 0 && closesOnDrag(dy) && Math.abs(dy) > Math.abs(dx)) {
      close();
      return;
    }

    const steps = stepsForTravel(dx);
    if (steps > 0 && Math.abs(dx) > Math.abs(dy)) {
      step(dx < 0 ? steps : -steps);
      return;
    }

    // A tap that never moved, twice in a row, is a request to look closer.
    const now = performance.now();
    if (Math.abs(dx) < 6 && Math.abs(dy) < 6 && now - lastTap < 320) {
      zoom = zoom > 1 ? 1 : 2;
      lastTap = 0;
    } else if (Math.abs(dx) < 6 && Math.abs(dy) < 6) {
      lastTap = now;
    }
    dx = 0;
    dy = 0;
  }

  function cancel(): void {
    press?.cancel();
    press = null;
    pointers.clear();
    dragging = false;
    dx = 0;
    dy = 0;
  }

  function onkeydown(event: KeyboardEvent): void {
    if (session === null) return;
    if (event.key === "Escape") {
      event.stopPropagation();
      if (saveMenu !== null) {
        saveMenu = null;
        return;
      }
      close();
      return;
    }
    if (event.key === "ArrowRight") {
      event.preventDefault();
      step(1);
      return;
    }
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      step(-1);
    }
  }

  onMount(() => {
    const box = shell;
    if (box === null) return;
    document.body.appendChild(box);
    box.focus({ preventScroll: true });
    return () => box.remove();
  });

  $effect(() => {
    const element = menuEl;
    const anchor = saveMenu;
    if (element === null || anchor === null) {
      menuAt = null;
      return;
    }
    menuAt = placeMenu(
      anchor,
      { width: element.offsetWidth, height: element.offsetHeight },
      { width: window.innerWidth, height: window.innerHeight },
    );
  });

  onDestroy(() => {
    press?.cancel();
    if (photoNoteTimer !== null) clearTimeout(photoNoteTimer);
  });

  /** The picture in front is drawn by the action; the neighbours are asked for. */
  $effect(() => {
    if (frame === null) return;
    void frame.id;
    carousel.warm();
  });
</script>

<svelte:window onkeydown={onkeydown} />

<div
  class="shell"
  bind:this={shell}
  class:hidden={session === null}
  role="dialog"
  aria-modal="true"
  aria-label={frame === null ? "Picture" : frame.item.title}
  tabindex="-1"
>
  {#if session !== null}
    <button
      class="scrim"
      aria-label="Close the picture"
      tabindex="-1"
      style="opacity:{dragging || dy > 0 ? 1 - dragProgress(dy) * 0.7 : 1}"
      onclick={close}
    ></button>

    <div
      class="stage"
      role="presentation"
      onpointerdown={down}
      onpointermove={move}
      onpointerup={up}
      onpointercancel={cancel}
    >
      {#if frame !== null}
        <img
          class="shot"
          class:zoomed={zoom > 1}
          style:transform={`translate(${zoom > 1 ? dx : 0}px, ${dy > 0 ? dy : 0}px) scale(${zoom})`}
          style:opacity={dragging || dy > 0 ? 1 - dragProgress(dy) * 0.6 : 1}
          use:drawPicture={{ url: frame.url, variant: "full" }}
          alt={frame.item.title ?? ""}
          decoding="async"
          referrerpolicy="no-referrer"
          draggable="false"
        />
      {/if}
    </div>

    <div class="chrome">
      <header class="top">
        <button class="round" aria-label="Close the picture" onclick={close}>×</button>
        <p class="counter">
          {carousel.index + 1} / {session.frames.length}
        </p>
      </header>

      {#if frame !== null}
        <footer class="band">
          <p class="caption">
            <button
              class="title"
              aria-label={`Read the article: ${frame.item.title}`}
              title="Open the article"
              onclick={openArticle}>{frame.item.title}</button
            >
            <span class="from">
              {feedNameOf(frame.item)}
              {#if relativeTime(frame.item.timestampUsec, frame.item.published)}
                · {relativeTime(frame.item.timestampUsec, frame.item.published)}
              {/if}
            </span>
          </p>
          <div class="acts">
            <button
              class="round prev"
              aria-label="Previous picture"
              onclick={() => step(-1)}>‹</button
            >
            {#if store !== null}
              <button
                class="round"
                class:on={isStarred(frame.item)}
                aria-label={isStarred(frame.item) ? "Remove favourite" : "Add to favourites"}
                onclick={() => void store.toggleStar(frame.item)}
                ><span aria-hidden="true">★</span></button
              >
              <button
                class="round"
                aria-label={isRead(frame.item) ? "Mark unread" : "Mark read"}
                onclick={() => void store.setRead(frame.item, !isRead(frame.item))}
                ><span aria-hidden="true">✓</span></button
              >
            {/if}
            <button class="round next" aria-label="Next picture" onclick={() => step(1)}>›</button
            >
          </div>
        </footer>
      {/if}
    </div>

    {#if photoNote !== null}
      <p class="photonote" role="status">{photoNote}</p>
    {/if}

    {#if saveMenu !== null && frame !== null}
      <div
        class="savemenu"
        role="menu"
        aria-label="Picture actions"
        bind:this={menuEl}
        style="left: {(menuAt ?? saveMenu).x}px; top: {(menuAt ?? saveMenu).y}px"
      >
        <button
          type="button"
          class="saveitem"
          role="menuitem"
          onclick={() => void saveFromMenu()}>Save to Photos</button
        >
      </div>
    {/if}
  {/if}
</div>

<style>
  /* The shell is out of the layout: it lives in `body`, and everything inside it
     is positioned against the window. */
  .shell {
    position: fixed;
    inset: 0;
    z-index: 60;
    display: contents;
  }

  .shell.hidden {
    display: none;
  }

  .scrim {
    position: fixed;
    inset: 0;
    border: 0;
    padding: 0;
    background: var(--bg);
    opacity: 1;
    transition: opacity 220ms ease;
  }

  .stage {
    position: fixed;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 8px;
    touch-action: none;
  }

  .shot {
    max-width: 100%;
    max-height: 100%;
    object-fit: contain;
    user-select: none;
    -webkit-user-drag: none;
    transition: transform 180ms ease, opacity 220ms ease;
    will-change: transform;
  }

  .shot.zoomed {
    transition: none;
    cursor: grab;
  }

  .chrome {
    position: fixed;
    inset: 0;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    pointer-events: none;
  }

  .chrome button {
    pointer-events: auto;
  }

  .top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    /* The close button and the count are the top bar of the picture: on its side
       the notch is on an edge, so the side padding is the inset's when that is
       wider than the 12px the portrait frame wants. */
    padding: calc(var(--safe-top, 0px) + 8px) max(12px, var(--safe-right, 0px)) 0
      max(12px, var(--safe-left, 0px));
  }

  .counter {
    margin: 0;
    padding: 4px 9px;
    border-radius: 999px;
    font-size: 12px;
    color: var(--muted);
    background: color-mix(in srgb, var(--bg) 82%, transparent);
    backdrop-filter: blur(8px);
  }

  .round {
    display: grid;
    place-items: center;
    width: 38px;
    height: 38px;
    border: 0;
    border-radius: 50%;
    font-size: 17px;
    color: var(--text);
    background: color-mix(in srgb, var(--bg) 82%, transparent);
    backdrop-filter: blur(8px);
    box-shadow: var(--edge-soft) 0 0 0 1px inset;
  }

  .round.on {
    color: var(--accent);
  }

  /* The long-press menu: a small fixed card under the finger, clamped to the
     window by `placeMenu` once it has been measured. */
  .savemenu {
    position: fixed;
    z-index: 62;
    min-width: 160px;
    padding: 4px;
    border: 1px solid var(--border);
    border-radius: 10px;
    background: var(--bg);
    color: var(--text);
    box-shadow: 0 8px 28px rgb(0 0 0 / 28%);
  }

  .saveitem {
    display: flex;
    align-items: center;
    width: 100%;
    min-height: 40px;
    padding: 8px 12px;
    border: 0;
    border-radius: 7px;
    background: none;
    color: var(--text);
    font: inherit;
    font-size: 14px;
    text-align: left;
    cursor: pointer;
  }

  .saveitem:hover:not(:disabled),
  .saveitem:focus-visible {
    background: var(--hover);
    outline: none;
  }

  .saveitem:active {
    background: var(--hover);
  }

  .photonote {
    position: fixed;
    z-index: 61;
    left: 50%;
    bottom: calc(var(--safe-bottom, 0px) + 118px);
    transform: translateX(-50%);
    margin: 0;
    padding: 6px 12px;
    border-radius: 999px;
    background: #000000a6;
    color: #fff;
    font-size: 12px;
    pointer-events: none;
  }

  /* The words get the whole width and the controls sit under them: side by side
     on a phone, four 38px targets left the title truncated to "Boots and Sa…". */
  .band {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: 10px;
    padding: 14px 14px calc(env(safe-area-inset-bottom, 0px) + 14px);
    background: linear-gradient(
      to top,
      color-mix(in srgb, var(--bg) 92%, transparent),
      transparent
    );
  }

  .caption {
    display: flex;
    flex-direction: column;
    gap: 3px;
    margin: 0;
    min-width: 0;
    pointer-events: auto;
  }

  .title {
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
    padding: 0;
    border: 0;
    background: transparent;
    font: inherit;
    font-size: 14px;
    line-height: 1.3;
    text-align: left;
    color: var(--text);
    cursor: pointer;
  }

  .title:focus-visible {
    outline: 1px solid var(--accent);
    outline-offset: 2px;
    border-radius: 4px;
  }

  .from {
    font-size: 12px;
    color: var(--muted);
  }

  .acts {
    display: flex;
    flex: none;
    gap: 8px;
    justify-content: flex-end;
  }

  /* A phone in landscape is 390pt tall: the band keeps one line of caption and
     the four controls, and the picture gets the rest. The band is the frame's
     width, so it pays both side insets there — the notch is on an edge, and a
     caption under it is a caption nobody can read. Numbers from `--safe-*`
     (`app.css`), never `env()` here: one source of insets. */
  @media (orientation: landscape) {
    .band {
      padding-bottom: calc(var(--safe-bottom, 0px) + 8px);
      padding-left: max(14px, var(--safe-left, 0px));
      padding-right: max(14px, var(--safe-right, 0px));
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .shot,
    .scrim {
      transition: none;
    }
  }
</style>
