<script lang="ts">
  /**
   * The one context menu.
   *
   * It is deliberately trigger-agnostic: the sidebar decides whether the open
   * came from a right-click, a long press or Shift+F10, and hands over a point.
   * Everything below is about behaving like a menu once it is open — clamping
   * to the viewport, taking focus, arrow keys, Escape, and closing when the page
   * moves under the anchor.
   */
  import { checkCategoryName, placeMenu, type MenuAction, type MenuModel } from "../lib/contextmenu";

  /** An action that destroys a subscription rather than merely reorganising. */
  const dangerous = (action: MenuAction): boolean =>
    action.type === "remove-feed" ||
    action.type === "remove-category" ||
    action.type === "category-remove-feeds" ||
    action.type === "confirm-category-unfile" ||
    action.type === "confirm-category-remove-feeds";

  let {
    x,
    y,
    model,
    busy = false,
    onselect,
    onclose,
  }: {
    x: number;
    y: number;
    model: MenuModel;
    busy?: boolean;
    onselect: (action: MenuAction) => void;
    onclose: () => void;
  } = $props();

  let menuEl = $state<HTMLDivElement | null>(null);
  /** Measured on mount; until then the menu sits at the anchor. */
  let measured = $state<{ x: number; y: number } | null>(null);
  const position = $derived(measured ?? { x, y });

  /** The new category's name while it is being typed, and why it cannot be used. */
  let draft = $state("");
  let problem = $state<string | null>(null);
  let nameEl = $state<HTMLInputElement | null>(null);

  /** The categories that already exist, so a second one of the same name is refused. */
  const taken = $derived(
    model.destinations
      .filter((item) => item.action.type === "move-to")
      .map((item) => item.label),
  );

  /** Items a keyboard can reach: everything drawn, minus the disabled ones. */
  function reachable(): HTMLButtonElement[] {
    if (menuEl === null) return [];
    return [...menuEl.querySelectorAll<HTMLButtonElement>('[role^="menuitem"]')].filter(
      (item) => !item.disabled,
    );
  }

  function focusItem(index: number): void {
    const items = reachable();
    if (items.length === 0) return;
    items[(index + items.length) % items.length].focus();
  }

  function step(delta: number): void {
    const items = reachable();
    if (items.length === 0) return;
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    focusItem(current === -1 ? (delta > 0 ? 0 : items.length - 1) : current + delta);
  }

  $effect(() => {
    // Measured after the first paint, because the menu's size is what decides
    // whether it hangs below the anchor or flips above it. The move step and the
    // naming form change that size, so they are read here too.
    const element = menuEl;
    void model.destinations.length;
    void model.naming;
    if (element === null) return;
    measured = placeMenu(
      { x, y },
      { width: element.offsetWidth, height: element.offsetHeight },
      { width: window.innerWidth, height: window.innerHeight },
    );
  });

  $effect(() => {
    // The name field is the only thing to do in that step, so it takes the
    // keyboard the way a dialog's first field would.
    if (model.naming) nameEl?.focus();
  });

  /** The form's own check: nothing is sent until it passes. */
  function submitName(event: SubmitEvent): void {
    event.preventDefault();
    const asked = checkCategoryName(draft, taken);
    if (asked.problem !== null) {
      problem = asked.problem;
      return;
    }
    onselect({ type: "new-category", name: asked.name });
  }

  $effect(() => {
    // The row that opened the menu should get the keyboard back when it closes;
    // for a pointer open this is the row too, so nothing surprising happens.
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    focusItem(0);
    return () => {
      // Only take focus back if it was ours to give: closing for a click on
      // another row must not yank the keyboard off that row's new menu.
      const active = document.activeElement;
      const ours =
        active === null || active === document.body || (menuEl !== null && menuEl.contains(active));
      if (ours && previous !== null && previous.isConnected) previous.focus();
    };
  });

  $effect(() => {
    // Everything that should dismiss the menu, in one place. Capture phase, so
    // a click on another row closes this menu before that row opens its own.
    const isInside = (event: Event) =>
      menuEl !== null && event.target instanceof Node && menuEl.contains(event.target);

    const onPointerDown = (event: PointerEvent) => {
      if (!isInside(event)) onclose();
    };
    const onContextMenu = (event: MouseEvent) => {
      // Our own menu has no native menu of its own to offer.
      if (isInside(event)) {
        event.preventDefault();
        return;
      }
      onclose();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      onclose();
    };

    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("contextmenu", onContextMenu, true);
    window.addEventListener("keydown", onKey, true);
    // A menu anchored to a point on screen must not survive that point moving.
    window.addEventListener("scroll", onclose, true);
    window.addEventListener("resize", onclose);

    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("contextmenu", onContextMenu, true);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("scroll", onclose, true);
      window.removeEventListener("resize", onclose);
    };
  });

  function onKeydown(event: KeyboardEvent): void {
    // A name being typed is not menu navigation: Tab moves between the field
    // and its buttons instead of dismissing the question mid-word.
    if (event.target instanceof HTMLInputElement) return;
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        step(1);
        break;
      case "ArrowUp":
        event.preventDefault();
        step(-1);
        break;
      case "Home":
        event.preventDefault();
        focusItem(0);
        break;
      case "End":
        event.preventDefault();
        focusItem(-1);
        break;
      case "Tab":
        onclose();
        break;
      default:
        break;
    }
  }
