//! The vault file: a SQLite database that holds nothing but ciphertext.
//!
//! All encryption happens in the web view. This module never sees a key or a
//! byte of plaintext; it stores and returns opaque blobs. The schema is the same
//! one the browser build uses, so vault files are interchangeable.

use rusqlite::{params, Connection, OpenFlags, OptionalExtension};
use std::fs;
use std::path::{Path, PathBuf};

const APP_ID: &str = "sifr";
const NOT_A_VAULT: &str = "This file is not a Sifr vault.";

const SCHEMA: &str = "
    CREATE TABLE IF NOT EXISTS vault (
        k TEXT PRIMARY KEY,
        v BLOB NOT NULL
    );
    CREATE TABLE IF NOT EXISTS items (
        id   TEXT PRIMARY KEY,
        wk   BLOB NOT NULL,
        head BLOB NOT NULL,
        body BLOB
    );
";

/// What is needed to list an item: its id, its wrapped key and its encrypted head.
pub struct Head {
    pub id: String,
    pub wk: Vec<u8>,
    pub head: Vec<u8>,
}

pub struct Row {
    pub wk: Vec<u8>,
    pub head: Vec<u8>,
    pub body_prefix: Vec<u8>,
    pub body_len: u64,
}

pub struct Store {
    path: PathBuf,
    conn: Option<Connection>,
}

fn sql<T>(result: rusqlite::Result<T>) -> Result<T, String> {
    result.map_err(|e| format!("Database error: {e}"))
}

fn connect(path: &Path) -> Result<Connection, String> {
    let conn = Connection::open(path).map_err(|e| format!("Cannot open {}: {e}", path.display()))?;
    // One self-contained file (no -wal / -shm companions), durable writes,
    // and deleted pages overwritten rather than left behind.
    conn.execute_batch("PRAGMA journal_mode = DELETE; PRAGMA synchronous = FULL; PRAGMA secure_delete = ON;")
        .map_err(|_| NOT_A_VAULT.to_string())?;
    conn.execute_batch(SCHEMA).map_err(|_| NOT_A_VAULT.to_string())?;
    Ok(conn)
}

fn read_header(conn: &Connection) -> Result<Option<Vec<u8>>, String> {
    conn.query_row("SELECT v FROM vault WHERE k = 'header'", [], |row| row.get(0))
        .optional()
        .map_err(|_| NOT_A_VAULT.to_string())
}

fn is_sifr_header(header: &[u8]) -> bool {
    serde_json::from_slice::<serde_json::Value>(header)
        .map(|value| value["app"] == APP_ID)
        .unwrap_or(false)
}

/// What sits at a path, determined without modifying it.
#[derive(PartialEq)]
enum Probe {
    Missing,
    /// Nothing usable yet: an empty file, or a setup that never finished.
    Unfinished,
    Vault,
    Foreign,
}

fn probe(path: &Path) -> Probe {
    let Ok(meta) = fs::metadata(path) else {
        return Probe::Missing;
    };
    if !meta.is_file() {
        return Probe::Foreign;
    }
    if meta.len() == 0 {
        return Probe::Unfinished;
    }
    let Ok(conn) = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY) else {
        return Probe::Foreign;
    };
    match read_header(&conn) {
        Ok(Some(header)) if is_sifr_header(&header) => Probe::Vault,
        Ok(None) => Probe::Unfinished,
        _ => Probe::Foreign,
    }
}

/// Check that a file is a Sifr vault without modifying it.
pub fn validate(path: &Path) -> Result<(), String> {
    if probe(path) == Probe::Vault {
        Ok(())
    } else {
        Err(NOT_A_VAULT.to_string())
    }
}

