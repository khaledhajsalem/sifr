// Browser storage: SQLite compiled to WebAssembly (sql.js), with the database file
// kept in IndexedDB. Same schema as the desktop build, so vault files are interchangeable.

import { utf8, fromUtf8, downloadBlob } from '../util.js';

const IDB_NAME = 'sifr';
const IDB_STORE = 'files';
const FILE_KEY = 'vault.sqlite';
const NOT_A_VAULT = 'This file is not a Sifr vault.';

/**
 * Why the stored vault could not be opened. `code` is 'storage' (the browser's storage
 * could not be read), 'engine' (the database engine did not load) or 'damaged' (what is
 * stored is not a readable vault). None of these means "there is no vault".
 */
export class VaultOpenError extends Error {
  constructor(code, message, cause) {
    super(message, { cause });
    this.name = 'VaultOpenError';
    this.code = code;
  }
}

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS vault (
    k TEXT PRIMARY KEY,
    v BLOB NOT NULL
  );
  CREATE TABLE IF NOT EXISTS items (
    id   TEXT PRIMARY KEY,   -- random 128-bit id
    wk   BLOB NOT NULL,      -- item key, wrapped under the vault key
    head BLOB NOT NULL,      -- encrypted metadata: type, title, parent, timestamps…
    body BLOB                -- encrypted content: note document or attachment bytes
  );
