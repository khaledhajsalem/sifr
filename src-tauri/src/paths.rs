//! Where Sifr keeps its files.
//!
//! Installed mode: the vault and settings live in the per-user application data folder.
//! Portable mode: if a file named `portable` (or `portable.txt`) sits next to the
//! executable, everything lives in a `SifrData` folder beside it, including the web
//! view's own profile, so nothing is written to the host machine.

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

pub const VAULT_FILE: &str = "vault.sifr";

#[derive(Clone)]
pub struct Locations {
    pub portable: bool,
    pub data_dir: PathBuf,
    /// Set only in portable mode.
    pub webview_dir: Option<PathBuf>,
}

impl Locations {
    pub fn resolve(app: &AppHandle) -> Result<Self, String> {
        let exe_dir = std::env::current_exe()
            .ok()
            .and_then(|p| p.parent().map(Path::to_path_buf));

        if let Some(dir) = exe_dir {
            if dir.join("portable").exists() || dir.join("portable.txt").exists() {
                let data_dir = dir.join("SifrData");
                fs::create_dir_all(&data_dir).map_err(|e| format!("Cannot create {}: {e}", data_dir.display()))?;
                return Ok(Self {
                    portable: true,
                    webview_dir: Some(data_dir.join("webview")),
                    data_dir,
                });
            }
        }

        let data_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
        fs::create_dir_all(&data_dir).map_err(|e| format!("Cannot create {}: {e}", data_dir.display()))?;
        Ok(Self {
            portable: false,
            data_dir,
            webview_dir: None,
        })
    }

    pub fn default_vault(&self) -> PathBuf {
        self.data_dir.join(VAULT_FILE)
    }

    fn config_file(&self) -> PathBuf {
        self.data_dir.join("config.json")
    }

    /// The vault to open at start-up: the last one chosen, or the default location.
    pub fn current_vault(&self) -> PathBuf {
        let stored = fs::read(self.config_file())
            .ok()
            .and_then(|bytes| serde_json::from_slice::<Config>(&bytes).ok())
            .and_then(|config| config.vault_path);
        match stored {
            // Relative paths are kept relative to the data folder so a portable
            // drive still works when its letter changes.
            Some(path) if path.is_relative() => self.data_dir.join(path),
            Some(path) => path,
            None => self.default_vault(),
        }
    }

    pub fn remember_vault(&self, path: &Path) -> Result<(), String> {
        let vault_path = if path == self.default_vault() {
            None
        } else {
            Some(
                path.strip_prefix(&self.data_dir)
                    .map(Path::to_path_buf)
                    .unwrap_or_else(|_| path.to_path_buf()),
            )
        };
        let json = serde_json::to_vec_pretty(&Config { vault_path }).map_err(|e| e.to_string())?;
        fs::write(self.config_file(), json).map_err(|e| format!("Cannot save settings: {e}"))
    }
}

#[derive(Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct Config {
    vault_path: Option<PathBuf>,
}
