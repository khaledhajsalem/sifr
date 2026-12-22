//! Commands the web view can call.
//!
//! Binary data travels as raw bytes, never as JSON. Frames are little-endian:
//! a `u32` length followed by that many bytes. The web view never supplies a
//! file-system path: files are chosen through native dialogs opened here.

use crate::paths::Locations;
use crate::store::{self, Store};
use serde::Serialize;
use std::fs;
use std::path::PathBuf;
use std::sync::{Mutex, MutexGuard};
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{AppHandle, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

pub struct AppState {
    pub store: Mutex<Store>,
    pub locations: Locations,
    /// A vault file the user picked but has not switched to yet.
    pub pending: Mutex<Option<PathBuf>>,
}

impl AppState {
    fn store(&self) -> Result<MutexGuard<'_, Store>, String> {
        self.store
            .lock()
            .map_err(|_| "The vault is unavailable after an internal error. Restart Sifr.".to_string())
    }
}

// ── Framing ──────────────────────────────────────────────────────────────────

fn put(out: &mut Vec<u8>, bytes: &[u8]) {
    out.extend_from_slice(&(bytes.len() as u32).to_le_bytes());
    out.extend_from_slice(bytes);
}

struct Reader<'a>(&'a [u8]);

impl<'a> Reader<'a> {
    fn take(&mut self, n: usize) -> Result<&'a [u8], String> {
        if self.0.len() < n {
            return Err("Malformed request.".to_string());
        }
        let (head, rest) = self.0.split_at(n);
        self.0 = rest;
        Ok(head)
    }

    fn frame(&mut self) -> Result<&'a [u8], String> {
        let len = u32::from_le_bytes(self.take(4)?.try_into().unwrap()) as usize;
        self.take(len)
    }

    /// A one-byte presence flag followed by the rest of the buffer.
    fn optional_rest(&mut self) -> Result<Option<&'a [u8]>, String> {
        let present = self.take(1)?[0] == 1;
        Ok(present.then_some(std::mem::take(&mut self.0)))
    }
}

fn raw_body<'a>(request: &'a Request<'_>) -> Result<&'a [u8], String> {
    match request.body() {
        InvokeBody::Raw(bytes) => Ok(bytes),
        InvokeBody::Json(_) => Err("Expected binary data.".to_string()),
    }
}

fn header<'a>(request: &'a Request<'_>, name: &str) -> Result<&'a str, String> {
    request
        .headers()
        .get(name)
        .and_then(|value| value.to_str().ok())
        .ok_or_else(|| format!("Missing {name}."))
}

