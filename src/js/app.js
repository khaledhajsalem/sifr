// Application shell: sidebar, note list, editor pane, and the actions that tie them
// to the vault. No plaintext is kept anywhere but in memory while the vault is unlocked.

import { h, debounce, relTime, fullDate, wordCount } from './util.js';
import { icon, logo } from './icons.js';
import { Vault, NOTEBOOK_COLORS } from './vault.js';
import { createNoteEditor, htmlToDoc } from './editor.js';
import { openMenu, promptDialog, confirmDialog, pickDialog, toast, closePopover } from './ui.js';
import { showGate } from './gate.js';
import { seedVault } from './seed.js';
import { openInspector, openStoredNote } from './inspector.js';
import { openDisplaySettings } from './display.js';
import { toggleTheme, currentTheme, getPref, stepZoom, setZoom } from './theme.js';
import { storage, saveFile, syncWindowTheme, claimVault, guardWindowClose, isDesktop } from './platform.js';
import { exportNote as runExport, clearPrintRoot } from './export.js';
import { confirmWithPassword } from './account.js';

const root = document.getElementById('app');
const NOTE_DRAG = 'application/x-sifr-note';

let db = null;          // open vault file (ciphertext only), or null if there is none yet
let vault = null;       // unlocked vault, or null while locked
let gate = null;
let pane = null;        // controller of the note open in the editor
let openToken = 0;
const els = {};
const view = { scope: { type: 'all' }, noteId: null, query: '', collapsed: new Set(), focus: false };

// ── Boot, lock, unlock ───────────────────────────────────────────────────────

async function boot() {
  syncWindowTheme(currentTheme());
  if (!(await claimVault())) {
    root.replaceChildren(h('div', { class: 'gate' }, h('main', { class: 'gate-card' },
      h('div', { class: 'gate-mark', html: logo(46) }),
      h('h1', { class: 'gate-title' }, 'Sifr'),
      h('p', { class: 'gate-sub' }, 'Your vault is already open in another window. Close it there, then reload this one.'),
      h('button', { class: 'btn btn-primary btn-lg gate-submit', type: 'button', onclick: () => location.reload() }, 'Reload'))));
    return;
  }
  await showStoredVault();
}

/**
 * Show the unlock screen for the vault on this device, or the create screen if there
 * is none. A vault that exists but cannot be opened gets its own screen: offering to
 * create a new one there would invite the user to write over the old one.
 */
async function showStoredVault() {
  try {
    db = await storage.open();
  } catch (err) {
    console.error(err);
    db = null;
    const place = await storage.describe().catch(() => null);
    showLocked('problem', {
      text: err.message,
      detail: err.cause?.message && err.cause.message !== err.message ? err.cause.message : null,
      location: isDesktop ? place?.location : null,
    });
    return;
  }
  showLocked(db ? 'unlock' : 'create');
}

/** Erase a stored vault that cannot be opened. There is no password to ask for, so ask twice. */
async function startOver() {
  if (!(await confirmDialog({
    title: 'Erase the stored vault?',
    body: 'What is stored in this browser will be deleted for good, including any notes that might still be recoverable from it. Save a copy first if you have not.',
    confirm: 'Erase and start over', danger: true,
  }))) return;
  await storage.destroy(null);
  await showStoredVault();
}

function showLocked(mode, problem = null) {
  gate?.destroy();
  root.replaceChildren();
  gate = showGate(root, mode, {
    problem,
    onRetry: showStoredVault,
    onRescue: storage.rescue && (async () => {
      if (!(await storage.rescue())) throw new Error('There is nothing stored here to save.');
      toast('Saved a copy of the stored data', { kind: 'ok' });
    }),
    onStartOver: isDesktop ? null : startOver,
    async onCreate(password, withSamples, step) {
      db = await storage.create();
      const { vault: created, recoveryKey } = await Vault.create(db, password, step);
      if (withSamples) {
        await step('seed');
        await seedVault(created, htmlToDoc);
      }
      await created.flush();
      return { recoveryKey, enter: () => enter(created) };
    },
    async onUnlock(password) {
      enter(await Vault.unlock(db, password));
    },
    async onRecover(recoveryKey, newPassword) {
      enter(await Vault.recover(db, recoveryKey, newPassword));
      toast('Password reset. Your recovery key still works.', { kind: 'ok', duration: 6000 });
    },
    onOpenFile: chooseVault,
    onReset: destroyVault,
  });
}

function enter(unlocked) {
  vault = unlocked;
  vault.onWriteError = reportWriteFailure;
  gate?.destroy();
  gate = null;
  view.scope = { type: 'all' };
  view.noteId = null;
  view.query = '';
  buildShell();
  vault.onChange = scheduleRender;
  renderSidebar();
  renderList();
  openNote(listedNotes()[0]?.id ?? null);
  vault.buildSearchIndex();
  armAutoLock();
}

/** Write pending edits, then drop every key and all plaintext. */
async function closeVault() {
  if (!vault) return;
  clearTimeout(idleTimer);
  closePopover();
  clearPrintRoot();
  document.querySelectorAll('.scrim').forEach((n) => n.remove());
  try {
    await pane?.close();          // while the keys still exist
  } catch (err) {
    console.error(err);
  }
  pane = null;
  const closing = vault;
  vault = null;
  try {
    await closing.lock();
  } catch (err) {
    console.error(err);
    toast('The vault was locked, but your latest changes could not be saved to this device first.', { kind: 'error', duration: 0 });
  }
}

// ── Failed writes ────────────────────────────────────────────────────────────
// One notice, kept on screen until a write goes through again.

