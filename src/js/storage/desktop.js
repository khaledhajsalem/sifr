// Desktop storage: native SQLite in the Tauri process, writing straight to one vault
// file on disk. Only ciphertext crosses this boundary, as raw bytes. Frames are a
// little-endian u32 length followed by that many bytes (see src-tauri/src/commands.rs).

import { concat } from '../util.js';

// Commands fail with a plain string; the rest of the app expects an Error.
const invoke = (...args) => globalThis.__TAURI__.core.invoke(...args)
  .catch((err) => { throw err instanceof Error ? err : new Error(String(err)); });

const u32 = (n) => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, n, true); return b; };
const frame = (bytes) => concat(u32(bytes.length), bytes);
const withBody = (body) => (body == null ? [Uint8Array.of(0)] : [Uint8Array.of(1), body]);
const ascii = new TextDecoder();

/** Sequential reader over a framed buffer. */
function reader(buffer) {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 0;
  return {
    get done() { return at >= bytes.length; },
    byte() { return bytes[at++]; },
    frame() { const len = view.getUint32(at, true); at += 4; const out = bytes.subarray(at, at + len); at += len; return out; },
    u64() { const n = Number(view.getBigUint64(at, true)); at += 8; return n; },
    rest() { const out = bytes.subarray(at); at = bytes.length; return out; },
  };
}

class DesktopVaultDB {
  async getHeader() {
    const text = await invoke('vault_header');
    return text ? JSON.parse(text) : null;
  }

  setHeader(header) { return invoke('vault_set_header', { header: JSON.stringify(header) }); }

  async heads() {
    const r = reader(await invoke('items_heads'));
    const rows = [];
    while (!r.done) rows.push({ id: ascii.decode(r.frame()), wk: r.frame(), head: r.frame() });
    return rows;
  }

  async body(id) {
    const r = reader(await invoke('item_body', { id }));
    return r.byte() ? r.rest() : null;
  }

  async row(id) {
    const r = reader(await invoke('item_row', { id }));
    if (!r.byte()) return null;
    return { wk: r.frame(), head: r.frame(), body: r.frame(), bodyLength: r.u64() };
  }

  insert(id, wk, head, body) {
    return invoke('item_insert', concat(frame(wk), frame(head), ...withBody(body)), { headers: { 'x-item-id': id } });
  }

  update(id, head, body) {
    return invoke('item_update', concat(frame(head), ...withBody(body)), { headers: { 'x-item-id': id } });
  }

  async remove(ids) { if (ids.length) await invoke('items_remove', { ids }); }

  stats() { return invoke('vault_stats'); }

  /** Save a copy through a native dialog. Resolves false if the user cancels. */
  exportTo(fileName) { return invoke('vault_export', { suggestedName: fileName }); }

  async flush() { /* every statement is already durable on disk */ }

  close() { return invoke('vault_close'); }
}

export const desktopStorage = {
  kind: 'desktop',

  async open() { return (await invoke('vault_open')) ? new DesktopVaultDB() : null; },

  async create() { await invoke('vault_create'); return new DesktopVaultDB(); },

  async destroy() { await invoke('vault_delete'); },

  /** Choose another vault file with a native dialog. Committing switches to it; nothing is copied or replaced. */
  async pick() {
    if (!(await invoke('vault_pick'))) return null;
    return {
      replaces: false,
      async commit() { await invoke('vault_switch'); return new DesktopVaultDB(); },
      async discard() {},
    };
  },

  async describe() {
    const { path, portable } = await invoke('vault_info');
    return { portable, location: path };
  },
};