/// Item ids are 32 lowercase hex characters.
fn item_id<'a>(request: &'a Request<'_>) -> Result<&'a str, String> {
    let id = header(request, "x-item-id")?;
    if id.len() == 32 && id.bytes().all(|b| b.is_ascii_hexdigit()) {
        Ok(id)
    } else {
        Err("Invalid item id.".to_string())
    }
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        let escaped = if bytes[i] == b'%' {
            input
                .get(i + 1..i + 3)
                .and_then(|pair| u8::from_str_radix(pair, 16).ok())
        } else {
            None
        };
        match escaped {
            Some(byte) => {
                out.push(byte);
                i += 3;
            }
            None => {
                out.push(bytes[i]);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Reduce a suggested file name to something safe to offer in a save dialog.
fn safe_file_name(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| {
            if c.is_control() || r#"\/:*?"<>|"#.contains(c) {
                '_'
            } else {
                c
            }
        })
        .collect();
    let trimmed = cleaned.trim().trim_matches('.');
    if trimmed.is_empty() {
        "file".to_string()
    } else {
        trimmed.chars().take(180).collect()
    }
}

// ── Vault lifecycle ──────────────────────────────────────────────────────────

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultInfo {
    path: String,
    portable: bool,
}

#[tauri::command(async)]
pub fn vault_info(state: State<'_, AppState>) -> Result<VaultInfo, String> {
    Ok(VaultInfo {
        path: state.store()?.path().display().to_string(),
        portable: state.locations.portable,
    })
}

/// Open the current vault file. Returns false when no vault has been created yet.
#[tauri::command(async)]
pub fn vault_open(state: State<'_, AppState>) -> Result<bool, String> {
    state.store()?.open()
}

#[tauri::command(async)]
pub fn vault_create(state: State<'_, AppState>) -> Result<(), String> {
    state.store()?.create()
}

#[tauri::command(async)]
pub fn vault_close(state: State<'_, AppState>) -> Result<(), String> {
    state.store()?.close();
    Ok(())
}

/// Delete the current vault file and go back to the default location.
#[tauri::command(async)]
pub fn vault_delete(state: State<'_, AppState>) -> Result<(), String> {
    let mut store = state.store()?;
    store.delete()?;
    let default = state.locations.default_vault();
    state.locations.remember_vault(&default)?;
    store.set_path(default);
    Ok(())
}

/// Let the user pick another vault file. Nothing changes until `vault_switch`.
/// Returns the chosen path, or null if cancelled.
#[tauri::command(async)]
pub fn vault_pick(app: AppHandle, window: WebviewWindow, state: State<'_, AppState>) -> Result<Option<String>, String> {
    let picked = app
        .dialog()
        .file()
        .set_parent(&window)
        .set_title("Open a Sifr vault")
        .add_filter("Sifr vault", &["sifr"])
        .add_filter("All files", &["*"])
        .blocking_pick_file();
    let Some(picked) = picked else { return Ok(None) };
    let path = picked.into_path().map_err(|e| e.to_string())?;
    store::validate(&path)?;
    let shown = path.display().to_string();
    *state.pending.lock().map_err(|_| "Internal error.".to_string())? = Some(path);
    Ok(Some(shown))
}

/// Close the current vault and make the picked file the active one.
#[tauri::command(async)]
pub fn vault_switch(state: State<'_, AppState>) -> Result<(), String> {
    let path = state
        .pending
        .lock()
        .map_err(|_| "Internal error.".to_string())?
        .take()
        .ok_or_else(|| "No vault file was chosen.".to_string())?;
    store::validate(&path)?;
    let mut store = state.store()?;
    state.locations.remember_vault(&path)?;
    store.set_path(path);
    store.open().map(drop)
}

/// Save a copy of the open vault wherever the user chooses. Returns false if cancelled.
#[tauri::command(async)]
pub fn vault_export(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
    suggested_name: String,
) -> Result<bool, String> {
    let picked = app
        .dialog()
        .file()
        .set_parent(&window)
        .set_title("Export vault")
        .set_file_name(safe_file_name(&suggested_name))
        .add_filter("Sifr vault", &["sifr"])
        .blocking_save_file();
    let Some(picked) = picked else { return Ok(false) };
    let path = picked.into_path().map_err(|e| e.to_string())?;
    state.store()?.export_to(&path)?;
    Ok(true)
}

// ── Header and items ─────────────────────────────────────────────────────────

/// The public vault header as JSON text, or null for a vault that is still being set up.
#[tauri::command(async)]
pub fn vault_header(state: State<'_, AppState>) -> Result<Option<String>, String> {
    Ok(state
        .store()?
        .header()?
        .map(|bytes| String::from_utf8_lossy(&bytes).into_owned()))
}

#[tauri::command(async)]
pub fn vault_set_header(state: State<'_, AppState>, header: String) -> Result<(), String> {
    state.store()?.set_header(header.as_bytes())
}

#[derive(Serialize)]
pub struct Stats {
    items: u64,
    bytes: u64,
}

#[tauri::command(async)]
pub fn vault_stats(state: State<'_, AppState>) -> Result<Stats, String> {
    let (items, bytes) = state.store()?.stats()?;
    Ok(Stats { items, bytes })
}

/// All items as repeated `[id][wk][head]` frames.
#[tauri::command(async)]
pub fn items_heads(state: State<'_, AppState>) -> Result<Response, String> {
    let mut out = Vec::new();
    for item in state.store()?.heads()? {
        put(&mut out, item.id.as_bytes());
        put(&mut out, &item.wk);
        put(&mut out, &item.head);
    }
    Ok(Response::new(out))
}

/// `[1][body…]`, or `[0]` when the item has no body.
#[tauri::command(async)]
pub fn item_body(state: State<'_, AppState>, id: String) -> Result<Response, String> {
    Ok(Response::new(match state.store()?.body(&id)? {
        Some(body) => {
            let mut out = Vec::with_capacity(body.len() + 1);
            out.push(1);
            out.extend_from_slice(&body);
            out
        }
        None => vec![0],
    }))
}

/// `[1][wk][head][body prefix][u64 body length]` exactly as stored, or `[0]` if unknown.
#[tauri::command(async)]
pub fn item_row(state: State<'_, AppState>, id: String) -> Result<Response, String> {
    Ok(Response::new(match state.store()?.row(&id)? {
        Some(row) => {
            let mut out = vec![1];
            put(&mut out, &row.wk);
            put(&mut out, &row.head);
            put(&mut out, &row.body_prefix);
            out.extend_from_slice(&row.body_len.to_le_bytes());
            out
        }
        None => vec![0],
    }))
}

/// Body: `[wk][head][flag][body…]`. Header `x-item-id`.
#[tauri::command(async)]
pub fn item_insert(request: Request<'_>, state: State<'_, AppState>) -> Result<(), String> {
    let id = item_id(&request)?;
    let mut reader = Reader(raw_body(&request)?);
    let wk = reader.frame()?;
    let head = reader.frame()?;
    let body = reader.optional_rest()?;
    state.store()?.insert(id, wk, head, body)
}

/// Body: `[head][flag][body…]`. Header `x-item-id`. Without a body, only the head changes.
#[tauri::command(async)]
pub fn item_update(request: Request<'_>, state: State<'_, AppState>) -> Result<(), String> {
    let id = item_id(&request)?;
    let mut reader = Reader(raw_body(&request)?);
    let head = reader.frame()?;
    let body = reader.optional_rest()?;
    state.store()?.update(id, head, body)
}

#[tauri::command(async)]
pub fn items_remove(state: State<'_, AppState>, ids: Vec<String>) -> Result<(), String> {
    state.store()?.remove(&ids)
}

// ── Saving decrypted content ─────────────────────────────────────────────────

/// Ask where to save, then write the bytes there. Header `x-file-name` (percent-encoded).
/// Returns false if the user cancelled.
#[tauri::command(async)]
pub fn save_file(app: AppHandle, window: WebviewWindow, request: Request<'_>) -> Result<bool, String> {
    let name = safe_file_name(&percent_decode(header(&request, "x-file-name")?));
    let bytes = raw_body(&request)?;
    let picked = app
        .dialog()
        .file()
        .set_parent(&window)
        .set_title("Save file")
        .set_file_name(name)
        .blocking_save_file();
    let Some(picked) = picked else { return Ok(false) };
    let path = picked.into_path().map_err(|e| e.to_string())?;
    fs::write(&path, bytes).map_err(|e| format!("Cannot write {}: {e}", path.display()))?;
    Ok(true)
}

/// Save the note the page has laid out for print as a PDF.
/// Returns "saved" or "cancelled"; or "unavailable" on platforms whose web view cannot
/// write a PDF directly, where the page falls back to the print dialog.
#[tauri::command(async)]
pub fn note_pdf(
    app: AppHandle,
    window: WebviewWindow,
    suggested_name: String,
    paper: String,
) -> Result<&'static str, String> {
    #[cfg(windows)]
    {
        let picked = app
            .dialog()
            .file()
            .set_parent(&window)
            .set_title("Export note as PDF")
            .set_file_name(safe_file_name(&suggested_name))
            .add_filter("PDF document", &["pdf"])
            .blocking_save_file();
        let Some(picked) = picked else { return Ok("cancelled") };
        let path = picked.into_path().map_err(|e| e.to_string())?;
        crate::pdf::write(&window, &path, crate::pdf::Paper::parse(&paper))?;
        Ok("saved")
    }
    #[cfg(not(windows))]
    {
        let _ = (app, window, suggested_name, paper);
        Ok("unavailable")
    }
}
