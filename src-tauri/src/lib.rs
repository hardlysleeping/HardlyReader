// Learn more about Tauri commands at https://tauri.app/develop/calling-rust/
mod base64;
mod files;
mod lan;
mod secrets;
mod share;
mod sync;

use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_http::init())
        // The save dialog the OPML export opens. The picker is the plugin's; the
        // write is `files::save_text`, so a page can only save to a path the
        // reader chose in it.
        .plugin(tauri_plugin_dialog::init())
        // The local library's SQLite file. The schema is created by
        // `src/api/local/sqlite-db.ts` on first open rather than by a Rust
        // migration, so the table definitions have exactly one home and the
        // unit suite can run the same `CREATE TABLE` text against real SQLite.
        .plugin(tauri_plugin_sql::Builder::default().build())
        // `hardlyreader://subscribe?...`, from the phone's share extension. The
        // scheme itself is declared in the generated Info.plist by the Codemagic
        // workflow; this is the listener the page hears it on.
        .plugin(tauri_plugin_deep_link::init())
        .manage(lan::LanState::default())
        .invoke_handler(tauri::generate_handler![
            lan::lan_start,
            lan::lan_stop,
            lan::lan_status,
            // The device-sync document: one file, in a folder the reader
            // chose. The page names the folder; `sync.rs` names the file.
            sync::sync_read,
            sync::sync_write,
            // The OPML export and the sync archive: the dialog picks the path,
            // these write the bytes.
            files::save_text,
            files::save_bytes,

            // The phone's own share sheet. Registered on every platform so the
            // page has one name to call; it answers "no sheet here" everywhere
            // but iOS, where `src/lib/share.ts` never asks it in the first place.
            share::share_sheet,
            // The document half of the same sheet: the OPML export stages its
            // bytes in the app's cache and hands UIKit the file, whose "Save to
            // Files" is the only way a file leaves a phone.
            share::share_file,
            // Whether a sheet exists here at all, so the page asks once instead
            // of treating every platform's refusal as a failure to report.
            share::share_available,
            // The picture half of the same crossing: add one image to the
            // phone's photo library, with an answer rather than a sheet.
            share::save_photo,
            // The session token: out of the page's storage and into the shell's
            // own, one file per account, owner-only (`lib/secrets` on the page
            // side, `secrets.rs` here). Registered everywhere so the page has one
            // name to call; a platform with no store answers an error and the
            // page falls back to this device's storage and says so.
            secrets::secret_get,
            secrets::secret_set,
            secrets::secret_delete
        ])
        // A window that is gone is not a server: closing the reader stops the
        // share rather than leaving a socket open behind a closed window.
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::Destroyed = event {
                let state = window.app_handle().state::<lan::LanState>();
                let _ = lan::stop(state.inner());
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
