/**
 * Saving one picture to the phone's photo library.
 *
 * The webview cannot do this itself: `<a download>` writes into the app's own
 * sandbox, not Photos, and Web Share has no "save" verb. So the press crosses
 * into UIKit the same way the share sheet does (`lib/share.ts`), and this file
 * is the page's half of that crossing — whether the control should be on screen,
 * and what a press turned out to mean.
 *
 * The crash this exists next to, and why the fix is in the build recipe rather
 * than here: iOS kills an app that touches the photo library without an
 * `NSPhotoLibraryAddUsageDescription` string in its Info.plist. The system's own
 * long-press menu on an image offers "Save to Photos", so the app could be
 * killed by a menu this code never sees. `codemagic.yaml` writes that key onto
 * the built app, twice — before the build, and again on the packaged product,
 * because `tauri ios build` regenerates the plist.
 */

import { nativeShareAvailable } from "./platform";

/** What came of one press. */
export type SaveOutcome =
  /** Photos has it. */
  | "saved"
  /** The reader (or a device policy) refused the library; nothing was written. */
  | "denied"
  /** The address did not answer with an image, or the library refused it. */
  | "failed"
  /** No native bridge here: a browser tab, a desktop window, a demo build. */
  | "unavailable";

/** Whether this build can put a picture in Photos at all. */
export function canSavePhotos(): boolean {
  return nativeShareAvailable();
}

/**
 * Ask the shell to fetch `url` and add it to Photos.
 *
 * The command answers once the write has finished, so the note the reader sees
 * is the truth rather than a guess about a background task. Nothing is fetched
 * here: the page's CSP and the app's own cache are not part of this path.
 */
export async function savePhoto(url: string): Promise<SaveOutcome> {
  if (!canSavePhotos()) return "unavailable";
  const { invoke } = await import("@tauri-apps/api/core");
  try {
    await invoke("save_photo", { url });
    return "saved";
  } catch (error) {
    // The shell's messages are sentences for the reader; the two that matter
    // are told apart by the one word the two paths do not share.
    const reason = error instanceof Error ? error.message : String(error);
    return /allow|permission|library/i.test(reason) ? "denied" : "failed";
  }
}

/** What to say after a press, in the reader's words. Null means say nothing. */
export function saveNote(outcome: SaveOutcome): string | null {
  switch (outcome) {
    case "saved":
      return "Saved to Photos";
    case "denied":
      return "Photos is not allowed — turn it on in Settings";
    case "failed":
      return "That picture could not be saved";
    case "unavailable":
      return null;
  }
}