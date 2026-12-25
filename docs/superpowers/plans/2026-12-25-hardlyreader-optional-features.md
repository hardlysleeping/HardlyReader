# HardlyReader Optional Features Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Add optional Buzz, Videos, and Source switches to Settings — off by default, included with the existing HardlySyncing subscription, synced through account preferences, and hiding their sidebar rows unless enabled and entitled.

**Architecture:** A pure `lib/features.ts` owns the three ids, names, notes, parsing and visibility rule. A rune store `state/features.svelte.ts` keeps the three booleans under the settings scope and exposes `snapshot`/`adopt` for the `features` prefs namespace. Settings mounts `FeaturesPanel.svelte` near the top; non-entitled readers see the switches disabled with a premium note and a pointer to the existing Device sync section when drawn. Sidebar rows are gated by `features.shown(id, reader.paid)` and an effect closes Buzz/Videos/Source state when a feature is hidden or the entitlement lapses.

**Tech Stack:** Svelte 5 + TypeScript, Node `--experimental-strip-types` suites, `svelte-check`.

## Constraints

- Work only in `/tmp/opencode/hr-explore` on `master`; never touch `/var/home/bazzite/apps/hardlyread`.
- No new billing product: reuse `cloudSync` / `hardlyreader.sync`.
- Defaults are all off. Locked switches stay visible and disabled for non-entitled users.
- Unknown namespaces still pass untouched through older clients.
- Focused tests and `svelte-check` once; no device sweeps.

## Tasks

- [x] **Task 1: Pure feature rules and synced namespace**
  - `src/lib/features.ts`: ids `buzz|videos|source`, default flags false, fixed notes, `featuresFromValue` rejecting bad blobs and missing fields, `featureShown` = paid && on.
  - Add `"features"` to `PREFS_NAMESPACES`; verify old-client round trips keep unknown namespaces untouched.

- [x] **Task 2: Features store and app load**
  - `src/state/features.svelte.ts`: `load` from scoped localStorage, `set`, `shown`, `snapshot`, `adopt`; register in `STORES`.
  - `Main.svelte` calls `features.load()` with the other stores; `prefs.observe` already sees snapshot changes.

- [x] **Task 3: Features section in Settings**
  - `FeaturesPanel.svelte` renders three labelled On/Off switches (`aria-pressed`), disabled when `!reader.paid`; premium note and "Open Device sync" pointer when section drawn.
  - `SettingsPanel.svelte`: add `features` SectionId after Accounts, open state, `onopenupgrade` opens/scrolls Device sync section.
  - Extend `tests/unit/settings-panel.mjs` harness with features state/lib and assertions.

- [x] **Task 4: Sidebar visibility and teardown**
  - Gate `.buzz-section`, `.source-section`, `.videos-section` with `{#if features.shown(...)}`.
  - Effect closes buzz/videos state and collapses Source when hidden or entitlement lapses.
  - Tests in new `tests/unit/features.mjs` and assertions in existing sidebar suites.

- [x] **Task 5: Verify**
  - Run `tests/unit/features.mjs`, `tests/unit/prefs-sync.mjs`, `tests/unit/settings-panel.mjs`, `tests/unit/sidebar-source.mjs`, `tests/unit/videos-ui.mjs`, `tests/unit/buzz-section.mjs`, plus `npx svelte-check --tsconfig ./tsconfig.json --threshold error`.