let writeNotice = null;
function reportWriteFailure(err) {
  console.error(err);
  writeNotice ??= toast('Your latest changes could not be saved to this device. Keep this window open.', {
    kind: 'error', duration: 0, action: { label: 'Try again', run: retryWrites },
  });
}
function writesRecovered() {
  writeNotice?.dismiss();
  writeNotice = null;
}
async function retryWrites() {
  writeNotice = null;
  if (!vault) return;
  try {
    await pane?.flush();
    await vault.flush();
    writesRecovered();
    toast('Changes saved', { kind: 'ok' });
  } catch { /* reported again through onWriteError */ }
}

let locking = false;
async function lock() {
  if (!vault || locking) return;
  locking = true;
  try {
    await closeVault();
  } finally {
    locking = false;
    showLocked('unlock');
  }
}

/** Open a different vault file. In the browser this replaces the stored vault; on the desktop it switches files. */
async function chooseVault() {
  const candidate = await storage.pick();   // throws if the file is not a vault
  if (!candidate) return;
  if (candidate.replaces && !(await provePassword({
    title: 'Replace the vault on this device?',
    text: 'The vault currently stored here will be erased and replaced by the file you chose. Export it first if you want to keep it. Enter its master password to confirm.',
    confirm: 'Replace vault',
  }))) { await candidate.discard(); return; }
  await closeVault();
  await db?.close().catch((err) => console.error(err));
  db = await candidate.commit();
  showLocked('unlock');
}

/**
 * Erasing the stored vault takes its master password, not only a click, whether it is
 * locked or open. If there is no readable vault here there is nothing to protect.
 */
async function provePassword(options) {
  const target = db;
  if (!target) return confirmDialog({ title: options.title, body: options.text, confirm: options.confirm, danger: true });
  const proved = await confirmWithPassword({ ...options, verify: (password) => Vault.checkPassword(target, password) });
  return proved && db === target;   // the vault checked is still the one about to go
}

async function destroyVault() {
  if (!(await provePassword({
    title: 'Delete this vault?',
    text: 'Every note, notebook and attachment in it will be erased. This cannot be undone. Enter your master password to confirm.',
    confirm: 'Delete everything',
  }))) return;
  await closeVault();
  await storage.destroy(db);
  db = null;
  await showStoredVault();
}

// Auto-lock after inactivity.
let idleTimer = 0;
function armAutoLock() {
  clearTimeout(idleTimer);
  const minutes = Number(getPref('autolock', '10'));
  if (vault && minutes > 0) idleTimer = setTimeout(lock, minutes * 60000);
}
for (const type of ['pointerdown', 'keydown', 'wheel']) window.addEventListener(type, () => vault && armAutoLock(), { passive: true, capture: true });

// ── Shell ────────────────────────────────────────────────────────────────────

function buildShell() {
  els.search = h('input', {
    class: 'search-input', type: 'search', placeholder: 'Search notes', spellcheck: false, 'aria-label': 'Search notes',
    oninput: () => {
      view.query = els.search.value;
      if (view.query.trim()) view.scope = { type: 'search', back: view.scope.type === 'search' ? view.scope.back : view.scope };
      else if (view.scope.type === 'search') view.scope = view.scope.back ?? { type: 'all' };
      renderSidebar(); renderList();
    },
    onkeydown: (e) => {
      if (e.key === 'Escape') { els.search.value = ''; els.search.dispatchEvent(new Event('input')); els.search.blur(); }
      if (e.key === 'Enter') { const first = listedNotes()[0]; if (first) openNote(first.id); }
    },
  });
  els.nav = h('nav', { class: 'nav', 'aria-label': 'Views' });
  els.tree = h('div', { class: 'tree' });
  els.themeBtn = h('button', {
    class: 'icon-btn', type: 'button', 'aria-label': 'Switch theme', 'data-tip': 'Switch theme', 'data-tip-pos': 'top',
    html: icon(currentTheme() === 'dark' ? 'sun' : 'moon'),
    onclick: () => { els.themeBtn.innerHTML = icon(toggleTheme() === 'dark' ? 'sun' : 'moon'); },
  });

  els.sidebar = h('aside', { class: 'sidebar' },
    h('div', { class: 'brand' },
      h('span', { class: 'brand-mark', html: logo(26) }),
      h('span', { class: 'brand-name' }, 'Sifr'),
    ),
    h('label', { class: 'search' }, h('span', { class: 'search-icon', html: icon('search', 15) }), els.search, h('kbd', null, 'Ctrl /')),
    els.nav,
    h('div', { class: 'side-head' },
      h('span', null, 'Library'),
      h('button', { class: 'icon-btn icon-btn-sm', type: 'button', 'aria-label': 'New folder', 'data-tip': 'New folder', html: icon('folder-plus', 15), onclick: () => newFolder(null) }),
      h('button', { class: 'icon-btn icon-btn-sm', type: 'button', 'aria-label': 'New notebook', 'data-tip': 'New notebook', 'data-tip-pos': 'left', html: icon('book-plus', 15), onclick: () => newNotebook(null) }),
    ),
    els.tree,
    h('div', { class: 'side-foot' },
      h('button', { class: 'vault-chip', type: 'button', onclick: showInspector },
        h('span', { class: 'vault-chip-icon', html: icon('shield', 17) }),
        h('span', { class: 'vault-chip-text' }, h('b', null, 'Vault security'), h('small', null, 'ML-KEM-1024 + AES')),
      ),
      els.themeBtn,
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Lock vault', 'data-tip': 'Lock  Ctrl+Shift+L', 'data-tip-pos': 'top-left', html: icon('lock'), onclick: lock }),
    ),
  );

  els.listTitle = h('h2', { class: 'list-title' });
  els.listCount = h('p', { class: 'list-count' });
  els.listAction = h('div', { class: 'list-action' });
  els.listBody = h('div', { class: 'list-body' });
  els.list = h('section', { class: 'listpane', 'aria-label': 'Notes' },
    h('header', { class: 'list-head' }, h('div', { class: 'list-heading' }, els.listTitle, els.listCount), els.listAction),
    els.listBody,
  );

  els.editor = h('main', { class: 'editorpane' });
  els.shell = h('div', { class: `shell${view.focus ? ' is-focus' : ''}` }, els.sidebar, els.list, els.editor);
  root.replaceChildren(els.shell);
}

