// Export one note as an ordinary file: PDF, a self-contained web page, or Markdown.
//
// Everything here handles decrypted content on purpose. The result leaves the vault
// and is no longer protected by it, which the dialog says before anything is written.

import { h, utf8, toB64, fullDate } from './util.js';
import { icon } from './icons.js';
import { modal, confirmDialog } from './ui.js';
import { docToHtml, docToMarkdown, markdownTitle, escapeHtml } from './convert.js';
import { zipParts } from './zip.js';
import { isDesktop, saveFile, printToPdf } from './platform.js';
import { currentArabicFont } from './theme.js';

// ── Appearance of an exported note ───────────────────────────────────────────
// Self-contained: no theme variables, no external files. Fonts fall back to what
// the reader's system has, because a single HTML file cannot carry ours.

const FONT_TEXT = '"Inter", "Noto Sans Arabic", "Segoe UI", system-ui, -apple-system, "Helvetica Neue", Arial, sans-serif';
const FONT_SERIF = '"Newsreader", "Noto Naskh Arabic", "Iowan Old Style", "Palatino Linotype", Georgia, "Times New Roman", serif';
const FONT_MONO = '"JetBrains Mono", ui-monospace, "Cascadia Code", Consolas, Menlo, monospace';

/** Put the reader's chosen Arabic typeface first in the font stacks of an export. */
const withChosenFonts = (css) => (currentArabicFont() === 'plex'
  ? css.replaceAll('"Noto Sans Arabic"', '"IBM Plex Sans Arabic", "Noto Sans Arabic"').replaceAll('"Noto Naskh Arabic"', '"IBM Plex Sans Arabic", "Noto Naskh Arabic"')
  : css);

