// Browser storage: SQLite compiled to WebAssembly (sql.js), with the database file
// kept in IndexedDB. Same schema as the desktop build, so vault files are interchangeable.

import { utf8, fromUtf8, downloadBlob } from '../util.js';

const IDB_NAME = 'sifr';
const IDB_STORE = 'files';
const FILE_KEY = 'vault.sqlite';
const NOT_A_VAULT = 'This file is not a Sifr vault.';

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
  #writing = Promise.resolve();

  constructor(db) { this.#db = db; }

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
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => this.flush(), 700);
  }

  /** Write the database file to IndexedDB now. */
  flush() {
    clearTimeout(this.#timer);
    this.#timer = null;
    const bytes = this.#db.export();
    this.#writing = this.#writing.then(() => saveFile(bytes)).catch((e) => console.error(e));
    return this.#writing;
  }

  async close() {
    if (this.#timer) await this.flush();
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

  /** Open the vault stored in this browser, or return null if there is none. */
  async open() {
    const bytes = await loadFile();
    hasVault = Boolean(bytes);
    return bytes ? WebVaultDB.from(bytes) : null;
  },

  async create() {
    const db = await WebVaultDB.from(null);
    hasVault = true;
    return db;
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