impl Store {
    pub fn new(path: PathBuf) -> Self {
        Self { path, conn: None }
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    pub fn set_path(&mut self, path: PathBuf) {
        self.close();
        self.path = path;
    }

    pub fn close(&mut self) {
        self.conn = None;
    }

    fn conn(&self) -> Result<&Connection, String> {
        self.conn.as_ref().ok_or_else(|| "No vault is open.".to_string())
    }

    /// Open the vault at the current path. Returns false when there is none yet.
    pub fn open(&mut self) -> Result<bool, String> {
        self.close();
        match probe(&self.path) {
            Probe::Missing | Probe::Unfinished => Ok(false),
            Probe::Foreign => Err(NOT_A_VAULT.to_string()),
            Probe::Vault => {
                self.conn = Some(connect(&self.path)?);
                Ok(true)
            }
        }
    }

    /// Start an empty vault file at the current path. Never overwrites a vault or a foreign file.
    pub fn create(&mut self) -> Result<(), String> {
        self.close();
        match probe(&self.path) {
            Probe::Vault => return Err("A vault already exists at this location.".to_string()),
            Probe::Foreign => {
                return Err(format!(
                    "{} already exists and is not a Sifr vault.",
                    self.path.display()
                ))
            }
            Probe::Unfinished => {
                fs::remove_file(&self.path).map_err(|e| format!("Cannot replace {}: {e}", self.path.display()))?
            }
            Probe::Missing => {}
        }
        if let Some(parent) = self.path.parent() {
            fs::create_dir_all(parent).map_err(|e| format!("Cannot create {}: {e}", parent.display()))?;
        }
        self.conn = Some(connect(&self.path)?);
        Ok(())
    }

    pub fn delete(&mut self) -> Result<(), String> {
        self.close();
        if self.path.is_file() {
            fs::remove_file(&self.path).map_err(|e| format!("Cannot delete {}: {e}", self.path.display()))?;
        }
        Ok(())
    }

    pub fn header(&self) -> Result<Option<Vec<u8>>, String> {
        read_header(self.conn()?)
    }

    pub fn set_header(&self, header: &[u8]) -> Result<(), String> {
        if !is_sifr_header(header) {
            return Err("Refusing to store an invalid vault header.".to_string());
        }
        sql(self.conn()?.execute(
            "INSERT OR REPLACE INTO vault (k, v) VALUES ('header', ?1)",
            params![header],
        ))
        .map(drop)
    }

    /// Every item's id, wrapped key and encrypted head.
    pub fn heads(&self) -> Result<Vec<Head>, String> {
        let conn = self.conn()?;
        let mut stmt = sql(conn.prepare("SELECT id, wk, head FROM items"))?;
        let rows = sql(stmt.query_map([], |row| {
            Ok(Head {
                id: row.get(0)?,
                wk: row.get(1)?,
                head: row.get(2)?,
            })
        }))?;
        sql(rows.collect())
    }

    pub fn body(&self, id: &str) -> Result<Option<Vec<u8>>, String> {
        let found: Option<Option<Vec<u8>>> = sql(self
            .conn()?
            .query_row("SELECT body FROM items WHERE id = ?1", params![id], |row| row.get(0))
            .optional())?;
        Ok(found.flatten())
    }

    pub fn row(&self, id: &str) -> Result<Option<Row>, String> {
        sql(self
            .conn()?
            .query_row(
                "SELECT wk, head, substr(body, 1, 512), coalesce(length(body), 0) FROM items WHERE id = ?1",
                params![id],
                |row| {
                    Ok(Row {
                        wk: row.get(0)?,
                        head: row.get(1)?,
                        body_prefix: row.get::<_, Option<Vec<u8>>>(2)?.unwrap_or_default(),
                        body_len: row.get::<_, i64>(3)? as u64,
                    })
                },
            )
            .optional())
    }

    pub fn insert(&self, id: &str, wk: &[u8], head: &[u8], body: Option<&[u8]>) -> Result<(), String> {
        sql(self.conn()?.execute(
            "INSERT INTO items (id, wk, head, body) VALUES (?1, ?2, ?3, ?4)",
            params![id, wk, head, body],
        ))
        .map(drop)
    }

    /// Replace an item's head and, when given, its body.
    pub fn update(&self, id: &str, head: &[u8], body: Option<&[u8]>) -> Result<(), String> {
        let conn = self.conn()?;
        sql(match body {
            Some(body) => conn.execute(
                "UPDATE items SET head = ?1, body = ?2 WHERE id = ?3",
                params![head, body, id],
            ),
            None => conn.execute("UPDATE items SET head = ?1 WHERE id = ?2", params![head, id]),
        })
        .map(drop)
    }

    pub fn remove(&mut self, ids: &[String]) -> Result<(), String> {
        let conn = self.conn.as_mut().ok_or_else(|| "No vault is open.".to_string())?;
        let tx = sql(conn.transaction())?;
        for id in ids {
            sql(tx.execute("DELETE FROM items WHERE id = ?1", params![id]))?;
        }
        sql(tx.commit())
    }

    /// (number of items, size of the database in bytes)
    pub fn stats(&self) -> Result<(u64, u64), String> {
        let conn = self.conn()?;
        let items: i64 = sql(conn.query_row("SELECT count(*) FROM items", [], |row| row.get(0)))?;
        let pages: i64 = sql(conn.query_row("PRAGMA page_count", [], |row| row.get(0)))?;
        let size: i64 = sql(conn.query_row("PRAGMA page_size", [], |row| row.get(0)))?;
        Ok((items as u64, (pages * size) as u64))
    }

    /// Write a compact, consistent copy of the vault to another file.
    pub fn export_to(&self, target: &Path) -> Result<(), String> {
        if target == self.path {
            return Err("Choose a different file from the vault that is open.".to_string());
        }
        if target.exists() {
            fs::remove_file(target).map_err(|e| format!("Cannot replace {}: {e}", target.display()))?;
        }
        let target = target
            .to_str()
            .ok_or_else(|| "That file name cannot be used.".to_string())?;
        sql(self.conn()?.execute("VACUUM INTO ?1", params![target])).map(drop)
    }
}
