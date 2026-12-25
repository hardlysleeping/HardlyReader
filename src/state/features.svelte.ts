/**
 * Optional features: the three sidebar additions and their switches.
 *
 * Stored under the person's settings scope, so switching them travels through
 * the same `features` prefs namespace as the other settings when signed in to
 * an account and synced. Local storage is the render source; `adopt` takes the
 * account's newer copy. The sidebar checks `shown`, which adds the HardlySyncing
 * entitlement so a lapsed subscription hides the feature without deleting the
 * reader's saved choice.
 */

import {
  defaultFeatures,
  FEATURE_IDS,
  featureShown,
  featuresFromValue,
  type FeatureFlags,
  type FeatureId,
} from "../lib/features";
import { readSettings, writeSettings } from "../lib/settings-scope";

const STORAGE_KEY = "hardlyreader.features.v1";

export class FeaturesState {
  buzz = $state(false);
  videos = $state(false);
  source = $state(false);

  /** Reads this person's saved choices, back to off when there is nothing. */
  load(): void {
    const flags = defaultFeatures();
    if (typeof localStorage !== "undefined") {
      try {
        const raw = readSettings(localStorage, STORAGE_KEY);
        if (raw !== null) {
          const read = featuresFromValue(JSON.parse(raw));
          if (read !== null) Object.assign(flags, read);
        }
      } catch {
        // A corrupt preference is not worth a dialog; the switches stay off.
      }
    }
    this.buzz = flags.buzz;
    this.videos = flags.videos;
    this.source = flags.source;
  }

  /** Flip one switch. */
  set(id: FeatureId, on: boolean): void {
    if (this[id] === on) return;
    this[id] = on;
    this.#write();
  }

  /** Whether a row is drawn: premium and chosen. */
  shown(id: FeatureId, paid: boolean): boolean {
    return featureShown(this.snapshotFlags(), id, paid);
  }

  /** The `features` namespace value. */
  snapshot(): Record<string, unknown> {
    return { ...this.snapshotFlags() };
  }

  /** Takes the account's copy whole: a switch cleared elsewhere stays clear. */
  adopt(value: Record<string, unknown>): void {
    const flags = featuresFromValue(value);
    if (flags === null) return;
    this.buzz = flags.buzz;
    this.videos = flags.videos;
    this.source = flags.source;
    this.#write();
  }

  private snapshotFlags(): FeatureFlags {
    const flags = defaultFeatures();
    for (const id of FEATURE_IDS) flags[id] = this[id];
    return flags;
  }

  #write(): void {
    try {
      if (typeof localStorage === "undefined") return;
      writeSettings(localStorage, STORAGE_KEY, JSON.stringify(this.snapshotFlags()));
    } catch {
      // Browser storage off: the session still keeps the switches.
    }
  }
}

export const features = new FeaturesState();
