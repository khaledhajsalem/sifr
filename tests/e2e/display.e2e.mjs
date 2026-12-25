// How notes are shown (text size, Arabic typeface), text size within a note, and
// the dialog that shows a note as it is stored.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  needsBrowser, startApp, stopApp, openApp, clickText, text, count,
  createVault, reloadAndUnlock, writeNote, openNote, waitForSaveState, waitForDownload,
} from './harness.mjs';

before(startApp);
after(stopApp);

const proseStyle = (page) => page.$eval('.prose', (el) => {
  const style = getComputedStyle(el);
  return { size: style.fontSize, family: style.fontFamily };
});

test('text size and Arabic typeface are display settings: they persist and leave notes alone', needsBrowser, async () => {
  const app = await openApp();
  const { page } = app;
  try {
    await createVault(page);
    await writeNote(page, 'ملاحظة', 'نص عربي للتجربة');
    await waitForSaveState(page, 'saved');
    assert.equal((await proseStyle(page)).size, '16px');
    assert.doesNotMatch((await proseStyle(page)).family, /IBM Plex/);

    await page.click('[aria-label="Display settings"]');
    await page.waitForSelector('.display-settings');
    await page.click('[aria-label="Larger text"]');
    await page.click('[aria-label="Larger text"]');
    assert.equal(await text(page, '.zoom-value'), '125%');
    await page.click('.font-choice[data-font=plex]');
    assert.equal((await proseStyle(page)).size, '20px');
    assert.match((await proseStyle(page)).family, /^Inter, "IBM Plex Sans Arabic"/);
    await page.evaluate(() => document.fonts.ready);
    assert.equal(await page.evaluate(() => document.fonts.check('16px "IBM Plex Sans Arabic"', 'نص')), true, 'the typeface is bundled and loads');

    await page.keyboard.press('Escape');
    assert.equal(await page.$eval('.save-state', (el) => el.dataset.state), 'saved', 'changing the display does not edit the note');
    assert.equal(await count(page, '.prose [style*="font-size"]'), 0);

    await reloadAndUnlock(page);
    await openNote(page, 'ملاحظة');
    await page.waitForSelector('.prose');
    assert.equal((await proseStyle(page)).size, '20px');
    assert.match((await proseStyle(page)).family, /IBM Plex Sans Arabic/);

    await page.click('[aria-label="Display settings"]');
    await clickText(page, '.display-settings .link-btn', 'Reset');
    await page.click('.font-choice[data-font=noto]');
    assert.equal((await proseStyle(page)).size, '16px');
    assert.doesNotMatch((await proseStyle(page)).family, /IBM Plex/);
    assert.deepEqual(app.errors, []);
  } finally {
    await app.close();
  }
});

test('a selection can be made larger; the size is saved with the note and exported', needsBrowser, async () => {
  const app = await openApp();
  const { page } = app;
  try {
    await createVault(page);
    await writeNote(page, 'Sizes', 'make me large');
    await page.keyboard.down('Control');
    await page.keyboard.press('a');
    await page.keyboard.up('Control');
    await page.click('.toolbar [aria-label="Text size"]');
    await clickText(page, '.menu-item', 'Large');
    await page.waitForSelector('.prose span[style*="font-size: 1.25em"]');
    assert.equal(await page.$eval('.prose span[style*="font-size"]', (el) => getComputedStyle(el).fontSize), '20px');
    await waitForSaveState(page, 'saved');

    await reloadAndUnlock(page);
    await openNote(page, 'Sizes');
    await page.waitForSelector('.prose');
    assert.equal(await text(page, '.prose span[style*="font-size: 1.25em"]'), 'make me large');

    await page.click('.pane-head-end [aria-label="Note actions"]');
    await clickText(page, '.menu-item', 'Export');
    await page.waitForSelector('.export-item[data-format=html]');
    await page.click('.export-item[data-format=html]');
    const exported = await waitForDownload(app, '.html');
    assert.match(readFileSync(join(app.downloads, exported), 'utf8'), /<span style="font-size: 1\.25em">make me large<\/span>/);

    // Back to normal removes the mark altogether.
    await page.click('.prose p');
    await page.keyboard.down('Control');
    await page.keyboard.press('a');
    await page.keyboard.up('Control');
    await page.click('.toolbar [aria-label="Text size"]');
    await clickText(page, '.menu-item', 'Normal');
    await page.waitForFunction(() => !document.querySelector('.prose span[style*="font-size"]'));
    assert.deepEqual(app.errors, []);
  } finally {
    await app.close();
  }
});

test('a note’s encrypted data opens on its own, away from the vault’s password actions', needsBrowser, async () => {
  const app = await openApp();
  const { page } = app;
  try {
    await createVault(page);
    await writeNote(page, 'Stored', 'as ciphertext');
    await waitForSaveState(page, 'saved');
    await page.click('.pane-head-end [aria-label="Note actions"]');
    await clickText(page, '.menu-item', 'View encrypted data');
    await page.waitForSelector('.sheet');
    const sheet = await text(page, '.sheet');
    assert.match(sheet, /Encrypted data/);
    assert.match(sheet, /“Stored”/);
    assert.match(sheet, /Notes do not have passwords of their own/);
    assert.doesNotMatch(sheet, /Change password|recovery key|Delete vault|as ciphertext/i);
    assert.deepEqual(app.errors, []);
  } finally {
    await app.close();
  }
});
