// Vault security panel: the key chain, what is actually on disk, password and
// recovery, and the vault file itself.

import { h, toHex, formatBytes, fullDate } from './util.js';
import { icon } from './icons.js';
import { fingerprint } from './crypto.js';
import { modal } from './ui.js';
import { getPref, setPref } from './theme.js';
import { changePasswordDialog, newRecoveryKeyDialog } from './account.js';
import { storage, isDesktop } from './platform.js';

const CHAIN = [
  ['key', 'Master password', 'Known only to you. Never stored, never sent anywhere.'],
  ['shield', 'Argon2id', '64 MiB of memory and 3 passes turn it into a 256-bit key.'],
  ['lock', 'ML-KEM-1024 + X25519 identity', 'A hybrid post-quantum key pair, unsealed by that key.'],
  ['key', 'Vault key', 'Recovered by decapsulation. Needs both algorithms.'],
  ['notes', 'One key per item', 'Every note, notebook, folder and file has its own random key.'],
  ['check', 'AES-256-GCM', 'Encrypts and authenticates titles, content and attachments.'],
];

function hexPreview(bytes, total = bytes.length) {
  const groups = toHex(bytes).match(/.{1,8}/g) ?? [];
  const more = total - bytes.length;
  return groups.join(' ') + (more > 0 ? `  … ${formatBytes(more)} more` : '');
}

function rowView(note, row) {
  if (!note || !row) return h('p', { class: 'sheet-text' }, 'Open a note to see how it is stored.');
  const field = (name, what, bytes, total) => h('div', { class: 'raw-field' },
    h('div', { class: 'raw-name' }, h('code', null, name), h('span', null, what)),
    h('pre', { class: 'raw-hex' }, bytes?.length ? hexPreview(bytes, total) : 'empty'));
  return h('div', { class: 'raw' },
    h('p', { class: 'sheet-text' }, 'The complete database row for ', h('b', null, `“${note.title || 'Untitled'}”`),
      '. Its title, notebook, dates and content are all inside these bytes.'),
    h('div', { class: 'raw-field' }, h('div', { class: 'raw-name' }, h('code', null, 'id'), h('span', null, 'random identifier')), h('pre', { class: 'raw-hex' }, note.id)),
    field('wk', `wrapped item key · ${row.wk.length} bytes`, row.wk),
    field('head', `encrypted metadata · ${formatBytes(row.head.length)}`, row.head.subarray(0, 96), row.head.length),
    field('body', `encrypted content · ${formatBytes(row.bodyLength)}`, row.body?.subarray(0, 160), row.bodyLength),
  );
}

/**
 * One note exactly as it is stored. Its own dialog, with nothing about passwords in
 * it: opened from a note's menu, the vault panel made it look as if the note had a
 * password of its own.
 */
export async function openStoredNote({ vault, noteId }) {
  const note = vault.get(noteId);
  if (!note) return;
  const row = await vault.rawRow(noteId);
  return modal((close) => [
    h('header', { class: 'sheet-head' },
      h('span', { class: 'sheet-badge', html: icon('lock', 20) }),
      h('div', null, h('h2', { class: 'sheet-title' }, 'Encrypted data'), h('p', { class: 'sheet-sub' }, 'What is on disk for this note')),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Close', html: icon('x', 17), onclick: () => close() }),
    ),
    h('div', { class: 'sheet-body' },
      h('section', null,
        rowView(note, row),
        h('p', { class: 'sheet-text stored-note-about' },
          'It is sealed with the keys of your vault. Notes do not have passwords of their own: unlocking the vault is what makes this readable.'),
      ),
    ),
  ], { className: 'sheet' });
}

/** handlers: onExport(), onOpenFile(), onDestroy(), onAutoLockChange() */
export async function openInspector({ vault, noteId, handlers }) {
  const note = noteId ? vault.get(noteId) : null;
  const [stats, row, place] = await Promise.all([vault.stats(), note ? vault.rawRow(noteId) : null, storage.describe()]);
  const header = vault.header;

  const autolock = h('select', { class: 'input select', 'aria-label': 'Auto-lock', onchange: () => { setPref('autolock', autolock.value); handlers.onAutoLockChange(); } },
    [['5', 'After 5 minutes'], ['10', 'After 10 minutes'], ['30', 'After 30 minutes'], ['0', 'Never']].map(([v, label]) => h('option', { value: v }, label)));
  autolock.value = getPref('autolock', '10');

  return modal((close) => {
    const fact = (label, value, mono) => h('div', { class: 'fact' }, h('dt', null, label), h('dd', { class: mono ? 'mono' : '' }, value));
    const action = (ic, label, run, className = '') => h('button', { class: `btn ${className}`, type: 'button', html: icon(ic, 15), onclick: run }, h('span', null, label));
    return [
      h('header', { class: 'sheet-head' },
        h('span', { class: 'sheet-badge', html: icon('shield', 20) }),
        h('div', null, h('h2', { class: 'sheet-title' }, 'Vault security'), h('p', { class: 'sheet-sub' }, 'End-to-end encrypted · unlocked on this device only')),
        h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Close', html: icon('x', 17), onclick: () => close() }),
      ),
      h('div', { class: 'sheet-body' },
        h('section', null,
          h('h3', { class: 'sheet-h' }, 'Key chain'),
          h('ol', { class: 'chain' }, CHAIN.map(([ic, title, text]) => h('li', { class: 'chain-step' },
            h('span', { class: 'chain-dot', html: icon(ic, 14) }),
            h('div', null, h('b', null, title), h('p', null, text))))),
        ),
        h('section', null,
          h('h3', { class: 'sheet-h' }, 'Password and recovery'),
          h('p', { class: 'sheet-text' }, 'Your recovery key is a second way to open the vault if you forget your password. Both actions below ask for your current password.'),
          h('div', { class: 'sheet-actions' },
            action('key', 'Change password', () => changePasswordDialog(vault)),
            action('restore', 'New recovery key', () => newRecoveryKeyDialog(vault)),
          ),
        ),
        h('section', null,
          h('h3', { class: 'sheet-h' }, 'This vault'),
          h('dl', { class: 'facts' },
            fact('Public key fingerprint', fingerprint(header.publicKey), true),
            fact('Created', fullDate(header.created)),
            fact('Encrypted items', `${stats.items} · ${stats.notes} notes, ${stats.files} attachments`),
            fact('Database size', formatBytes(stats.bytes)),
            fact('Auto-lock', autolock),
          ),
        ),
        h('section', null,
          h('h3', { class: 'sheet-h' }, 'What is stored on disk'),
          rowView(note, row),
        ),
        h('section', null,
          h('h3', { class: 'sheet-h' }, 'Vault file'),
          h('p', { class: 'sheet-text' }, isDesktop
            ? 'Your whole vault is this one encrypted file. Copy it or move it anywhere: it is useless without your password or recovery key.'
            : 'Your whole vault is a single encrypted SQLite file, kept in this browser. Export it to back it up or to open it in the desktop app.'),
          h('div', { class: 'vault-path' },
            h('span', { html: icon(isDesktop ? 'file' : 'info', 14) }),
            h('code', null, place.location),
            place.portable && h('span', { class: 'tag' }, 'Portable')),
          h('div', { class: 'sheet-actions' },
            action('download', isDesktop ? 'Export a copy' : 'Export vault file', () => handlers.onExport()),
            action('upload', 'Open another vault', () => { close(); handlers.onOpenFile(); }),
            action('trash', 'Delete vault', () => { close(); handlers.onDestroy(); }, 'btn-danger-quiet'),
          ),
        ),
      ),
    ];
  }, { className: 'sheet' });
}