let renderQueued = false;
function scheduleRender() {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => {
    renderQueued = false;
    if (!vault) return;
    renderSidebar();
    renderList();
    pane?.refresh();
  });
}
setInterval(() => vault && scheduleRender(), 60000);

// ── Sidebar ──────────────────────────────────────────────────────────────────

const sameScope = (a, b) => a.type === b.type && a.id === b.id;

function setScope(scope) {
  view.scope = scope;
  view.query = '';
  els.search.value = '';
  renderSidebar();
  renderList();
  const notes = listedNotes();
  if (!notes.some((n) => n.id === view.noteId)) openNote(notes[0]?.id ?? null);
}

function navItem(scope, ic, label, count) {
  return h('button', {
    class: `row${sameScope(view.scope, scope) ? ' is-active' : ''}`, type: 'button',
    onclick: () => setScope(scope),
  },
    h('span', { class: 'row-icon', html: icon(ic) }),
    h('span', { class: 'row-label' }, label),
    h('span', { class: 'row-count' }, count || ''),
  );
}

function renderSidebar() {
  const live = vault.liveNotes;
  els.nav.replaceChildren(
    navItem({ type: 'all' }, 'notes', 'All notes', live.length),
    navItem({ type: 'favorites' }, 'star', 'Favorites', live.filter((n) => n.fav).length),
    navItem({ type: 'trash' }, 'trash', 'Trash', vault.notes.length - live.length),
  );

  const folders = vault.folders, notebooks = vault.notebooks;
  const counts = new Map();
  for (const n of live) counts.set(n.notebook, (counts.get(n.notebook) ?? 0) + 1);

  const level = (parent, depth) => [
    ...folders.filter((f) => f.parent === parent).flatMap((f) => {
      const open = !view.collapsed.has(f.id);
      return [folderRow(f, depth, open), ...(open ? level(f.id, depth + 1) : [])];
    }),
    ...notebooks.filter((nb) => nb.folder === parent).map((nb) => notebookRow(nb, depth, counts.get(nb.id))),
  ];
  const rows = level(null, 0);
  els.tree.replaceChildren(...(rows.length ? rows : [h('p', { class: 'tree-empty' }, 'Create a notebook to start organising your notes.')]));
}

function rowKeys(e) {
  if (e.target !== e.currentTarget) return;
  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); }
}

function folderRow(folder, depth, open) {
  const toggle = () => { view.collapsed.has(folder.id) ? view.collapsed.delete(folder.id) : view.collapsed.add(folder.id); renderSidebar(); };
  const menu = (anchor) => openMenu(anchor, [
    { label: 'New notebook', icon: 'book-plus', onSelect: () => newNotebook(folder.id) },
    { label: 'New subfolder', icon: 'folder-plus', onSelect: () => newFolder(folder.id) },
    { sep: true },
    { label: 'Rename', icon: 'edit', onSelect: () => rename(folder) },
    { label: 'Move to…', icon: 'move', onSelect: () => moveFolder(folder) },
    { sep: true },
    { label: 'Delete folder', icon: 'trash', danger: true, onSelect: () => deleteFolder(folder) },
  ]);
  return h('div', {
    class: 'row row-folder', role: 'button', tabIndex: 0, style: { '--depth': depth }, 'aria-expanded': String(open),
    onclick: toggle, onkeydown: rowKeys,
    oncontextmenu: (e) => { e.preventDefault(); menu({ x: e.clientX, y: e.clientY }); },
  },
    h('span', { class: `row-caret${open ? ' is-open' : ''}`, html: icon('chevron', 13) }),
    h('span', { class: 'row-icon', html: icon('folder') }),
    h('span', { class: 'row-label' }, folder.name),
    h('span', { class: 'row-actions' },
      h('button', { class: 'icon-btn icon-btn-xs', type: 'button', 'aria-label': 'New notebook in folder', html: icon('plus', 14), onclick: (e) => { e.stopPropagation(); newNotebook(folder.id); } }),
      h('button', { class: 'icon-btn icon-btn-xs', type: 'button', 'aria-label': 'Folder actions', html: icon('more', 14), onclick: (e) => { e.stopPropagation(); menu(e.currentTarget); } }),
    ),
  );
}

