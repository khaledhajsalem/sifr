// The unlocked vault: an in-memory, decrypted view of item metadata, and the only
// place where plaintext is turned into ciphertext on its way to the database.
//
// Item kinds (stored inside the encrypted head, never in the clear):
//   folder    { t, name, parent, created }
//   notebook  { t, name, folder, color, created }
//   note      { t, title, notebook, excerpt, words, files, pinned, fav, trashed, created, updated }
//   file      { t, name, mime, size, note, created }

import * as C from './crypto.js';
import { utf8, fromUtf8, newId, docText, wordCount } from './util.js';

export { WrongPasswordError, InvalidRecoveryKeyError } from './crypto.js';

export const NOTEBOOK_COLORS = ['amber', 'coral', 'rose', 'violet', 'blue', 'teal', 'green', 'slate'];
export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;

export class Vault {
  #db;
  #vaultKey;
  #keys = new Map();   // id → CryptoKey
  #urls = new Map();   // attachment id → object URL
  #text = new Map();   // note id → lower-cased full text, for search
  #queue = Promise.resolve();
  #pending = 0;        // writes queued or running
  items = new Map();   // id → decrypted head (+ id)
  header;
  onChange = () => {};
  /** Called with the error whenever a change could not be written to storage. */
  onWriteError = () => {};

  constructor(db, header, vaultKey) {
    this.#db = db;
    this.header = header;
    this.#vaultKey = vaultKey;
    db.onFailure = (err) => this.onWriteError(err);
  }

  /** True while a change is still on its way to storage. */
  get unsaved() { return this.#pending > 0 || Boolean(this.#db.dirty); }

  /** Returns the new vault and its recovery key, which must be shown to the user once. */
  static async create(db, password, onStep) {
    const { header, vaultKey, recoveryKey } = await C.createVault(password, onStep);
    await db.setHeader(header);
    return { vault: new Vault(db, header, vaultKey), recoveryKey };
  }

  static async unlock(db, password) {
    const header = await db.getHeader();
    const vault = new Vault(db, header, await C.unlockVault(header, password));
    await vault.#load();
    return vault;
  }

  /** Check a password against the vault in `db` without opening it. Throws WrongPasswordError. */
  static async checkPassword(db, password) {
    await C.unlockVault(await db.getHeader(), password);
  }

  /** Forgotten password: open with the recovery key and set a new password. */
  static async recover(db, recoveryKey, newPassword) {
    const { header, vaultKey } = await C.recoverVault(await db.getHeader(), recoveryKey, newPassword);
    await db.setHeader(header);
    await db.flush();
    const vault = new Vault(db, header, vaultKey);
    await vault.#load();
    return vault;
  }

  async #setHeader(header) {
    await this.#write(() => this.#db.setHeader(header));
    this.header = header;
    await this.#db.flush();
  }

  /** Throws WrongPasswordError if the current password is wrong. */
  async changePassword(currentPassword, newPassword) {
    await this.#setHeader(await C.changePassword(this.header, currentPassword, newPassword));
  }

  /** Issue a new recovery key and retire the old one. Returns the key to show once. */
  async newRecoveryKey(password) {
    const { header, recoveryKey } = await C.rotateRecoveryKey(this.header, password);
    await this.#setHeader(header);
    return recoveryKey;
  }

  async #load() {
    const rows = await this.#db.heads();
    for (let i = 0; i < rows.length; i += 64) {
      await Promise.all(rows.slice(i, i + 64).map(async ({ id, wk, head }) => {
        const key = await C.openItemKey(this.#vaultKey, id, wk);
        const item = JSON.parse(fromUtf8(await C.openField(key, id, 'head', head)));
        item.id = id;
        this.#keys.set(id, key);
        this.items.set(id, item);
      }));
    }
  }

  // Writes are serialised so the newest head always lands last. A failed write is
  // reported, and the caller still gets the rejection.
  #write(fn) {
    this.#pending++;
    const p = this.#queue.then(fn);
    this.#queue = p.then(
      () => { this.#pending--; },
      (err) => { this.#pending--; this.onWriteError(err); },
    );
    return p;
  }

  #encodeHead(item) {
    const { id, ...head } = item;
    return C.sealField(this.#keys.get(id), id, 'head', utf8(JSON.stringify(head)));
  }

