// The life of a vault in a browser: create, write, lock, change the password,
// recover with the recovery key, and delete.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  needsBrowser, startApp, stopApp, openApp, PASSWORD, clickText, text, count, exists,
  createVault, submitPassword, unlock, lock, reloadAndUnlock, writeNote, openNote, noteBody, noteTitles,
  waitForSaveState, hasStoredVault,
} from './harness.mjs';

before(startApp);
after(stopApp);

const ARABIC_TITLE = 'ملاحظة أولى';
const ARABIC_BODY = 'هذا نص عربي يُحفظ مشفّرًا';

async function refusedAtTheGate(page, password) {
  await submitPassword(page, password);
  await page.waitForFunction(() => document.querySelector('.gate-form .form-error')?.textContent.length > 0, { timeout: 60000 });
  return text(page, '.gate-form .form-error');
}

async function submitDialog(page, values) {
  const inputs = await page.$$('.dialog input[type=password]');
  for (const [i, value] of values.entries()) {
    await inputs[i].evaluate((input) => { input.value = ''; });
    await inputs[i].type(value);
  }
  await page.click('.dialog button[type=submit]');
}
const dialogSettled = (page) => page.waitForFunction(() => {
  const submit = document.querySelector('.dialog button[type=submit]');
  return !submit || !submit.disabled;
}, { timeout: 60000 });

test('a vault keeps what is written in it, and opens only with its password', needsBrowser, async () => {
  const app = await openApp();
  const { page } = app;
  try {
    const recoveryKey = await createVault(page, { samples: true });
    assert.match(recoveryKey, /^([0-9A-Z]{4}-){12}[0-9A-Z]{4}$/);
    const sampleNotes = await count(page, '.note-card');
    assert.ok(sampleNotes > 0, 'sample notes were added');

    await writeNote(page, ARABIC_TITLE, ARABIC_BODY);
    await waitForSaveState(page, 'saved');
    assert.equal(await page.$eval('.prose p', (p) => p.getAttribute('dir')), 'rtl');

    await lock(page);
    assert.equal(await exists(page, '.shell'), false, 'nothing of the vault is left on screen');
    assert.match(await refusedAtTheGate(page, 'not the password'), /does not open this vault/);
    await unlock(page);
    assert.equal(await count(page, '.note-card'), sampleNotes + 1);

    await reloadAndUnlock(page);
    await openNote(page, ARABIC_TITLE);
    await page.waitForSelector('.prose');
    assert.equal(await noteBody(page), ARABIC_BODY);
    assert.deepEqual(app.errors, []);
  } finally {
    await app.close();
  }
});

test('the password can be changed, and the recovery key resets a forgotten one', needsBrowser, async () => {
  const app = await openApp();
  const { page } = app;
  try {
    const recoveryKey = await createVault(page);
    await writeNote(page, 'Survivor', 'still readable');
    await waitForSaveState(page, 'saved');

    const CHANGED = 'a brand new passphrase 42';
    await page.click('.vault-chip');
    await page.waitForSelector('.sheet-actions');
    await clickText(page, '.sheet-actions .btn', 'Change password');
    await page.waitForSelector('.dialog input[type=password]');
    await submitDialog(page, ['not the password', CHANGED, CHANGED]);
    await dialogSettled(page);
    assert.match(await text(page, '.dialog .form-error'), /not correct/);
    await submitDialog(page, [PASSWORD, CHANGED, CHANGED]);
    await page.waitForFunction(() => document.querySelector('#toasts')?.textContent.includes('Master password changed'), { timeout: 60000 });

    await page.reload({ waitUntil: 'networkidle0' });
    assert.match(await refusedAtTheGate(page, PASSWORD), /does not open this vault/);
    await unlock(page, CHANGED);
    assert.deepEqual(await noteTitles(page), ['Survivor']);

    const RECOVERED = 'set after forgetting 7';
    await lock(page);
    await clickText(page, '.gate-links .link-btn', 'Forgot password?');
    await page.waitForSelector('.rk-input');
    await page.type('.rk-input', recoveryKey.toLowerCase().replaceAll('-', ' '));
    const [next, confirm] = await page.$$('.gate-form input[type=password]');
    await next.type(RECOVERED);
    await confirm.type(RECOVERED);
    await page.click('.gate-submit');
    await page.waitForSelector('.shell', { timeout: 60000 });
    assert.deepEqual(await noteTitles(page), ['Survivor']);

    await page.reload({ waitUntil: 'networkidle0' });
    assert.match(await refusedAtTheGate(page, CHANGED), /does not open this vault/);
    await unlock(page, RECOVERED);
    await openNote(page, 'Survivor');
    await page.waitForSelector('.prose');
    assert.equal(await noteBody(page), 'still readable');
    assert.deepEqual(app.errors, []);
  } finally {
    await app.close();
  }
});

test('deleting a vault takes its master password', needsBrowser, async () => {
  const app = await openApp();
  const { page } = app;
  try {
    await createVault(page);
    await page.click('.vault-chip');
    await page.waitForSelector('.sheet-actions');
    await clickText(page, '.sheet-actions .btn', 'Delete vault');
    await page.waitForSelector('.dialog input[type=password]');
    await submitDialog(page, ['not the password']);
    await dialogSettled(page);
    assert.match(await text(page, '.dialog .form-error'), /not correct/);
    assert.equal(await hasStoredVault(page), true);
    await clickText(page, '.dialog .btn', 'Cancel');

    await lock(page);
    await clickText(page, '.gate-links .link-btn', 'Delete this vault');
    await page.waitForSelector('.dialog input[type=password]');
    await submitDialog(page, [PASSWORD]);
    await page.waitForFunction(() => !document.querySelector('.dialog') && document.querySelectorAll('.gate-form input[type=password]').length === 2, { timeout: 60000 });
    assert.equal(await hasStoredVault(page), false);
    assert.deepEqual(app.errors, []);
  } finally {
    await app.close();
  }
});
