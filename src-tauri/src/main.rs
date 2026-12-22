// Sifr desktop shell.
//
// The web view does all the cryptography. This process only stores ciphertext in
// a SQLite file, shows native file dialogs, and decides where files live.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;
mod paths;
mod pdf;
mod store;

use commands::AppState;
use std::sync::Mutex;
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

fn main() {
    tauri::Builder::default()
        // A second launch focuses the window that is already open: two processes
        // must never work on the same vault at once.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let locations = paths::Locations::resolve(app.handle())?;
            let store = store::Store::new(locations.current_vault());

            let webview_dir = locations.webview_dir.clone();
            // State first: the page may call a command the moment it loads.
            app.manage(AppState {
                store: Mutex::new(store),
                locations,
                pending: Mutex::new(None),
            });

            let mut window = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("Sifr")
                .inner_size(1280.0, 820.0)
                .min_inner_size(900.0, 580.0)
                .center();
            if let Some(dir) = webview_dir {
                window = window.data_directory(dir);
            }
            window.build()?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::vault_info,
            commands::vault_open,
            commands::vault_create,
            commands::vault_close,
            commands::vault_delete,
            commands::vault_pick,
            commands::vault_switch,
            commands::vault_export,
            commands::vault_header,
            commands::vault_set_header,
            commands::vault_stats,
            commands::items_heads,
            commands::item_body,
            commands::item_row,
            commands::item_insert,
            commands::item_update,
            commands::items_remove,
            commands::save_file,
            commands::note_pdf,
        ])
        .run(tauri::generate_context!())
        .expect("failed to start Sifr");
}