function notebookRow(nb, depth, count) {
  const scope = { type: 'notebook', id: nb.id };
  const menu = (anchor) => openMenu(anchor, [
    { label: 'New note', icon: 'plus', onSelect: () => newNote(nb.id) },
    { sep: true },
    { label: 'Rename', icon: 'edit', onSelect: () => rename(nb) },
    { label: 'Move to…', icon: 'move', onSelect: () => moveNotebook(nb) },
    { custom: h('div', { class: 'menu-colors' }, NOTEBOOK_COLORS.map((c) => h('button', {
      class: `color-dot nb-${c}${nb.color === c ? ' is-current' : ''}`, type: 'button', 'aria-label': `Colour: ${c}`,
      onclick: () => { closePopover(); vault.patch(nb.id, { color: c }); },
    }))) },
    { sep: true },
    { label: 'Delete notebook', icon: 'trash', danger: true, onSelect: () => deleteNotebook(nb) },
  ]);
  const row = h('div', {
    class: `row row-notebook${sameScope(view.scope, scope) ? ' is-active' : ''}`, role: 'button', tabIndex: 0, style: { '--depth': depth },
    onclick: () => setScope(scope), onkeydown: rowKeys,
    oncontextmenu: (e) => { e.preventDefault(); menu({ x: e.clientX, y: e.clientY }); },
    ondragover: (e) => { if (e.dataTransfer.types.includes(NOTE_DRAG)) { e.preventDefault(); row.classList.add('is-drop'); } },
    ondragleave: () => row.classList.remove('is-drop'),
    ondrop: (e) => {
      e.preventDefault();
      row.classList.remove('is-drop');
      const id = e.dataTransfer.getData(NOTE_DRAG);
      if (id && vault.get(id)?.notebook !== nb.id) { vault.patch(id, { notebook: nb.id }); toast(`Moved to ${nb.name}`, { kind: 'ok' }); }
    },
  },
    h('span', { class: `row-icon nb-${nb.color}`, html: icon('book') }),
    h('span', { class: 'row-label' }, nb.name),
    h('span', { class: 'row-count' }, count || ''),
    h('span', { class: 'row-actions' },
      h('button', { class: 'icon-btn icon-btn-xs', type: 'button', 'aria-label': 'Notebook actions', html: icon('more', 14), onclick: (e) => { e.stopPropagation(); menu(e.currentTarget); } }),
    ),
  );
  return row;
}

// ── Library actions ──────────────────────────────────────────────────────────

async function newFolder(parent) {
  const name = await promptDialog({ title: parent ? 'New subfolder' : 'New folder', placeholder: 'Folder name', confirm: 'Create' });
  if (!name) return;
  if (parent) view.collapsed.delete(parent);
  await vault.createFolder(name, parent);
}

async function newNotebook(folder) {
  const name = await promptDialog({ title: 'New notebook', placeholder: 'Notebook name', confirm: 'Create' });
  if (!name) return;
  if (folder) view.collapsed.delete(folder);
  const id = await vault.createNotebook(name, folder);
  setScope({ type: 'notebook', id });
}

async function rename(item) {
  const name = await promptDialog({ title: `Rename ${item.t}`, value: item.name, confirm: 'Rename' });
  if (name && name !== item.name) await vault.patch(item.id, { name });
}

async function deleteFolder(folder) {
  if (await confirmDialog({
    title: `Delete “${folder.name}”?`,
    body: 'Only the folder is removed. The notebooks and folders inside it move up one level.',
    confirm: 'Delete folder', danger: true,
  })) await vault.deleteFolder(folder.id);
}

async function deleteNotebook(nb) {
  const count = vault.liveNotes.filter((n) => n.notebook === nb.id).length;
  if (!(await confirmDialog({
    title: `Delete “${nb.name}”?`,
    body: count ? `Its ${count} ${count === 1 ? 'note' : 'notes'} will move to the trash, where you can still restore them.` : 'This notebook is empty.',
    confirm: 'Delete notebook', danger: true,
  }))) return;
  const wasHere = sameScope(view.scope, { type: 'notebook', id: nb.id });
  await vault.deleteNotebook(nb.id);
  if (wasHere) setScope({ type: 'all' });
  else if (view.noteId && vault.get(view.noteId)?.trashed) openNote(listedNotes()[0]?.id ?? null);
}

/** Folder tree flattened for a picker. `skip` hides a folder and everything under it. */
function folderOptions(currentId, skip = null) {
  const folders = vault.folders;
  const walk = (parent, depth) => folders
    .filter((f) => f.parent === parent && f.id !== skip)
    .flatMap((f) => [{ value: f.id, label: f.name, icon: 'folder', depth, current: f.id === currentId }, ...walk(f.id, depth + 1)]);
  return [{ value: null, label: 'Top level', icon: 'notes', current: currentId == null }, ...walk(null, 0)];
}

async function moveFolder(folder) {
  const target = await pickDialog({ title: `Move “${folder.name}” to`, options: folderOptions(folder.parent, folder.id) });
  if (target !== undefined && target !== folder.parent) await vault.patch(folder.id, { parent: target });
}

async function moveNotebook(nb) {
  const target = await pickDialog({ title: `Move “${nb.name}” to`, options: folderOptions(nb.folder) });
  if (target !== undefined && target !== nb.folder) await vault.patch(nb.id, { folder: target });
}

async function moveNote(note) {
  const folders = vault.folders, notebooks = vault.notebooks;
  const option = (nb, depth) => ({ value: nb.id, label: nb.name, icon: 'book', iconClass: `nb-${nb.color}`, depth, current: nb.id === note.notebook });
  const walk = (parent, depth) => [
    ...folders.filter((f) => f.parent === parent).flatMap((f) => [{ value: `folder:${f.id}`, label: f.name, icon: 'folder', depth, disabled: true }, ...walk(f.id, depth + 1)]),
    ...notebooks.filter((nb) => nb.folder === parent).map((nb) => option(nb, depth)),
  ];
  const target = await pickDialog({
    title: 'Move note to',
    options: [...walk(null, 0), { value: null, label: 'No notebook', icon: 'notes', current: note.notebook == null }],
  });
  if (target !== undefined && target !== note.notebook) await vault.patch(note.id, { notebook: target });
}

