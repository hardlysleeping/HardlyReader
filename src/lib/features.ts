/**
 * Optional reader features and whether the account may show them.
 *
 * These are the sidebar additions a reader can switch on in Settings. They are
 * off on a fresh install, and turning one off is a real choice: its row is not
 * drawn in the sidebar. The gate is one rule — the HardlySyncing entitlement
 * and the reader's own switch — so every surface asks the same question.
 */

export const FEATURE_IDS = ["buzz", "videos", "source"] as const;

export type FeatureId = (typeof FEATURE_IDS)[number];

export type FeatureFlags = Record<FeatureId, boolean>;

export const FEATURE_NAMES: Record<FeatureId, string> = {
  buzz: "Buzz",
  videos: "Videos",
  source: "Source",
};

export const FEATURE_NOTES: Record<FeatureId, string> = {
  buzz: "Stories several feeds carry, grouped by topic",
  videos: "Recent posts with direct video, in one list",
  source: "Feeds grouped by source below Buzz",
};

export function defaultFeatures(): FeatureFlags {
  return { buzz: false, videos: false, source: false };
}

/**
 * Reads a saved or synced namespace value.
 *
 * Only real booleans count, and a value with no recognised switch is refused
 * rather than treated as all-off — a corrupt blob or an older client must not
 * erase choices. Any recognised boolean resets the missing fields to off, since
 * a namespace is replaced whole when a newer copy wins.
 */
export function featuresFromValue(value: unknown): FeatureFlags | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const flags = defaultFeatures();
  let found = false;
  for (const id of FEATURE_IDS) {
    if (typeof record[id] === "boolean") {
      flags[id] = record[id];
      found = true;
    }
  }
  return found ? flags : null;
}

/** The one visibility rule: paid and switched on. */
export function featureShown(flags: FeatureFlags, id: FeatureId, paid: boolean): boolean {
  return paid && flags[id];
}