const NOTE_CSS = `
.sifr-note { color-scheme: light; color: #23201a; font: 400 16px/1.7 ${FONT_TEXT}; overflow-wrap: break-word; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.sifr-note *, .sifr-note *::before, .sifr-note *::after { box-sizing: border-box; }
.sifr-note :is(h1, h2, h3, h4, p, ul, ol, blockquote, pre, figure, hr) { margin: 0; }
.sifr-note :is(.sifr-body, blockquote, li, td, th, .task > div) > * + * { margin-top: .75em; }
.sifr-note .sifr-title { font: 600 34px/1.18 ${FONT_SERIF}; letter-spacing: -.015em; }
.sifr-note .sifr-meta { margin-top: 10px; font-size: 12.5px; color: #8a8375; }
.sifr-note .sifr-head { padding-bottom: 22px; margin-bottom: 26px; border-bottom: 1px solid #e3ddd0; }
.sifr-note :is(h2, h3, h4) { font-family: ${FONT_SERIF}; font-weight: 600; line-height: 1.24; letter-spacing: -.01em; break-after: avoid; }
.sifr-note .sifr-body > :is(h2, h3, h4):not(:first-child) { margin-top: 1.5em; }
.sifr-note h2 { font-size: 27px; }
.sifr-note h3 { font-size: 22px; }
.sifr-note h4 { font-size: 18.5px; }
.sifr-note strong { font-weight: 660; }
.sifr-note a { color: #8a4f06; text-decoration: underline; text-decoration-color: rgba(154, 90, 10, .4); text-underline-offset: 3px; }
.sifr-note mark { background: rgba(245, 205, 60, .5); color: inherit; padding: .1em .22em; border-radius: 4px; -webkit-box-decoration-break: clone; box-decoration-break: clone; }
.sifr-note :is(sub, sup) { font-size: .72em; line-height: 0; }
.sifr-note code { font: 500 .86em/1.4 ${FONT_MONO}; padding: .14em .38em; border-radius: 5px; background: #f1ede3; border: 1px solid #e3ddd0; }
.sifr-note pre { padding: 14px 17px; border-radius: 11px; background: #f6f2e9; border: 1px solid #e3ddd0; white-space: pre-wrap; overflow-wrap: anywhere; }
.sifr-note pre code { display: block; padding: 0; border: 0; background: none; font-size: 13.5px; font-weight: 400; line-height: 1.65; }
.sifr-note blockquote { padding: 2px 0; padding-inline-start: 20px; border-inline-start: 2.5px solid #9a5a0a; font: italic 400 19px/1.55 ${FONT_SERIF}; color: #57503f; }
.sifr-note blockquote em { font-style: normal; }
.sifr-note hr { border: 0; height: 26px; text-align: center; line-height: 26px; color: #a39c8c; }
.sifr-note hr::before { content: "\\00b7\\2002\\00b7\\2002\\00b7"; font-size: 20px; }
.sifr-note :is(ul, ol) { padding-inline-start: 1.5em; }
.sifr-note li + li, .sifr-note li > :is(ul, ol) { margin-top: .28em; }
.sifr-note li > * + * { margin-top: .28em; }
.sifr-note li::marker { color: #8a8375; }
.sifr-note ul.tasks { list-style: none; padding-inline-start: 2px; }
.sifr-note .task { display: flex; align-items: flex-start; gap: 11px; }
.sifr-note ul.tasks > li.task > div { flex: 1; min-width: 0; margin-top: 0; }
.sifr-note .task > input { -webkit-appearance: none; appearance: none; flex: none; display: grid; place-items: center; width: 17px; height: 17px; margin: .36em 0 0; border: 1.5px solid #b9b2a2; border-radius: 5px; background: #fff; }
.sifr-note .task > input:checked { background: #9a5a0a; border-color: #9a5a0a; }
.sifr-note .task > input:checked::after { content: ""; width: 9px; height: 5px; border: solid #fff; border-width: 0 0 2px 2px; transform: translateY(-1px) rotate(-45deg); }
.sifr-note .task.is-done > div { color: #8a8375; text-decoration: line-through; text-decoration-color: #c9c2b2; }
.sifr-note .table { overflow-x: auto; }
.sifr-note table { width: 100%; border-collapse: collapse; font-size: 14.5px; line-height: 1.5; }
.sifr-note :is(th, td) { padding: 8px 12px; border: 1px solid #d9d3c5; vertical-align: top; text-align: start; }
.sifr-note th { background: #f1ede3; font-weight: 620; }
.sifr-note tr { break-inside: avoid; }
.sifr-note figure { text-align: center; break-inside: avoid; }
.sifr-note figure img { max-width: 100%; height: auto; border-radius: 11px; }
.sifr-note .missing { color: #8a8375; font-style: italic; }
.sifr-note .file { display: flex; align-items: center; gap: 12px; padding: 10px 12px; border: 1px solid #ddd6c8; border-radius: 12px; background: #f6f2e9; color: inherit; text-decoration: none; break-inside: avoid; }
.sifr-note .file-badge { display: grid; place-items: center; flex: none; width: 40px; height: 40px; border-radius: 9px; background: rgba(154, 90, 10, .12); color: #9a5a0a; font: 700 10.5px/1 ${FONT_MONO}; text-transform: uppercase; letter-spacing: .04em; }
.sifr-note .file-text { display: grid; min-width: 0; line-height: 1.4; }
.sifr-note .file-text b { font-size: 14px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sifr-note .file-text small { font-size: 12px; color: #857e70; }
`;

const PAGE_CSS = `
html { background: #f4f1ea; }
body { margin: 0; }
.sifr-note { max-width: 780px; margin: 0 auto; padding: 64px 40px 96px; background: #fffdf9; min-height: 100vh; }
@media (max-width: 640px) { .sifr-note { padding: 32px 20px 64px; } }
@media print {
  html { background: none; }
  .sifr-note { max-width: none; min-height: 0; padding: 0; background: none; }
  .sifr-note figure img { max-height: 230mm; }
}
@page { margin: 18mm 17mm 20mm; }
`;

const PRINT_CSS = `
@page { margin: 18mm 17mm 20mm; }
.sifr-note figure img { max-height: 230mm; }
`;

// ── Assembling ───────────────────────────────────────────────────────────────

/** A file name stem that every desktop file system accepts. */
export function fileStem(title) {
  const cleaned = (title || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^\.+|\.+$/g, '').slice(0, 80).trim();
  if (!cleaned) return 'Untitled';
  return /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(cleaned) ? `${cleaned} note` : cleaned;
}

function attachmentIds(doc) {
  const ids = new Set();
  (function walk(node) {
    if ((node.type === 'secureImage' || node.type === 'fileAttachment') && node.attrs?.attachment) ids.add(node.attrs.attachment);
    node.content?.forEach(walk);
  })(doc ?? {});
  return [...ids];
}

