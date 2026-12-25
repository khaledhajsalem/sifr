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
    ///
    /// The copy is written beside the target and takes its place only once it is
    /// complete and has been read back, so a failed export (a full disk, a pulled
    /// drive) never costs the backup that was already there.
    pub fn export_to(&self, target: &Path) -> Result<(), String> {
        if target == self.path {
            return Err("Choose a different file from the vault that is open.".to_string());
        }
        let conn = self.conn()?;
        let name = target
            .file_name()
            .ok_or_else(|| "That file name cannot be used.".to_string())?;
        let staging = target.with_file_name(format!(".{}.{}.partial", name.to_string_lossy(), std::process::id()));
        let _ = fs::remove_file(&staging); // left over from a run that was killed

        let written = write_copy(conn, &staging)
            .and_then(|()| fs::rename(&staging, target).map_err(|e| format!("Cannot write {}: {e}", target.display())));
        if written.is_err() {
            let _ = fs::remove_file(&staging);
        }
        written
    }
}

/// Write a copy of the open vault to `path`, which must not exist, and make sure it is
/// a readable, intact vault that has reached the disk.
fn write_copy(conn: &Connection, path: &Path) -> Result<(), String> {
    let text = path
        .to_str()
        .ok_or_else(|| "That file name cannot be used.".to_string())?;
    sql(conn.execute("VACUUM INTO ?1", params![text]))?;

    const UNVERIFIED: &str = "The exported copy could not be verified, so it was not kept.";
    if probe(path) != Probe::Vault {
        return Err(UNVERIFIED.to_string());
    }
    let copy =
        Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(|_| UNVERIFIED.to_string())?;
    let verdict: String = copy
        .query_row("PRAGMA quick_check", [], |row| row.get(0))
        .map_err(|_| UNVERIFIED.to_string())?;
    drop(copy);
    if verdict != "ok" {
        return Err(UNVERIFIED.to_string());
    }
    fs::OpenOptions::new()
        .write(true)
        .open(path)
        .and_then(|file| file.sync_all())
        .map_err(|e| format!("Cannot write {}: {e}", path.display()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU32, Ordering};

    const HEADER: &[u8] = br#"{"app":"sifr","format":1}"#;

    /// A scratch directory that removes itself.
    struct Scratch(PathBuf);

    impl Scratch {
        fn new() -> Self {
            static NEXT: AtomicU32 = AtomicU32::new(0);
            let dir = std::env::temp_dir().join(format!(
                "sifr-test-{}-{}",
                std::process::id(),
                NEXT.fetch_add(1, Ordering::Relaxed)
            ));
            fs::create_dir_all(&dir).unwrap();
            Self(dir)
        }

        fn file(&self, name: &str) -> PathBuf {
            self.0.join(name)
        }
    }

    impl Drop for Scratch {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn vault_with_item(path: PathBuf, id: &str, body: &[u8]) -> Store {
        let mut store = Store::new(path);
        store.create().unwrap();
        store.set_header(HEADER).unwrap();
        store.insert(id, b"wk", b"head", Some(body)).unwrap();
        store
    }

    fn body_in(path: &Path, id: &str) -> Option<Vec<u8>> {
        let mut store = Store::new(path.to_path_buf());
        assert!(store.open().unwrap(), "{} should open as a vault", path.display());
        store.body(id).unwrap()
    }

    fn staging_for(target: &Path) -> PathBuf {
        let name = target.file_name().unwrap().to_string_lossy();
        target.with_file_name(format!(".{name}.{}.partial", std::process::id()))
    }

    #[test]
    fn open_reports_a_missing_vault_as_absent_not_as_an_error() {
        let scratch = Scratch::new();
        let mut store = Store::new(scratch.file("vault.sifr"));
        assert!(!store.open().unwrap());
    }

    #[test]
    fn open_refuses_a_file_that_is_not_a_vault() {
        let scratch = Scratch::new();
        let path = scratch.file("vault.sifr");
        fs::write(&path, b"these bytes are not a database").unwrap();
        let mut store = Store::new(path.clone());
        assert!(store.open().is_err());
        assert_eq!(fs::read(&path).unwrap(), b"these bytes are not a database");
    }

    #[test]
    fn create_never_overwrites_an_existing_vault_or_a_foreign_file() {
        let scratch = Scratch::new();
        let path = scratch.file("vault.sifr");
        drop(vault_with_item(path.clone(), "a", b"first"));
        assert!(Store::new(path.clone()).create().is_err());
        assert_eq!(body_in(&path, "a").as_deref(), Some(&b"first"[..]));

        let foreign = scratch.file("notes.txt");
        fs::write(&foreign, b"not ours").unwrap();
        assert!(Store::new(foreign.clone()).create().is_err());
        assert_eq!(fs::read(&foreign).unwrap(), b"not ours");
    }

    #[test]
    fn export_writes_a_vault_that_opens_and_leaves_nothing_else_behind() {
        let scratch = Scratch::new();
        let store = vault_with_item(scratch.file("vault.sifr"), "a", b"ciphertext");
        let target = scratch.file("backup.sifr");
        store.export_to(&target).unwrap();
        assert_eq!(body_in(&target, "a").as_deref(), Some(&b"ciphertext"[..]));
        assert!(!staging_for(&target).exists());
    }

    #[test]
    fn export_replaces_an_older_backup() {
        let scratch = Scratch::new();
        let target = scratch.file("backup.sifr");
        let store = vault_with_item(scratch.file("vault.sifr"), "a", b"old");
        store.export_to(&target).unwrap();
        store.update("a", b"head", Some(b"new")).unwrap();
        store.export_to(&target).unwrap();
        assert_eq!(body_in(&target, "a").as_deref(), Some(&b"new"[..]));
    }

    #[test]
    fn a_failed_export_keeps_the_backup_that_was_already_there() {
        let scratch = Scratch::new();
        let target = scratch.file("backup.sifr");
        let store = vault_with_item(scratch.file("vault.sifr"), "a", b"old");
        store.export_to(&target).unwrap();
        store.update("a", b"head", Some(b"new")).unwrap();

        // Something sits where the new copy has to be written, so the export cannot finish.
        fs::create_dir(staging_for(&target)).unwrap();
        assert!(store.export_to(&target).is_err());
        assert_eq!(body_in(&target, "a").as_deref(), Some(&b"old"[..]));
    }

    #[test]
    fn export_refuses_to_write_over_the_open_vault() {
        let scratch = Scratch::new();
        let path = scratch.file("vault.sifr");
        let store = vault_with_item(path.clone(), "a", b"ciphertext");
        assert!(store.export_to(&path).is_err());
        assert_eq!(store.body("a").unwrap().as_deref(), Some(&b"ciphertext"[..]));
    }
}
