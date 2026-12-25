// What Sifr does when storage misbehaves. Each test breaks one thing on purpose and
// checks that nothing the user wrote is lost, hidden or overwritten because of it.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  needsBrowser, startApp, stopApp, openApp, sleep, clickText, text, count, exists,
  createVault, unlock, reloadAndUnlock, writeNote, openNote, noteBody, noteTitles,
  saveState, waitForSaveState, waitForDownload, hasStoredVault,
} from './harness.mjs';

before(startApp);
after(stopApp);

const ARABIC = 'الحبر السري لا يُمحى';

// Faults, switched on and off inside the page.
const breakDecryption = (page, { largerThan = 0 } = {}) => page.evaluate((limit) => {
  const real = SubtleCrypto.prototype.decrypt;
  window.repairDecryption = () => { SubtleCrypto.prototype.decrypt = real; };
  SubtleCrypto.prototype.decrypt = function (algorithm, key, data) {
    if (data.byteLength > limit) return Promise.reject(new DOMException('injected fault', 'OperationError'));
    return real.call(this, algorithm, key, data);
  };
}, largerThan);
const breakWrites = (page) => page.evaluate(() => {
  const real = IDBObjectStore.prototype.put;
  window.repairWrites = () => { IDBObjectStore.prototype.put = real; };
  IDBObjectStore.prototype.put = function () { throw new DOMException('injected fault', 'QuotaExceededError'); };
});
const BREAK_READS = () => {
  const real = IDBObjectStore.prototype.get;
  window.repairReads = () => { IDBObjectStore.prototype.get = real; };
  IDBObjectStore.prototype.get = function () { throw new DOMException('injected fault', 'UnknownError'); };
};

test('a note that cannot be read is not opened in an empty editor, and is left intact', needsBrowser, async () => {
  const app = await openApp();
  const { page } = app;
  try {
    await createVault(page);
    await writeNote(page, 'Keep me', ARABIC);
    await waitForSaveState(page, 'saved');
    await writeNote(page, 'Another note', 'something else');
    await waitForSaveState(page, 'saved');

    await breakDecryption(page);
    await openNote(page, 'Keep me');
    await page.waitForSelector('.pane-problem');
    assert.match(await text(page, '.pane-problem'), /could not be opened/);
    assert.equal(await exists(page, '.doc-title'), false, 'no title field to type into');
    assert.equal(await exists(page, '.prose'), false, 'no editor to type into');

    // Typing now must not reach the note in any way.
    await page.keyboard.type('this must go nowhere');
    await sleep(1200);

    await page.evaluate(() => window.repairDecryption());
    await clickText(page, '.pane-problem .btn', 'Try again');
    await page.waitForSelector('.prose');
    assert.equal(await noteBody(page), ARABIC);

    await reloadAndUnlock(page);
    await openNote(page, 'Keep me');
    await page.waitForSelector('.prose');
    assert.equal(await page.$eval('.doc-title', (el) => el.value), 'Keep me');
    assert.equal(await noteBody(page), ARABIC, 'the stored note survived the failed read');
  } finally {
    await app.close();
  }
});

test('"saved" means written to storage; a failed write is reported, kept pending and retried', needsBrowser, async () => {
  const app = await openApp();
  const { page } = app;
  try {
    await createVault(page);
    await writeNote(page, 'Ledger', 'first line');
    await waitForSaveState(page, 'saved');

    await breakWrites(page);
    await page.keyboard.type(' and a second');
    await waitForSaveState(page, 'failed');
    assert.equal(await text(page, '.save-text'), 'Not saved');
    assert.match(await text(page, '#toasts'), /could not be saved/);
    await sleep(1500);
    assert.equal(await saveState(page), 'failed', 'it never settles on "saved" while the write is failing');

    await page.evaluate(() => window.repairWrites());
    await clickText(page, '.toast-action', 'Try again');
    await waitForSaveState(page, 'saved');

    const dialogsBefore = app.dialogs.length;
    await reloadAndUnlock(page);
    assert.equal(app.dialogs.length, dialogsBefore, 'nothing was pending, so leaving did not need a warning');
    await openNote(page, 'Ledger');
    await page.waitForSelector('.prose');
    assert.equal(await noteBody(page), 'first line and a second');
  } finally {
    await app.close();
  }
});

test('leaving while an edit is still being saved asks first', needsBrowser, async () => {
  const app = await openApp();
  const { page } = app;
  try {
    await createVault(page);
    await writeNote(page, 'Draft', 'typed a moment ago');
    assert.notEqual(await saveState(page), 'saved');

    app.onDialog = (dialog) => dialog.dismiss();   // "Stay on this page"
    await page.evaluate(() => { setTimeout(() => location.reload(), 0); });
    await sleep(800);
    assert.deepEqual(app.dialogs, ['beforeunload']);

    await waitForSaveState(page, 'saved');
    await reloadAndUnlock(page);
    assert.deepEqual(app.dialogs, ['beforeunload'], 'no second warning once it was saved');
    await openNote(page, 'Draft');
    await page.waitForSelector('.prose');
    assert.equal(await noteBody(page), 'typed a moment ago');
  } finally {
    await app.close();
  }
});

