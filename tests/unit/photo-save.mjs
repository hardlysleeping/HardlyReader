// The picture-save path: the page's half, the two native halves, and the build
// recipe that has to carry the one Info.plist key iOS kills an app for lacking.
//
// None of the native code can be run here — this box has no iOS toolchain and no
// Photos — so what is asserted is the wiring: the symbol the Rust side declares
// is the symbol the Swift side exports, the command the page invokes is the one
// registered, and the key is written onto the *packaged* app, not only onto the
// project's plist (which `tauri ios build` regenerates).
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { canSavePhotos, saveNote, savePhoto } from "../../src/lib/photos.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const read = (path) => readFileSync(join(root, path), "utf8");

let failures = 0;
let checks = 0;
function check(name, ok, detail = "") {
  checks += 1;
  if (!ok) {
    failures += 1;
    console.log(`FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

const photos = read("src/lib/photos.ts");
const share = read("src-tauri/src/share.rs");
const swift = read("src-tauri/ios/ShareSheet.swift");
const lib = read("src-tauri/src/lib.rs");
const recipe = read("codemagic.yaml");
const pane = read("src/components/ReaderPane.svelte");
const viewer = read("src/components/ImageViewer.svelte");

// --- the page's half ---------------------------------------------------------
check("a browser tab has no photo library", canSavePhotos() === false);
check("and says so rather than pretending", (await savePhoto("https://example.com/a.jpg")) === "unavailable");
check("a saved picture says it was saved", saveNote("saved") === "Saved to Photos");
check("a refusal points at Settings", (saveNote("denied") ?? "").includes("Settings"));
check("a failure is a sentence, not a code", saveNote("failed") === "That picture could not be saved");
check("nothing to say where there is no bridge", saveNote("unavailable") === null);
check("the command name is the one the shell registers", photos.includes('invoke("save_photo"'));
check("only an http(s) picture is offered", pane.includes("isExternalHttp(shot.src)"));

// --- the layer itself --------------------------------------------------------
check("the viewer offers the save control", pane.includes('aria-label="Save to Photos"'));
check("the viewer knows whether it can save", pane.includes("canSavePhotos()"));
check("the picture layer walks the article's pictures", pane.includes("opened.shots") && pane.includes("stepPicture"));
check("the arrows only exist for a set", pane.includes("opened.shots.length > 1"));
check("a walk resets the zoom it left behind", /function stepPicture[\s\S]*?zoom = restZoom\(\);/.test(pane));
check("a lazy picture hands over its size when it decodes", pane.includes("measureShot"));
check("the controls do not close the picture they sit on", pane.includes("event.stopPropagation()"));
check("the ends of the set do not wrap", pane.includes("if (at < 0 || at >= opened.shots.length) return;"));

// --- the fullscreen viewer's long-press menu ---------------------------------
check(
  "a touch long press arms the picture menu",
  viewer.includes("armsLongPress(event.pointerType)") &&
    viewer.includes("new LongPressTracker(") &&
    viewer.includes("chrome.gestures.longPressMs"),
);
check(
  "the press only becomes a menu where a library exists and the picture is http(s)",
  /function openSaveMenu[\s\S]*?canSavePhotos\(\)[\s\S]*?isExternalHttp\(frame\.url\)/.test(viewer),
);
check(
  "the menu lands below the finger before on-screen clamping",
  viewer.includes("y: point.y + 12") && viewer.includes("placeMenu("),
);
check("the menu clears on a swipe or lift", /function up[\s\S]*?press\?\.cancel\(\)/.test(viewer));
check(
  "the menu offers Save to Photos and calls the existing path",
  viewer.includes('role="menu"') &&
    viewer.includes("Save to Photos") &&
    /async function saveFromMenu[\s\S]*?await savePhoto\(showing\.url\)[\s\S]*?saveNote\(outcome\)/.test(viewer),
);
check("Escape dismisses the menu before the viewer", /if \(saveMenu !== null\) \{\s*saveMenu = null;\s*return;\s*\}\s*close\(\);/.test(viewer));

// --- the shell's half --------------------------------------------------------
check("the command is registered", lib.includes("share::save_photo"));
check("the command checks the address", /pub async fn save_photo[\s\S]*?is_http\(&url\)/.test(share));
check("a desktop window is told there is no library", share.includes("This platform has no photo library"));
check("the extern symbol is declared", share.includes("fn hardlyreader_save_photo(url: *const c_char) -> i32"));
check("the Swift side exports that exact symbol", swift.includes('@_cdecl("hardlyreader_save_photo")'));
check("the Swift marker survives stripping", swift.includes('"hardlyreader-save-photo-1"'));
check("Photos is what writes it", swift.includes("import Photos") && swift.includes("PHAssetChangeRequest.creationRequestForAsset"));
check("add-only permission, never the whole library", swift.includes(".addOnly"));
check("iOS 13 still asks the older way", swift.includes("if #available(iOS 14, *)"));
check("a denied library is its own answer", swift.includes("status.set(3)"));
check("the fetch happens off the main thread", /std::thread::spawn|spawn_blocking/.test(share));

// --- the recipe --------------------------------------------------------------
const plistWrites = recipe.split("NSPhotoLibraryAddUsageDescription").length - 1;
check("the key is written before the build and onto the product", plistWrites >= 4, String(plistWrites));
check("the packaged app gets it after tauri regenerates the plist", /Print :UIViewControllerBasedStatusBarAppearance' "\$APP\/Info\.plist"[\s\S]*?NSPhotoLibraryAddUsageDescription[\s\S]*?rm -rf "\$CM_BUILD_DIR\/build\/ipa"/.test(recipe));
check("the binary is asked for the save symbols", recipe.includes("hardlyreader-save-photo-1 save_photo"));

console.log(`${checks - failures}/${checks} checks passed`);
if (failures) process.exit(1);