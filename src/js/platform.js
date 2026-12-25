// The few places where the browser build and the desktop build differ.

import { downloadBlob } from './util.js';
import { webStorage } from './storage/web.js';
import { desktopStorage } from './storage/desktop.js';

const tauri = globalThis.__TAURI__;
// Commands fail with a plain string; the rest of the app expects an Error.
const invoke = (...args) => tauri.core.invoke(...args)
  .catch((err) => { throw err instanceof Error ? err : new Error(String(err)); });

export const isDesktop = Boolean(tauri);

/** Where the vault lives: IndexedDB in a browser, a real file on the desktop. */
export const storage = isDesktop ? desktopStorage : webStorage;

/** Hand a decrypted file to the user. Resolves false if they cancel the save dialog. */
export async function saveFile(blob, fileName) {
  if (!isDesktop) { downloadBlob(blob, fileName); return true; }
  const bytes = new Uint8Array(await blob.arrayBuffer());
  return invoke('save_file', bytes, { headers: { 'x-file-name': encodeURIComponent(fileName) } });
}

// Countries where office paper is US Letter; everywhere else it is A4.
const LETTER_REGIONS = new Set(['US', 'CA', 'MX', 'PH', 'CL', 'CO', 'VE', 'CR', 'GT', 'PA', 'DO']);

function paperSize() {
  try { return LETTER_REGIONS.has(new Intl.Locale(navigator.language).maximize().region) ? 'letter' : 'a4'; }
  catch { return 'a4'; }
}

/**
 * Turn what print media shows into a PDF.
 * Windows desktop: asks where to save and writes the file ('saved' or 'cancelled').
 * Elsewhere: opens the print dialog, where "Save as PDF" is a destination. A browser
 * reports 'printed' once the dialog has closed; a desktop web view may still be
 * showing it, and reports 'printing'.
 */
export async function printToPdf(fileName) {
  if (isDesktop) {
    const outcome = await invoke('note_pdf', { suggestedName: fileName, paper: paperSize() });
    if (outcome !== 'unavailable') return outcome;
  }
  await new Promise((resolve) => {
    window.addEventListener('afterprint', resolve, { once: true });
    window.print();                 // blocks while the dialog is open
    setTimeout(resolve, 500);       // for engines that never announce the end
  });
  return isDesktop ? 'printing' : 'printed';
}

/** Open a link in the system browser, never inside the app window. */
export function openExternal(url) {
  if (isDesktop) invoke('plugin:opener|open_url', { url }).catch((err) => console.error(err));
  else window.open(url, '_blank', 'noopener,noreferrer');
}

/** Keep the native title bar in step with the app theme. */
export function syncWindowTheme(theme) {
  if (isDesktop) tauri.window.getCurrentWindow().setTheme(theme).catch(() => {});
}

/**
 * Desktop: ask `mayClose()` before the window closes, and wait for its answer, so
 * edits still on their way to disk are written first. Resolving false keeps the
 * window open. (A browser tab cannot wait; see the beforeunload guard in app.js.)
 */
export function guardWindowClose(mayClose) {
  if (!isDesktop) return;
  tauri.window.getCurrentWindow().onCloseRequested(async (event) => {
    let allowed = true;
    try { allowed = await mayClose(); } catch (err) { console.error(err); }
    if (!allowed) event.preventDefault();
  }).catch((err) => console.error(err));
}

/**
 * Browser only: hold an exclusive lock for the life of the page, so two tabs never
 * write the same vault. Resolves false if another tab already holds it.
 * (The desktop app enforces a single instance natively.)
 */
export function claimVault() {
  if (isDesktop || !navigator.locks) return Promise.resolve(true);
  return new Promise((resolve) => {
    navigator.locks.request('sifr-vault', { ifAvailable: true }, (lock) => {
      resolve(Boolean(lock));
      return lock ? new Promise(() => {}) : undefined;
    });
  });
}