// ── Note list ────────────────────────────────────────────────────────────────

function listedNotes() {
  const { scope } = view;
  let notes;
  if (scope.type === 'trash') notes = vault.notes.filter((n) => n.trashed);
  else if (scope.type === 'search') notes = vault.search(view.query);
  else if (scope.type === 'favorites') notes = vault.liveNotes.filter((n) => n.fav);
  else if (scope.type === 'notebook') notes = vault.liveNotes.filter((n) => n.notebook === scope.id);
  else notes = vault.liveNotes;
  return notes.sort((a, b) => (Number(b.pinned) - Number(a.pinned)) || (b.updated - a.updated));
}

function scopeTitle() {
  const { scope } = view;
  if (scope.type === 'trash') return 'Trash';
  if (scope.type === 'favorites') return 'Favorites';
  if (scope.type === 'search') return 'Search';
  if (scope.type === 'notebook') return vault.get(scope.id)?.name ?? 'Notebook';
  return 'All notes';
}

function renderList() {
  const notes = listedNotes();
  const { scope } = view;
  els.listTitle.textContent = scopeTitle();
  els.listCount.textContent = scope.type === 'search'
    ? `${notes.length} ${notes.length === 1 ? 'result' : 'results'} for “${view.query.trim()}”`
    : `${notes.length} ${notes.length === 1 ? 'note' : 'notes'}`;

  els.listAction.replaceChildren(scope.type === 'trash'
    ? (notes.length ? h('button', { class: 'btn btn-sm btn-danger-quiet', type: 'button', onclick: emptyTrash }, 'Empty trash') : '')
    : h('button', { class: 'btn btn-primary btn-sm btn-new', type: 'button', 'data-tip': 'New note  Alt+N', 'data-tip-pos': 'left', html: icon('plus', 15), onclick: () => newNote() }, h('span', null, 'New note')));

  if (!notes.length) {
    const [title, text] = scope.type === 'trash' ? ['Trash is empty', 'Deleted notes wait here until you remove them for good.']
      : scope.type === 'search' ? ['No matches', 'Search covers the title and full text of every note.']
      : scope.type === 'favorites' ? ['No favorites yet', 'Star a note to keep it within reach.']
      : ['No notes here yet', 'Create one and it is encrypted the moment you type.'];
    els.listBody.replaceChildren(h('div', { class: 'empty' },
      h('span', { class: 'empty-icon', html: icon(scope.type === 'trash' ? 'trash' : scope.type === 'search' ? 'search' : 'note', 22) }),
      h('b', null, title), h('p', null, text)));
    return;
  }
  els.listBody.replaceChildren(...notes.map(noteCard));
}

function noteMenu(note, anchor) {
  if (note.trashed) {
    return openMenu(anchor, [
      { label: 'Restore', icon: 'restore', onSelect: () => restoreNote(note) },
      { sep: true },
      { label: 'Delete forever', icon: 'trash', danger: true, onSelect: () => deleteForever(note) },
    ]);
  }
  return openMenu(anchor, [
    { label: note.pinned ? 'Unpin' : 'Pin to top', icon: 'pin', onSelect: () => vault.patch(note.id, { pinned: !note.pinned }) },
    { label: note.fav ? 'Remove from favorites' : 'Add to favorites', icon: 'star', onSelect: () => vault.patch(note.id, { fav: !note.fav }) },
    { label: 'Move to…', icon: 'move', onSelect: () => moveNote(note) },
    { label: 'Export…', icon: 'download', onSelect: () => exportNote(note) },
    { sep: true },
    { label: 'View encrypted data', icon: 'lock', onSelect: () => showStoredNote(note) },
    { sep: true },
    { label: 'Move to trash', icon: 'trash', danger: true, onSelect: () => trashNote(note) },
  ], { placement: 'bottom-end' });
}

function noteCard(note) {
  const nb = vault.get(note.notebook);
  return h('div', {
    class: `note-card${note.id === view.noteId ? ' is-active' : ''}`, role: 'button', tabIndex: 0, draggable: !note.trashed,
    onclick: () => openNote(note.id), onkeydown: rowKeys,
    oncontextmenu: (e) => { e.preventDefault(); noteMenu(note, { x: e.clientX, y: e.clientY }); },
    ondragstart: (e) => { e.dataTransfer.setData(NOTE_DRAG, note.id); e.dataTransfer.effectAllowed = 'move'; },
  },
    h('div', { class: 'note-card-top' },
      h('span', { class: `note-card-title${note.title ? '' : ' is-untitled'}`, dir: 'auto' }, note.title || 'Untitled'),
      note.pinned && h('span', { class: 'note-flag is-pin', html: icon('pin', 13) }),
      note.fav && h('span', { class: 'note-flag is-fav', html: icon('star', 13) }),
    ),
    h('p', { class: 'note-card-excerpt', dir: 'auto' }, note.excerpt || 'No additional text'),
    h('div', { class: 'note-card-meta' },
      h('span', null, relTime(note.trashed ?? note.updated)),
      nb && h('span', { class: 'note-card-nb' }, h('i', { class: `nb-dot nb-${nb.color}` }), nb.name),
      note.files > 0 && h('span', { class: 'note-card-files', html: icon('clip', 12) }, String(note.files)),
    ),
  );
}

// ── Note actions ─────────────────────────────────────────────────────────────

async function newNote(notebookId) {
  const notebook = notebookId ?? (view.scope.type === 'notebook' ? view.scope.id : null);
  const target = notebook ? { type: 'notebook', id: notebook } : { type: 'all' };
  if (view.scope.type !== 'all' && !sameScope(view.scope, target)) {
    view.scope = target; view.query = ''; els.search.value = '';
  }
  const id = await vault.createNote(notebook);
  await openNote(id);
  pane?.focusTitle();
}