/** Decrypt every attachment the note refers to. Ones that are gone are simply left out. */
/** Decrypt a note's attachments. `missing` names the ones that could not be read. */
async function loadAttachments(vault, doc) {
  const attachments = new Map();
  const missing = [];
  for (const id of attachmentIds(doc)) {
    const item = vault.get(id);
    try {
      const blob = await vault.attachmentBlob(id);
      attachments.set(id, { name: item.name || 'attachment', mime: item.mime, bytes: new Uint8Array(await blob.arrayBuffer()) });
    } catch (err) {
      console.warn('Attachment could not be read for export', err);
      missing.push(item?.name || 'an attachment that is no longer in the vault');
    }
  }
  return { attachments, missing };
}

/** An export that would be incomplete is the user's call, not a silent default. */
function confirmIncomplete(missing) {
  const count = missing.length;
  const names = missing.slice(0, 3).map((name) => `“${name}”`).join(', ') + (count > 3 ? ` and ${count - 3} more` : '');
  return confirmDialog({
    title: count === 1 ? 'One attachment could not be read' : `${count} attachments could not be read`,
    body: `${names} could not be decrypted, so the exported file would not include ${count === 1 ? 'it' : 'them'}. The rest of the note is unaffected.`,
    confirm: count === 1 ? 'Export without it' : 'Export without them',
  });
}

const dataUrl = (mime, bytes) => `data:${mime};base64,${toB64(bytes)}`;

function articleHtml(note, doc, attachments, { links }) {
  const body = docToHtml(doc, {
    image: ({ attachment }) => {
      const file = attachments.get(attachment);
      return file && /^image\/[\w.+-]+$/.test(file.mime) ? dataUrl(file.mime, file.bytes) : null;
    },
    // Always offered as a plain download, whatever the file claims to be.
    file: ({ attachment }) => (links && attachments.has(attachment) ? dataUrl('application/octet-stream', attachments.get(attachment).bytes) : null),
  });
  return `<article class="sifr-note">
<header class="sifr-head">
<h1 class="sifr-title" dir="auto">${escapeHtml(note.title || 'Untitled')}</h1>
<p class="sifr-meta">${escapeHtml(fullDate(note.updated))}</p>
</header>
<div class="sifr-body">
${body}
</div>
</article>`;
}

function htmlPage(note, doc, attachments) {
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<meta name="generator" content="Sifr">
<title>${escapeHtml(note.title || 'Untitled')}</title>
<style>${withChosenFonts(NOTE_CSS + PAGE_CSS)}</style>
</head>
<body>
${articleHtml(note, doc, attachments, { links: true })}
</body>
</html>
`;
}

/** Give each attachment a distinct, portable file name inside the archive. */
function archiveNames(attachments) {
  const names = new Map();
  const taken = new Set();
  for (const [id, file] of attachments) {
    const clean = file.name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/^\.+/, '').trim() || 'attachment';
    const dot = clean.lastIndexOf('.');
    const [stem, ext] = dot > 0 ? [clean.slice(0, dot), clean.slice(dot)] : [clean, ''];
    let name = clean;
    for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${stem}-${n}${ext}`;
    taken.add(name.toLowerCase());
    names.set(id, `attachments/${name}`);
  }
  return names;
}

function markdownFile(note, doc, attachments) {
  const paths = archiveNames(attachments);
  const link = ({ attachment }) => paths.get(attachment) ?? null;
  const body = docToMarkdown(doc, { image: link, file: link });
  const text = `${markdownTitle(note.title || 'Untitled')}\n${body ? `\n${body}\n` : ''}`;
  const stem = fileStem(note.title);
  if (!attachments.size) return { blob: new Blob([text], { type: 'text/markdown;charset=utf-8' }), name: `${stem}.md` };
  const entries = [{ name: `${stem}.md`, bytes: utf8(text) }, ...[...attachments].map(([id, file]) => ({ name: paths.get(id), bytes: file.bytes }))];
  return { blob: new Blob(zipParts(entries), { type: 'application/zip' }), name: `${stem}.zip` };
}

// ── PDF ──────────────────────────────────────────────────────────────────────
// The note is laid out in a container that only print media can see, and the
// engine that draws the app also draws the PDF, so Arabic shaping, right-to-left
// text and tables come out exactly as they do on screen.

