<script lang="ts">
  /**
   * Optional additions to the reader: Buzz, Videos and Source.
   *
   * Each one is an off-by-default switch that adds a row to the sidebar. They
   * are included with HardlySyncing, so the switches stay visible when there is
   * no subscription — disabled, with one line saying what unlocks them and,
   * where the app draws its Device sync upgrade, a way straight to it. The
   * saved choices are kept through a lapse and come back when the entitlement
   * does; the sidebar still checks the entitlement itself.
   */
  import { FEATURE_IDS, FEATURE_NAMES, FEATURE_NOTES } from "../lib/features";
  import { features } from "../state/features.svelte";
  import { reader } from "../state/reader.svelte";

  let {
    upgradelink = false,
    onopenupgrade,
  }: {
    /** True when Settings draws the Device sync section with an upgrade in it. */
    upgradelink?: boolean;
    /** Takes the reader to that section. */
    onopenupgrade?: () => void;
  } = $props();

  const paid = $derived(reader.paid);
</script>

{#if !paid}
  <p class="hint premium">
    Included with HardlySyncing.{#if upgradelink}
      <button class="link" type="button" onclick={() => onopenupgrade?.()}>Upgrade in Device sync</button>
    {/if}
  </p>
{/if}

{#each FEATURE_IDS as id (id)}
  <div class="row">
    <span class="key" id={`feature-label-${id}`}>{FEATURE_NAMES[id]}</span>
    <button
      class="switch"
      class:on={features[id]}
      aria-pressed={features[id]}
      aria-labelledby={`feature-label-${id}`}
      disabled={!paid}
      onclick={() => features.set(id, !features[id])}
      title={FEATURE_NOTES[id]}
    >
      {features[id] ? "On" : "Off"}
    </button>
  </div>
  <p class="hint">{FEATURE_NOTES[id]}.</p>
{/each}

<style>
  .row {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    padding: 7px 0 2px;
  }

  .key {
    flex: 1 1 auto;
    min-width: 0;
    font-size: 13px;
    color: var(--text);
    text-align: left;
  }

  .switch {
    flex: none;
    min-width: 44px;
    height: 24px;
    padding: 0 8px;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: none;
    color: var(--text-dim);
    font: inherit;
    font-size: 11px;
    cursor: pointer;
  }

  .switch.on {
    border-color: var(--accent);
    color: var(--text);
    background: color-mix(in srgb, var(--accent) 16%, transparent);
  }

  .switch:disabled {
    opacity: 0.45;
    cursor: default;
  }

  .switch:focus-visible,
  .link:focus-visible {
    outline: 2px solid color-mix(in srgb, var(--accent) 55%, transparent);
    outline-offset: 1px;
  }

  .hint {
    margin: 0 0 6px;
    color: var(--muted);
    font-size: 11px;
    line-height: 1.4;
  }

  .premium {
    margin-bottom: 4px;
    color: var(--text-dim);
  }

  .link {
    padding: 0;
    border: none;
    background: none;
    color: var(--accent);
    font: inherit;
    text-decoration: underline;
    text-underline-offset: 2px;
    cursor: pointer;
  }
</style>