async function exportNote(note) {
  try {
    if (view.noteId === note.id) await pane?.flush();
    const message = await runExport(vault, note.id);
    if (message) toast(message, { kind: 'ok' });
  } catch (err) {
    console.error(err);
    toast('This note could not be exported.', { kind: 'error' });
  }
}

async function trashNote(note) {
  const wasOpen = view.noteId === note.id;
  if (wasOpen) await pane?.flush();
  await vault.trashNote(note.id);
  if (wasOpen) openNote(listedNotes()[0]?.id ?? null);
  toast('Moved to trash', { action: { label: 'Undo', run: () => vault.restoreNote(note.id) } });
}

async function restoreNote(note) {
  await vault.restoreNote(note.id);
  toast('Note restored', { kind: 'ok' });
  if (view.noteId === note.id) openNote(listedNotes()[0]?.id ?? null);
}

async function deleteForever(note) {
  if (!(await confirmDialog({
    title: 'Delete this note forever?',
    body: `“${note.title || 'Untitled'}” and its attachments will be erased. This cannot be undone.`,
    confirm: 'Delete forever', danger: true,
  }))) return;
  if (view.noteId === note.id) { pane?.destroy(); pane = null; view.noteId = null; }
  await vault.deleteNotes([note.id]);
  if (!view.noteId) openNote(listedNotes()[0]?.id ?? null);
}

async function emptyTrash() {
  const count = vault.notes.filter((n) => n.trashed).length;
  if (!(await confirmDialog({
    title: 'Empty the trash?',
    body: `${count} ${count === 1 ? 'note' : 'notes'} and their attachments will be erased. This cannot be undone.`,
    confirm: 'Empty trash', danger: true,
  }))) return;
  if (vault.get(view.noteId)?.trashed) { pane?.destroy(); pane = null; view.noteId = null; }
  await vault.emptyTrash();
  if (!view.noteId) openNote(listedNotes()[0]?.id ?? null);
}

// ── Editor pane ──────────────────────────────────────────────────────────────

async function openNote(id) {
  if (id && pane?.id === id) return;
  const token = ++openToken;
  const previous = pane;
  pane = null;
  view.noteId = id;
  renderList();
  try {
    await previous?.close();
  } catch {
    // Its last edits are not on disk (already reported). Stay on it rather than drop them.
    if (token === openToken && vault) { pane = previous; view.noteId = previous.id; renderList(); }
    return;
  }
  if (token !== openToken || !vault) return;

  const note = id && vault.get(id);
  if (!note) { view.noteId = null; showEmptyPane(); return; }
  let doc;
  try {
    doc = await vault.readNote(id);
  } catch (err) {
    console.error(err);
    // No editor: an empty one would look like the note and overwrite it on the first keystroke.
    if (token === openToken && vault) showUnreadablePane(note, err);
    return;
  }
  if (token !== openToken || !vault) return;
  pane = buildPane(note, doc);
}