  async #insert(head, bodyBytes = null) {
    const id = newId();
    const item = { ...head, id };
    await this.#write(async () => {
      const { key, wrapped } = await C.newItemKey(this.#vaultKey, id);
      this.#keys.set(id, key);
      const headCt = await this.#encodeHead(item);
      const bodyCt = bodyBytes ? await C.sealField(key, id, 'body', bodyBytes) : null;
      await this.#db.insert(id, wrapped, headCt, bodyCt);
      this.items.set(id, item);
    });
    this.onChange();
    return id;
  }

  /** Change metadata of an item and re-encrypt its head. */
  async patch(id, changes) {
    const item = this.items.get(id);
    if (!item) return;
    Object.assign(item, changes);
    await this.#write(async () => {
      if (this.items.has(id)) await this.#db.update(id, await this.#encodeHead(item));
    });
    this.onChange();
  }

  #remove(ids) {
    for (const id of ids) {
      this.items.delete(id);
      this.#keys.delete(id);
      this.#text.delete(id);
      const url = this.#urls.get(id);
      if (url) { URL.revokeObjectURL(url); this.#urls.delete(id); }
    }
    return this.#write(() => this.#db.remove(ids));
  }

  // ── Queries ────────────────────────────────────────────────────────────────

  get(id) { return this.items.get(id) ?? null; }
  #kind(t) { return [...this.items.values()].filter((i) => i.t === t); }
  get folders() { return this.#kind('folder').sort(byName); }
  get notebooks() { return this.#kind('notebook').sort(byName); }
  get notes() { return this.#kind('note'); }
  get liveNotes() { return this.notes.filter((n) => !n.trashed); }
  get files() { return this.#kind('file'); }

  /** Notes matching every word of the query, in title or full text. */
  search(query) {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    if (!terms.length) return [];
    return this.liveNotes.filter((n) => {
      const hay = `${n.title}\n${n.excerpt}\n${this.#text.get(n.id) ?? ''}`.toLowerCase();
      return terms.every((t) => hay.includes(t));
    });
  }

  /** Decrypt note bodies in the background so search covers full text. */
  async buildSearchIndex() {
    for (const note of this.notes) {
      if (!this.#vaultKey) return;
      if (this.#text.has(note.id)) continue;
      const doc = await this.readNote(note.id).catch(() => null);
      if (doc) this.#text.set(note.id, docText(doc).toLowerCase());
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  // ── Folders and notebooks ──────────────────────────────────────────────────

  createFolder(name, parent = null) {
    return this.#insert({ t: 'folder', name, parent, created: Date.now() });
  }

  createNotebook(name, folder = null, color) {
    color ??= NOTEBOOK_COLORS[this.notebooks.length % NOTEBOOK_COLORS.length];
    return this.#insert({ t: 'notebook', name, folder, color, created: Date.now() });
  }

  /** Deleting a folder only removes the grouping: its contents move up one level. */
  async deleteFolder(id) {
    const folder = this.get(id);
    if (!folder) return;
    for (const f of this.folders) if (f.parent === id) await this.patch(f.id, { parent: folder.parent });
    for (const nb of this.notebooks) if (nb.folder === id) await this.patch(nb.id, { folder: folder.parent });
    await this.#remove([id]);
    this.onChange();
  }

  /** Deleting a notebook moves its notes to the trash, where they can be restored. */
  async deleteNotebook(id) {
    const now = Date.now();
    for (const n of this.notes) {
      if (n.notebook === id) await this.patch(n.id, { notebook: null, trashed: n.trashed ?? now });
    }
    await this.#remove([id]);
    this.onChange();
  }

  /** True when `folderId` is `ancestorId` or sits somewhere beneath it. */
  isWithin(folderId, ancestorId) {
    for (let f = this.get(folderId); f; f = this.get(f.parent)) if (f.id === ancestorId) return true;
    return false;
  }

  // ── Notes ──────────────────────────────────────────────────────────────────

  createNote(notebook = null, { title = '', doc = null, ...extra } = {}) {
    const now = Date.now();
    const text = doc ? docText(doc) : '';
    const head = {
      t: 'note', title, notebook,
      excerpt: excerptOf(text), words: wordCount(text), files: countFiles(doc),
      pinned: false, fav: false, trashed: null, created: now, updated: now, ...extra,
    };
    return this.#insert(head, doc ? encodeDoc(doc) : null);
  }

  async readNote(id) {
    const blob = await this.#db.body(id);
    if (!blob) return null;
    const bytes = await C.openField(this.#keys.get(id), id, 'body', blob);
    return JSON.parse(fromUtf8(bytes)).doc;
  }

  /** Encrypt and store a note's title and document. */
  async saveNote(id, { title, doc }) {
    const item = this.items.get(id);
    if (!item) return;
    const text = docText(doc);
    Object.assign(item, {
      title, excerpt: excerptOf(text), words: wordCount(text), files: countFiles(doc), updated: Date.now(),
    });
    this.#text.set(id, text.toLowerCase());
    await this.#write(async () => {
      const key = this.#keys.get(id);
      if (!key) return;
      const [headCt, bodyCt] = await Promise.all([this.#encodeHead(item), C.sealField(key, id, 'body', encodeDoc(doc))]);
      await this.#db.update(id, headCt, bodyCt);
    });
    this.onChange();
  }

  trashNote(id) { return this.patch(id, { trashed: Date.now(), pinned: false }); }
  restoreNote(id) { return this.patch(id, { trashed: null }); }

  async deleteNotes(ids) {
    const doomed = new Set(ids);
    const attachments = this.files.filter((f) => doomed.has(f.note)).map((f) => f.id);
    await this.#remove([...doomed, ...attachments]);
    this.onChange();
  }

  emptyTrash() { return this.deleteNotes(this.notes.filter((n) => n.trashed).map((n) => n.id)); }

  // ── Attachments ────────────────────────────────────────────────────────────

  /** Encrypt a file and store it as its own item. Returns the attachment id. */
  async addAttachment(noteId, { name, mime, bytes }) {
    if (bytes.length > MAX_ATTACHMENT_BYTES) throw new Error(`"${name}" is larger than 25 MB.`);
    return this.#insert({ t: 'file', name, mime: mime || 'application/octet-stream', size: bytes.length, note: noteId, created: Date.now() }, bytes);
  }

  async attachmentBlob(id) {
    const item = this.items.get(id);
    const blob = item && (await this.#db.body(id));
    if (!blob) throw new Error('Attachment not found');
    const bytes = await C.openField(this.#keys.get(id), id, 'body', blob);
    return new Blob([bytes], { type: item.mime });
  }

  /** Object URL for a decrypted attachment. Lives only until the vault locks. */
  async attachmentUrl(id) {
    if (!this.#urls.has(id)) {
      const pending = this.attachmentBlob(id).then((b) => URL.createObjectURL(b));
      this.#urls.set(id, pending);
      pending.then((url) => this.#urls.has(id) && this.#urls.set(id, url), () => this.#urls.delete(id));
    }
    return this.#urls.get(id);
  }

  // ── Inspection, export, lock ───────────────────────────────────────────────

  /** A row exactly as it sits in the database. */
  rawRow(id) { return this.#db.row(id); }

  async stats() {
    return { ...(await this.#db.stats()), notes: this.liveNotes.length, files: this.files.length };
  }

  /** Save a copy of the encrypted vault file. Resolves false if the user cancels. */
  async exportTo(fileName) {
    await this.#queue;
    return this.#db.exportTo(fileName);
  }

  /** Resolves once every change so far is in storage; rejects if it could not be written. */
  flush() { return this.#queue.then(() => this.#db.flush()); }

  /**
   * Drop every key and every piece of plaintext held in memory. The keys go even
   * when the last write fails; the rejection then tells the caller about it.
   */
  async lock() {
    try {
      await this.#queue;
      await this.#db.flush();
    } finally {
      for (const url of this.#urls.values()) if (typeof url === 'string') URL.revokeObjectURL(url);
      this.#urls.clear();
      this.#keys.clear();
      this.#text.clear();
      this.items.clear();
      this.#vaultKey = null;
      this.onChange = () => {};
      this.onWriteError = () => {};
    }
  }
}

const byName = (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true });
const excerptOf = (text) => text.replace(/\s+/g, ' ').trim().slice(0, 220);
const encodeDoc = (doc) => utf8(JSON.stringify({ v: 1, doc }));

function countFiles(doc) {
  let n = 0;
  (function walk(node) {
    if (!node) return;
    if (node.type === 'secureImage' || node.type === 'fileAttachment') n++;
    node.content?.forEach(walk);
  })(doc);
  return n;
}