test('a vault that cannot be read is never mistaken for no vault', needsBrowser, async () => {
  const app = await openApp();
  const { page } = app;
  try {
    await createVault(page);
    await writeNote(page, 'Still here', 'after the scare');
    await waitForSaveState(page, 'saved');

    const { identifier } = await page.evaluateOnNewDocument(BREAK_READS);
    await page.reload({ waitUntil: 'networkidle0' });
    await page.waitForSelector('.gate-form');
    assert.match(await text(page, '.gate-card'), /could not be opened/);
    assert.match(await text(page, '.gate-card'), /Nothing has been changed or deleted/);
    assert.equal(await count(page, '.gate-form input[type=password]'), 0, 'no form that could create a vault over the old one');

    await page.removeScriptToEvaluateOnNewDocument(identifier);
    await page.evaluate(() => window.repairReads());
    assert.equal(await hasStoredVault(page), true, 'the stored vault was not touched');
    await clickText(page, '.gate-submit', 'Try again');
    await unlock(page);
    assert.deepEqual(await noteTitles(page), ['Still here']);
  } finally {
    await app.close();
  }
});

test('damaged stored data can be saved to a file, and is erased only on request', needsBrowser, async () => {
  const app = await openApp();
  const { page } = app;
  try {
    await createVault(page);
    await page.evaluate(() => new Promise((resolve, reject) => {
      const open = indexedDB.open('sifr');
      open.onsuccess = () => {
        const tx = open.result.transaction('files', 'readwrite');
        tx.objectStore('files').put(new TextEncoder().encode('not a database, but maybe someone can still use it'), 'vault.sqlite');
        tx.oncomplete = () => { open.result.close(); resolve(); };
        tx.onerror = () => reject(tx.error);
      };
    }));
    await page.reload({ waitUntil: 'networkidle0' });
    await page.waitForSelector('.gate-form');
    assert.match(await text(page, '.gate-card'), /may be damaged/);
    assert.equal(await count(page, '.gate-form input[type=password]'), 0);

    await clickText(page, '.gate-links .link-btn', 'Save a copy');
    const saved = await waitForDownload(app, '.sifr');
    assert.equal(readFileSync(join(app.downloads, saved), 'utf8'), 'not a database, but maybe someone can still use it');

    await clickText(page, '.gate-links .link-btn', 'Erase it and start over');
    await page.waitForSelector('.dialog');
    await clickText(page, '.dialog .btn', 'Cancel');
    await sleep(300);
    assert.equal(await hasStoredVault(page), true, 'cancelling keeps what is stored');

    await clickText(page, '.gate-links .link-btn', 'Erase it and start over');
    await page.waitForSelector('.dialog');
    await clickText(page, '.dialog .btn', 'Erase and start over');
    await page.waitForFunction(() => document.querySelectorAll('.gate-form input[type=password]').length === 2);
    assert.equal(await hasStoredVault(page), false);
  } finally {
    await app.close();
  }
});

test('exporting a note says so when an attachment cannot be included', needsBrowser, async () => {
  const app = await openApp();
  const { page } = app;
  try {
    await createVault(page);
    await writeNote(page, 'With a file', 'see attached');
    const file = join(app.downloads, 'figures.bin');
    writeFileSync(file, Buffer.alloc(200_000, 7));
    const [chooser] = await Promise.all([page.waitForFileChooser(), page.click('.toolbar [aria-label="Attach file"]')]);
    await chooser.accept([file]);
    await page.waitForSelector('.file-card');
    await waitForSaveState(page, 'saved');

    await breakDecryption(page, { largerThan: 100_000 });   // the attachment, not the note
    const chooseHtml = async () => {
      await page.click('.pane-head-end [aria-label="Note actions"]');
      await clickText(page, '.menu-item', 'Export');
      await page.waitForSelector('.export-item[data-format=html]');
      await page.click('.export-item[data-format=html]');
      await page.waitForFunction(() => document.querySelector('.dialog-title')?.textContent.includes('could not be read'));
    };

    await chooseHtml();
    assert.match(await text(page, '.dialog'), /figures\.bin/);
    await clickText(page, '.dialog .btn', 'Cancel');
    await sleep(600);
    assert.equal(await exists(page, '.dialog'), false);

    await chooseHtml();
    await clickText(page, '.dialog .btn', 'Export without it');
    const exported = await waitForDownload(app, '.html');
    assert.match(readFileSync(join(app.downloads, exported), 'utf8'), /see attached/);
    await page.waitForFunction(() => document.querySelector('#toasts')?.textContent.includes('without one attachment'));
  } finally {
    await app.close();
  }
});