function showUnreadablePane(note, err) {
  const tampered = err?.name === 'OperationError';
  els.editor.replaceChildren(
    h('header', { class: 'pane-head' },
      focusToggle(), h('div', { class: 'crumbs' }, breadcrumb(note)),
      h('div', { class: 'pane-head-end' },
        h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Note actions', 'data-tip': 'More', 'data-tip-pos': 'left', html: icon('more'), onclick: (e) => noteMenu(vault.get(note.id), e.currentTarget) }))),
    h('div', { class: 'pane-empty pane-problem' },
      h('span', { class: 'pane-empty-mark', html: icon('warn', 40) }),
      h('h2', null, 'This note could not be opened'),
      h('p', null, tampered
        ? 'Its stored data did not pass the integrity check, so it may be damaged. It has been left exactly as it is.'
        : 'Its stored data could not be read just now. It has been left exactly as it is.'),
      !tampered && err?.message && h('p', { class: 'pane-problem-detail' }, err.message),
      h('button', { class: 'btn btn-primary', type: 'button', html: icon('restore', 15), onclick: () => openNote(note.id) }, h('span', null, 'Try again')),
    ),
  );
}

function focusToggle() {
  return h('button', {
    class: 'icon-btn', type: 'button', 'aria-label': 'Toggle focus mode', 'data-tip': 'Focus mode  Ctrl+\\', 'data-tip-pos': 'right', html: icon('panel'),
    onclick: toggleFocus,
  });
}

function toggleFocus() {
  view.focus = !view.focus;
  els.shell?.classList.toggle('is-focus', view.focus);
}

function showEmptyPane() {
  els.editor.replaceChildren(
    h('header', { class: 'pane-head' }, focusToggle()),
    h('div', { class: 'pane-empty' },
      h('span', { class: 'pane-empty-mark', html: logo(56) }),
      h('h2', null, 'Nothing open'),
      h('p', null, 'Select a note, or start a new one. Whatever you write is encrypted before it is saved.'),
      view.scope.type !== 'trash' && h('button', { class: 'btn btn-primary', type: 'button', html: icon('plus', 15), onclick: () => newNote() }, h('span', null, 'New note')),
    ),
  );
}

function breadcrumb(note) {
  const parts = [];
  const nb = vault.get(note.notebook);
  for (let f = vault.get(nb?.folder); f; f = vault.get(f.parent)) parts.unshift(f.name);
  const trail = parts.flatMap((p) => [h('span', { class: 'crumb' }, p), h('span', { class: 'crumb-sep', html: icon('chevron', 12) })]);
  return [
    ...trail,
    h('button', { class: 'crumb crumb-btn', type: 'button', disabled: Boolean(note.trashed), 'data-tip': note.trashed ? null : 'Move to another notebook', onclick: () => moveNote(note) },
      nb ? [h('i', { class: `nb-dot nb-${nb.color}` }), nb.name] : note.trashed ? 'Trash' : 'No notebook'),
  ];
}

function buildPane(note, doc) {
  const id = note.id;
  const readOnly = Boolean(note.trashed);
  let alive = true;
  let state = 'saved';     // 'dirty' → 'saving' → 'saved', or 'failed'
  let saveError = null;

  const SAVE_TEXT = { saved: 'Encrypted & saved', saving: 'Saving…', dirty: 'Editing…', failed: 'Not saved' };
  const status = h('span', { class: 'save-state', 'data-state': 'saved', role: 'status' }, h('span', { class: 'save-icon', html: icon('lock', 13) }), h('span', { class: 'save-text' }, 'Encrypted'));
  const setState = (next) => {
    state = next;
    status.dataset.state = next;
    status.querySelector('.save-icon').innerHTML = icon(next === 'failed' ? 'warn' : 'lock', 13);
    status.querySelector('.save-text').textContent = SAVE_TEXT[next];
  };

  const title = h('textarea', {
    class: 'doc-title', rows: 1, placeholder: 'Untitled', value: note.title, readOnly, spellcheck: true, dir: 'auto', 'aria-label': 'Title', maxLength: 300,
    oninput: () => { fitTitle(); dirty(); },
    onkeydown: (e) => { if (e.key === 'Enter' || e.key === 'ArrowDown') { e.preventDefault(); ed.focus('start'); } },
  });
  const fitTitle = () => { title.style.height = 'auto'; title.style.height = `${title.scrollHeight}px`; };

  const mount = h('div', { class: 'doc-body' });
  const ed = createNoteEditor({
    mount, doc, editable: !readOnly, onUpdate: () => { dirty(); countSoon(); },
    ctx: {
      addAttachment: (file) => vault.addAttachment(id, file),
      attachmentUrl: (fileId) => vault.attachmentUrl(fileId),
      async downloadAttachment(fileId) {
        try { await saveFile(await vault.attachmentBlob(fileId), vault.get(fileId).name); }
        catch { toast('This attachment could not be decrypted.', { kind: 'error' }); }
      },
      notify: (message) => toast(message, { kind: 'error' }),
    },
  });

  // "Saved" is shown only once the encrypted note is in durable storage, not merely
  // encrypted. A failure leaves the pane marked and is retried by the next edit or flush.
  const save = debounce(async () => {
    if (!alive || !vault?.get(id)) return;
    setState('saving');
    try {
      await vault.saveNote(id, { title: title.value.replace(/\s+/g, ' ').trim(), doc: ed.getDoc() });
      await vault.flush();
      saveError = null;
      writesRecovered();
      if (alive && !save.pending()) setState('saved');
    } catch (err) {
      saveError = err;              // already reported through vault.onWriteError
      if (alive && !save.pending()) setState('failed');
    }
  }, 600);
  const dirty = () => { if (readOnly) return; setState('dirty'); save(); };
  /** Write pending edits now. Rejects if they are still not in storage afterwards. */
  const flush = async () => {
    if (saveError && !save.pending()) save();   // try again what failed
    await save.flush();
    if (saveError) throw saveError;
  };

  const counts = h('span', { class: 'foot-counts' });
  const count = () => {
    const text = ed.editor.getText();
    const words = wordCount(text);
    counts.textContent = `${words.toLocaleString()} ${words === 1 ? 'word' : 'words'} · ${text.length.toLocaleString()} characters`;
  };
  const countSoon = debounce(count, 250);

  const meta = h('p', { class: 'doc-meta' });
  const crumbs = h('div', { class: 'crumbs' });
  const favBtn = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Favorite', onclick: () => vault.patch(id, { fav: !vault.get(id).fav }) });
  const pinBtn = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Pin', onclick: () => vault.patch(id, { pinned: !vault.get(id).pinned }) });
  const refresh = () => {
    const n = vault?.get(id);
    if (!n) return;
    crumbs.replaceChildren(...breadcrumb(n));
    meta.textContent = n.trashed ? `Deleted ${relTime(n.trashed)}` : `Edited ${relTime(n.updated).replace(/^Just now$/, 'just now')} · Created ${fullDate(n.created)}`;
    favBtn.innerHTML = icon('star'); favBtn.classList.toggle('is-on', n.fav); favBtn.dataset.tip = n.fav ? 'Remove from favorites' : 'Add to favorites';
    pinBtn.innerHTML = icon('pin'); pinBtn.classList.toggle('is-on', n.pinned); pinBtn.dataset.tip = n.pinned ? 'Unpin' : 'Pin to top';
  };

  els.editor.replaceChildren(
    h('header', { class: 'pane-head' },
      focusToggle(), crumbs,
      h('div', { class: 'pane-head-end' },
        status,
        h('button', { class: 'icon-btn icon-btn-text', type: 'button', 'aria-label': 'Display settings', 'data-tip': 'Text size and typeface', onclick: (e) => openDisplaySettings(e.currentTarget) }, 'Aa'),
        !readOnly && favBtn, !readOnly && pinBtn,
        h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Note actions', 'data-tip': 'More', 'data-tip-pos': 'left', html: icon('more'), onclick: (e) => noteMenu(vault.get(id), e.currentTarget) }),
      ),
    ),
    readOnly
      ? h('div', { class: 'trash-banner' },
        h('span', { html: icon('trash', 15) }), h('span', null, 'This note is in the trash and cannot be edited.'),
        h('button', { class: 'btn btn-sm', type: 'button', onclick: () => restoreNote(vault.get(id)) }, 'Restore'),
        h('button', { class: 'btn btn-sm btn-danger-quiet', type: 'button', onclick: () => deleteForever(vault.get(id)) }, 'Delete forever'))
      : h('div', { class: 'pane-tools' }, ed.toolbar, ed.tableBar),
    h('div', { class: 'pane-scroll', onclick: (e) => { if (e.target.classList.contains('pane-scroll') || e.target.classList.contains('doc')) ed.focus('end'); } },
      h('article', { class: 'doc' }, title, meta, mount)),
    h('footer', { class: 'pane-foot' }, counts,
      h('span', { class: 'foot-crypto' }, h('span', { html: icon('shield', 13) }), 'AES-256-GCM · key sealed with ML-KEM-1024 + X25519')),
  );
  fitTitle();
  refresh();
  count();
  requestAnimationFrame(fitTitle);
  window.addEventListener('displaychange', fitTitle);   // the title grows and shrinks with the text size

  const destroy = () => { alive = false; save.cancel(); countSoon.cancel(); window.removeEventListener('displaychange', fitTitle); ed.destroy(); };
  return {
    id,
    refresh,
    destroy,
    focusTitle: () => title.focus(),
    flush,
    /** True while this note has edits that are not in storage yet. */
    unsaved: () => state !== 'saved',
    /**
     * Save pending edits, discard a note that was never written in, tear down.
     * Rejects, leaving the pane as it is, if the edits could not be saved.
     */
    async close() {
      const untouched = !readOnly && !title.value.trim() && ed.editor.isEmpty && !vault?.get(id)?.files;
      if (untouched) save.cancel(); else await flush();
      destroy();
      if (untouched && vault?.get(id)) await vault.deleteNotes([id]).catch(() => {});   // reported by the vault
    },
  };
}

// ── Vault panel ──────────────────────────────────────────────────────────────

async function showStoredNote(note) {
  try {
    if (view.noteId === note.id) await pane?.flush();
    await openStoredNote({ vault, noteId: note.id });
  } catch (err) {
    console.error(err);
    toast(err.message, { kind: 'error' });
  }
}

function showInspector(noteId) {
  const target = typeof noteId === 'string' ? noteId : view.noteId;
  const failed = (err) => { console.error(err); toast(err.message, { kind: 'error' }); };
  Promise.resolve(pane?.flush()).then(() => openInspector({
    vault,
    noteId: target,
    handlers: {
      async onExport() {
        try {
          if (await vault.exportTo(`sifr-vault-${new Date().toISOString().slice(0, 10)}.sifr`)) toast('Encrypted vault file exported', { kind: 'ok' });
        } catch (err) { failed(err); }
      },
      onOpenFile: () => chooseVault().catch(failed),
      onDestroy: () => destroyVault().catch(failed),
      onAutoLockChange: armAutoLock,
    },
  })).catch(failed);
}

// ── Keyboard ─────────────────────────────────────────────────────────────────

let sizeNotice = null;
window.addEventListener('keydown', (e) => {
  if (!vault) return;
  const ctrl = e.ctrlKey || e.metaKey;
  const key = e.key.toLowerCase();
  if (ctrl && (key === '/' || (e.shiftKey && key === 'f'))) { e.preventDefault(); if (view.focus) toggleFocus(); els.search.focus(); els.search.select(); }
  else if (e.altKey && !ctrl && key === 'n') { e.preventDefault(); newNote(); }
  else if (ctrl && e.shiftKey && key === 'l') { e.preventDefault(); lock(); }
  else if (ctrl && key === '\\') { e.preventDefault(); toggleFocus(); }
  else if (ctrl && key === 's') { e.preventDefault(); flushAll().catch(() => {}); }
  // The desktop window has no browser zoom, so these size the note text instead.
  else if (isDesktop && ctrl && !e.altKey && ['=', '+', '-', '0'].includes(key)) {
    e.preventDefault();
    const zoom = key === '0' ? setZoom(100) : stepZoom(key === '-' ? -1 : 1);
    sizeNotice?.dismiss();
    sizeNotice = toast(`Text size ${zoom}%`, { duration: 1100 });
  }
});

// ── Leaving ──────────────────────────────────────────────────────────────────
// Never leave edits unwritten when the window goes away.

const hasUnsavedWork = () => Boolean(vault && (pane?.unsaved() || vault.unsaved));
async function flushAll() {
  await pane?.flush();
  await vault?.flush();
}

window.addEventListener('pagehide', () => { flushAll().catch(() => {}); });
document.addEventListener('visibilitychange', () => { if (document.hidden && vault) flushAll().catch(() => {}); });

// A browser tab cannot wait for a write to finish, so while one is outstanding
// it asks before leaving. Staying lets the write complete.
if (!isDesktop) {
  window.addEventListener('beforeunload', (e) => {
    if (!hasUnsavedWork()) return;
    flushAll().catch(() => {});
    e.preventDefault();
    e.returnValue = '';
  });
}

// The desktop window can wait, and does.
guardWindowClose(async () => {
  if (!vault) return true;
  try {
    await flushAll();
    return true;
  } catch {
    return confirmDialog({
      title: 'Close without saving?',
      body: 'Your latest changes could not be saved to this device. If you close Sifr now they will be lost.',
      confirm: 'Close anyway', danger: true,
    });
  }
});

boot();