`;

// ── IndexedDB file slot ──────────────────────────────────────────────────────

function idb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(IDB_STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function fileOp(mode, fn) {
  const conn = await idb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = conn.transaction(IDB_STORE, mode);
      const req = fn(tx.objectStore(IDB_STORE));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = tx.onabort = () => reject(tx.error);
    });
  } finally {
    conn.close();
  }
}

const loadFile = async () => (await fileOp('readonly', (s) => s.get(FILE_KEY))) ?? null;
const saveFile = (bytes) => fileOp('readwrite', (s) => s.put(bytes, FILE_KEY));
const deleteFile = () => fileOp('readwrite', (s) => s.delete(FILE_KEY));

// ── SQLite ───────────────────────────────────────────────────────────────────

let sqlite;
function loadSqlite() {
  sqlite ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = new URL('../../vendor/sql-wasm.js', import.meta.url).href;
    script.onload = () => resolve(globalThis.initSqlJs({ locateFile: (f) => new URL(`../../vendor/${f}`, import.meta.url).href }));
    script.onerror = () => reject(new Error('Could not load the database engine.'));
    document.head.append(script);
  });
  return sqlite;
}

class WebVaultDB {
  #db;
  #timer = null;
  #writing = Promise.resolve();   // chain of writes; never rejects
  #result = Promise.resolve();    // outcome of the newest write
  #changes = 0;                   // statements run so far
  #queued = 0;                    // changes covered by the newest write
  #written = 0;                   // changes known to be in IndexedDB

  /** Called with the error whenever the file could not be written to IndexedDB. */
  onFailure = null;

  constructor(db) { this.#db = db; }

  /** True while there are changes that have not reached IndexedDB. */
  get dirty() { return this.#written < this.#changes; }

  static async from(bytes) {
    const SQL = await loadSqlite();
    let db;
    try {
      db = new SQL.Database(bytes ?? undefined);
      db.run(SCHEMA);
    } catch {
      throw new Error(NOT_A_VAULT);
    }
    const vault = new WebVaultDB(db);
    if (bytes && (await vault.getHeader())?.app !== 'sifr') {
      db.close();
      throw new Error(NOT_A_VAULT);
    }
    return vault;
  }

  #rows(sql, params = []) {
    const st = this.#db.prepare(sql);
    try {
      st.bind(params);
      const rows = [];
      while (st.step()) rows.push(st.getAsObject());
      return rows;
    } finally {
      st.free();
    }
  }

  #run(sql, params = []) {
    this.#db.run(sql, params);
    this.#persistSoon();
  }

  async getHeader() {
    const [row] = this.#rows(`SELECT v FROM vault WHERE k = 'header'`);
    return row ? JSON.parse(fromUtf8(row.v)) : null;
  }

  async setHeader(header) {
    this.#run(`INSERT OR REPLACE INTO vault (k, v) VALUES ('header', ?)`, [utf8(JSON.stringify(header))]);
  }

  async heads() { return this.#rows(`SELECT id, wk, head FROM items`); }

  async body(id) { return this.#rows(`SELECT body FROM items WHERE id = ?`, [id])[0]?.body ?? null; }

  /** One row as stored: { wk, head, body (first 512 bytes), bodyLength }. */
  async row(id) {
    return this.#rows(`SELECT wk, head, substr(body, 1, 512) AS body, coalesce(length(body), 0) AS bodyLength FROM items WHERE id = ?`, [id])[0] ?? null;
  }

  async insert(id, wk, head, body) {
    this.#run(`INSERT INTO items (id, wk, head, body) VALUES (?, ?, ?, ?)`, [id, wk, head, body]);
  }

  async update(id, head, body) {
    if (body === undefined) this.#run(`UPDATE items SET head = ? WHERE id = ?`, [head, id]);
    else this.#run(`UPDATE items SET head = ?, body = ? WHERE id = ?`, [head, body, id]);
  }

  async remove(ids) {
    if (!ids.length) return;
    this.#db.run('BEGIN');
    for (const id of ids) this.#db.run(`DELETE FROM items WHERE id = ?`, [id]);
    this.#db.run('COMMIT');
    this.#persistSoon();
  }

  async stats() {
    const [{ n }] = this.#rows(`SELECT count(*) AS n FROM items`);
    const [{ page_count: pages }] = this.#rows(`PRAGMA page_count`);
    const [{ page_size: size }] = this.#rows(`PRAGMA page_size`);
    return { items: n, bytes: pages * size };
  }

  /** Offer the whole encrypted database as a download. */
  async exportTo(fileName) {
    downloadBlob(new Blob([this.#db.export()], { type: 'application/octet-stream' }), fileName);
    return true;
  }

  #persistSoon() {
    this.#changes++;
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => this.flush().catch(() => {}), 700);   // failures go to onFailure
  }

  /**
   * Write the database file to IndexedDB now. Resolves only once the write has
   * committed, and rejects if it did not; the changes then stay pending, so the
   * next flush writes them again.
   */
  flush() {
    clearTimeout(this.#timer);
    this.#timer = null;
    if (this.#queued === this.#changes) return this.#result;   // nothing newer than the last write
    const upTo = this.#queued = this.#changes;
    const bytes = this.#db.export();
    const write = this.#writing.then(() => saveFile(bytes)).then(
      () => { this.#written = Math.max(this.#written, upTo); },
      (err) => {
        if (this.#queued === upTo) this.#queued = this.#written;
        this.onFailure?.(err);
        throw err;
      },
    );
    this.#writing = write.catch(() => {});
    this.#result = write;
    return write;
  }

  async close() {
    if (this.dirty) await this.flush().catch(() => {});
    await this.#writing;
    this.#db.close();
  }
}

/** Ask the user for a file. Resolves with null if they cancel. Must be called from a click. */
function pickFile(accept) {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.onchange = () => resolve(input.files[0] ?? null);
    input.oncancel = () => resolve(null);
    input.click();
  });
}

let hasVault = false;

export const webStorage = {
  kind: 'web',

  /**
   * Open the vault stored in this browser. Returns null only when storage was read
   * and holds no vault; every other problem throws a VaultOpenError.
   */
  async open() {
    let bytes;
    try {
      bytes = await loadFile();
    } catch (err) {
      hasVault = true;   // unknown, so treat whatever is there as worth keeping
      throw new VaultOpenError('storage', 'This browser’s storage could not be read.', err);
    }
    hasVault = Boolean(bytes);
    if (!bytes) return null;
    try {
      await loadSqlite();
    } catch (err) {
      throw new VaultOpenError('engine', 'The database engine could not be loaded.', err);
    }
    try {
      return await WebVaultDB.from(bytes);
    } catch (err) {
      throw new VaultOpenError('damaged', 'The vault stored in this browser could not be read. It may be damaged.', err);
    }
  },

  /** Start an empty vault. Never replaces one that is already stored here. */
  async create() {
    if (hasVault) throw new Error('A vault is already stored in this browser.');
    const db = await WebVaultDB.from(null);
    hasVault = true;
    return db;
  },

  /**
   * Hand the user whatever is stored here, byte for byte, even if it cannot be
   * opened. Resolves false when there is nothing to save.
   */
  async rescue() {
    const bytes = await loadFile();
    if (!bytes) return false;
    downloadBlob(new Blob([bytes], { type: 'application/octet-stream' }), `sifr-vault-rescued-${new Date().toISOString().slice(0, 10)}.sifr`);
    return true;
  },

  async destroy(db) {
    await db?.close().catch(() => {});
    await deleteFile();
    hasVault = false;
  },

  /**
   * Let the user choose a vault file. Returns null if cancelled, otherwise a candidate
   * to commit. In the browser, committing replaces the vault stored here.
   */
  async pick() {
    const file = await pickFile('.sifr,.sqlite,.db');
    if (!file) return null;
    const bytes = new Uint8Array(await file.arrayBuffer());
    const db = await WebVaultDB.from(bytes);   // throws if it is not a vault
    return {
      replaces: hasVault,
      async commit() { await saveFile(bytes); hasVault = true; return db; },
      async discard() { await db.close(); },
    };
  },

  async describe() {
    return { portable: false, location: 'This browser, in IndexedDB' };
  },
};