let printRoot = null;

/** Remove the printable copy of a note from the page. */
export function clearPrintRoot() {
  printRoot?.remove();
  printRoot = null;
}

async function printNote(note, doc, attachments) {
  clearPrintRoot();
  printRoot = h('div', { id: 'print-root' });
  // Generated by docToHtml: all text and attribute values are escaped there.
  printRoot.innerHTML = `<style>${withChosenFonts(NOTE_CSS + PRINT_CSS)}</style>${articleHtml(note, doc, attachments, { links: false })}`;
  document.body.append(printRoot);
  await Promise.all([...printRoot.querySelectorAll('img')].map((img) => img.decode().catch(() => {})));
  await document.fonts?.ready;

  const stem = fileStem(note.title);
  const pageTitle = document.title;
  document.title = stem;                    // browsers suggest it as the file name
  let outcome = 'failed';
  try {
    outcome = await printToPdf(`${stem}.pdf`);
    return outcome;
  } finally {
    document.title = pageTitle;
    // A native print dialog may still be reading the page; lock or the next export clears it.
    if (outcome !== 'printing') clearPrintRoot();
  }
}

// ── Dialog ───────────────────────────────────────────────────────────────────

function chooseFormat(note, attachmentCount) {
  const files = attachmentCount === 1 ? '1 attachment' : `${attachmentCount} attachments`;
  const formats = [
    { value: 'pdf', icon: 'file', label: 'PDF document', text: isDesktop ? 'Fixed layout, ready to print or send.' : 'Opens the print dialog. Choose “Save as PDF” as the destination.' },
    { value: 'html', icon: 'code', label: 'Web page (HTML)', text: attachmentCount ? `One file that opens in any browser, with ${files} inside.` : 'One file that opens in any browser.' },
    { value: 'md', icon: 'note', label: 'Markdown', text: attachmentCount ? `Plain text for other apps, zipped together with ${files}.` : 'Plain text that other note and writing apps understand.' },
  ];
  return modal((close) => [
    h('h2', { class: 'dialog-title' }, 'Export note'),
    h('p', { class: 'dialog-text' }, `Save a copy of “${note.title || 'Untitled'}” as an ordinary file.`),
    h('div', { class: 'export-list' }, formats.map((f, i) => h('button', { class: 'export-item', type: 'button', autofocus: i === 0, 'data-format': f.value, onclick: () => close(f.value) },
      h('span', { class: 'export-icon', html: icon(f.icon, 18) }),
      h('span', { class: 'export-text' }, h('b', null, f.label), h('span', null, f.text)),
    ))),
    h('p', { class: 'export-warn' }, h('span', { html: icon('unlock', 14) }), 'The exported file is not encrypted. Anyone who has it can read it.'),
    h('div', { class: 'dialog-actions' }, h('button', { class: 'btn', type: 'button', onclick: () => close(undefined) }, 'Cancel')),
  ], { className: 'dialog-wide' });
}

/**
 * Ask for a format and export the note. Resolves with a message to show,
 * or null when nothing needs saying (cancelled, or the browser took over).
 */
export async function exportNote(vault, noteId) {
  const note = vault.get(noteId);
  if (!note) return null;
  const doc = (await vault.readNote(noteId)) ?? { type: 'doc', content: [] };
  const format = await chooseFormat(note, attachmentIds(doc).length);
  if (!format) return null;

  const { attachments, missing } = await loadAttachments(vault, doc);
  if (missing.length && !(await confirmIncomplete(missing))) return null;
  const done = (message) => (missing.length ? `${message}, without ${missing.length === 1 ? 'one attachment' : `${missing.length} attachments`}` : message);
  if (format === 'pdf') {
    const outcome = await printNote(note, doc, attachments);
    return outcome === 'saved' ? done('Note exported as PDF') : null;
  }
  const { blob, name } = format === 'html'
    ? { blob: new Blob([htmlPage(note, doc, attachments)], { type: 'text/html;charset=utf-8' }), name: `${fileStem(note.title)}.html` }
    : markdownFile(note, doc, attachments);
  if (!(await saveFile(blob, name))) return null;
  return done(format === 'html' ? 'Note exported as a web page' : name.endsWith('.zip') ? 'Note exported as Markdown with its attachments' : 'Note exported as Markdown');
}