</script>

<div
  class="menu"
  role="menu"
  aria-label={`Actions for ${model.label}`}
  tabindex="-1"
  bind:this={menuEl}
  style="left: {position.x}px; top: {position.y}px"
  onkeydown={onKeydown}
>
  <p class="title">{model.label}</p>

  <!-- First: the only item here that is not a write, and the one a reader asks
       for most often. It never goes away, not even on the removal question —
       reading the feed again is safe whatever the menu is asking. -->
  <button
    class="item"
    role="menuitem"
    title={model.refresh.hint ?? ""}
    disabled={busy}
    onclick={() => onselect(model.refresh.action)}
  >{model.refresh.label}</button>

  {#if model.toggle}
    {@const toggle = model.toggle}
    <button
      class="item"
      role="menuitem"
      disabled={toggle.disabled || busy}
      onclick={() => onselect(toggle.action)}
    >{toggle.label}</button>
  {/if}

  {#if model.pin}
    {@const pin = model.pin}
    <button
      class="item"
      role="menuitem"
      title={pin.hint ?? ""}
      disabled={pin.disabled || busy}
      onclick={() => onselect(pin.action)}
    >
      <span class="pin-glyph" aria-hidden="true">{pin.glyph ?? "📌"}</span>
      <span class="option">{pin.label}</span>
    </button>
  {/if}

  {#if model.icon}
    {@const icon = model.icon}
    <button
      class="item"
      role="menuitem"
      title={icon.hint ?? ""}
      disabled={icon.disabled || busy}
      onclick={() => onselect(icon.action)}
    >
      <span class="option">{icon.label}</span>
    </button>
  {/if}

  {#if model.fullText.length > 0}
    <div class="separator" role="separator"></div>
    <div role="group" aria-label="Full text">
      <p class="group-title">Full text</p>
      {#each model.fullText as item (item.label)}
        <button
          class="item"
          role="menuitemradio"
          aria-checked={item.checked}
          title={item.hint ?? ""}
          disabled={item.disabled || busy}
          onclick={() => onselect(item.action)}
        >
          <span class="check-glyph" aria-hidden="true">{item.checked ? "✓" : ""}</span>
          <span class="option">{item.label}</span>
        </button>
      {/each}
    </div>
  {/if}

  {#if model.move}
    {@const move = model.move}
    <div class="separator" role="separator"></div>
    <button
      class="item"
      role="menuitem"
      title={move.hint ?? ""}
      disabled={move.disabled || busy}
      onclick={() => onselect(move.action)}
    >
      <span class="option">{move.label}</span>
    </button>
  {/if}

  {#if model.destinations.length > 0 && !model.naming}
    <div class="separator" role="separator"></div>
    <div role="group" aria-label="Move to">
      <p class="group-title">Move to</p>
      {#each model.destinations as item (item.label)}
        <button
          class="item"
          role={item.action.type === "move-to" ? "menuitemradio" : "menuitem"}
          aria-checked={item.action.type === "move-to" ? item.checked : undefined}
          title={item.hint ?? ""}
          disabled={item.disabled || busy}
          onclick={() => onselect(item.action)}
        >
          <span class="check-glyph" aria-hidden="true">{item.checked ? "✓" : ""}</span>
          <span class="option">{item.label}</span>
        </button>
      {/each}
    </div>
  {/if}

  {#if model.naming}
    <div class="separator" role="separator"></div>
    <form class="naming" onsubmit={submitName}>
      <label class="group-title" for="new-category-name">New category</label>
      <input
        id="new-category-name"
        class="name-field"
        bind:this={nameEl}
        bind:value={draft}
        type="text"
        autocomplete="off"
        spellcheck="false"
        enterkeyhint="done"
        aria-describedby={problem === null ? undefined : "new-category-problem"}
        aria-invalid={problem !== null}
        oninput={() => (problem = null)}
      />
      {#if problem}
        <p class="problem" id="new-category-problem" role="alert">{problem}</p>
      {/if}
      <div class="naming-actions">
        <button class="item" type="submit" disabled={busy}>Create</button>
        <button class="item" type="button" disabled={busy} onclick={() => onselect({ type: "cancel-move" })}>Back</button>
      </div>
    </form>
  {/if}

  {#if model.remove}
    {@const remove = model.remove}
    <div class="separator" role="separator"></div>
    <button
      class="item"
      class:danger={dangerous(remove.action)}
      role="menuitem"
      disabled={remove.disabled || busy}
      onclick={() => onselect(remove.action)}
    >{remove.label}</button>
  {/if}

  {#if model.confirm.length > 0}
    <div class="separator" role="separator"></div>
    <div role="group" aria-label="Confirm removal">
      {#each model.confirm as item (item.label)}
        <button
          class="item"
          class:danger={dangerous(item.action)}
          role="menuitem"
          disabled={item.disabled || busy}
          onclick={() => onselect(item.action)}
        >{item.label}</button>
      {/each}
    </div>
  {/if}

  {#if model.note}
    <p class="note">{model.note}</p>
  {/if}
</div>

<style>
  .menu {
    position: fixed;
    z-index: 41;
    min-width: 188px;
    max-width: 260px;
    padding: 4px;
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--bg);
    color: var(--text);
    box-shadow: 0 8px 28px rgb(0 0 0 / 22%);
  }

  .title {
    margin: 2px 8px 6px;
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.02em;
    color: var(--muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .item {
    display: flex;
    align-items: center;
    gap: 6px;
    width: 100%;
    padding: 6px 8px;
    border: 0;
    border-radius: 5px;
    background: none;
    color: var(--text);
    font: inherit;
    font-size: 13px;
    text-align: left;
    cursor: pointer;
  }

  .item:hover:not(:disabled),
  .item:focus-visible {
    background: var(--hover);
    outline: none;
  }

  .item:disabled {
    color: var(--muted);
    cursor: default;
  }

  .danger {
    color: #d9534f;
  }

  .danger:hover:not(:disabled),
  .danger:focus-visible {
    background: rgb(217 83 79 / 14%);
  }

  .option {
    flex: 1;
  }

  /* A group's own name: the three full-text answers are one question, and a
     separator alone does not say which. */
  .group-title {
    margin: 2px 8px 4px;
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.02em;
    color: var(--muted);
  }

  /* The tick's box is always drawn, so the three labels stay on one left edge
     whether or not two of them are chosen. */
  .check-glyph {
    width: 12px;
    font-size: 11px;
    line-height: 1;
    color: var(--accent);
  }

  .separator {
    height: 1px;
    margin: 4px 6px;
    background: var(--border-soft);
  }

  .note {
    margin: 6px 8px 2px;
    font-size: 11px;
    line-height: 1.4;
    color: var(--muted);
  }

  .naming {
    padding: 0 4px 2px;
  }

  .name-field {
    width: 100%;
    margin-bottom: 6px;
    padding: 5px 7px;
    border: 1px solid var(--border);
    border-radius: 5px;
    background: var(--input-bg, var(--bg));
    color: var(--text);
    font: inherit;
    font-size: 13px;
  }

  .name-field:focus-visible {
    border-color: var(--accent);
    outline: none;
  }

  .problem {
    margin: 0 4px 6px;
    font-size: 11px;
    line-height: 1.4;
    color: #d9534f;
  }

  .naming-actions {
    display: flex;
    gap: 4px;
  }

  .naming-actions .item {
    width: auto;
    flex: 1;
    justify-content: center;
  }
</style>
