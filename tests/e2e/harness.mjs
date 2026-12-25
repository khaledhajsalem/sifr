// Shared setup for the browser tests: a local server, one headless browser, and a
// few helpers that drive the app the way a person would.
//
// The tests need Chrome, Chromium or Edge. Set CHROME_PATH if it is somewhere unusual.

import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import puppeteer from 'puppeteer-core';
import { serve } from '../../scripts/serve.mjs';

export const PASSWORD = 'correct horse battery staple';
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const env = process.env;
export const browserPath = [
  env.CHROME_PATH,
  `${env.PROGRAMFILES}\\Google\\Chrome\\Application\\chrome.exe`,
  `${env['PROGRAMFILES(X86)']}\\Google\\Chrome\\Application\\chrome.exe`,
  `${env.LOCALAPPDATA}\\Google\\Chrome\\Application\\chrome.exe`,
  `${env['PROGRAMFILES(X86)']}\\Microsoft\\Edge\\Application\\msedge.exe`,
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].find((path) => path && existsSync(path)) ?? null;

/** Pass as the options of a test: skips it, with the reason, when no browser is installed. */
export const needsBrowser = { skip: browserPath ? false : 'no Chrome, Chromium or Edge found (set CHROME_PATH)' };

let server = null;
let browser = null;

export async function startApp() {
  if (!browserPath) return;
  server = await serve(0);
  // Hosted CI runners do not allow the browser's own sandbox.
  browser = await puppeteer.launch({ executablePath: browserPath, headless: true, args: env.CI ? ['--no-sandbox'] : [] });
}

export async function stopApp() {
  await browser?.close();
  await server?.close();
}

/**
 * A fresh browser profile with the app loaded: nothing stored, nothing shared with
 * other tests. `errors` collects page errors and console errors; `dialogs` collects
 * native dialogs, which are answered by `onDialog` (default: accept).
 */
export async function openApp() {
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  await page.setViewport({ width: 1360, height: 860 });
  const downloads = mkdtempSync(join(tmpdir(), 'sifr-e2e-'));
  const cdp = await browser.target().createCDPSession();
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads, browserContextId: context.id });

  const app = {
    page, downloads,
    errors: [],
    dialogs: [],
    onDialog: (dialog) => dialog.accept(),
    url: server.url,
    async close() {
      await context.close();
      rmSync(downloads, { recursive: true, force: true });
    },
  };
  page.on('pageerror', (err) => app.errors.push(`page error: ${err.message}`));
  page.on('console', (message) => { if (message.type() === 'error') app.errors.push(message.text()); });
  page.on('dialog', (dialog) => { app.dialogs.push(dialog.type()); app.onDialog(dialog); });
  await page.goto(server.url, { waitUntil: 'networkidle0' });
  return app;
}

// ── Driving the app ──────────────────────────────────────────────────────────

/** Click the first element matching `selector` whose text contains `text`. */
export async function clickText(page, selector, text) {
  const clicked = await page.evaluate((s, t) => {
    const el = [...document.querySelectorAll(s)].find((node) => node.textContent.includes(t));
    el?.click();
    return Boolean(el);
  }, selector, text);
  if (!clicked) throw new Error(`Nothing matching ${selector} contains "${text}"`);
}

export const text = (page, selector) => page.$eval(selector, (el) => el.textContent);
export const count = (page, selector) => page.$$eval(selector, (els) => els.length);
export const exists = async (page, selector) => (await page.$(selector)) !== null;

/** Create a vault through the first-run screen. Returns the recovery key it shows. */
export async function createVault(page, { samples = false, password = PASSWORD } = {}) {
  await page.waitForSelector('.gate-form input[type=password]');
  const [first, second] = await page.$$('.gate-form input[type=password]');
  await first.type(password);
  await second.type(password);
  if (!samples) await page.click('.gate-form .check input');
  await page.click('.gate-submit');
  await page.waitForSelector('.rk-key', { timeout: 60000 });
  const recoveryKey = await page.$$eval('.rk-key span', (groups) => groups.map((g) => g.textContent).join('-'));
  await page.click('.rk .check input');
  await page.click('.gate-submit');
  await page.waitForSelector('.shell', { timeout: 60000 });
  return recoveryKey;
}

/** Type a password into the unlock screen and submit it. Does not wait for the result. */
export async function submitPassword(page, password = PASSWORD) {
  await page.waitForSelector('.gate-form input[type=password]');
  await page.$eval('.gate-form input[type=password]', (input) => { input.value = ''; });
  await page.type('.gate-form input[type=password]', password);
  await page.click('.gate-submit');
}

export async function unlock(page, password = PASSWORD) {
  await submitPassword(page, password);
  await page.waitForSelector('.shell', { timeout: 60000 });
}

export async function lock(page) {
  await page.keyboard.down('Control');
  await page.keyboard.down('Shift');
  await page.keyboard.press('L');
  await page.keyboard.up('Shift');
  await page.keyboard.up('Control');
  await page.waitForSelector('.gate-form');
}

export async function reloadAndUnlock(page, password = PASSWORD) {
  await page.reload({ waitUntil: 'networkidle0' });
  await unlock(page, password);
}

/** Start a note, type its title and body, and leave it open. */
export async function writeNote(page, title, body) {
  await page.click('.btn-new');
  await page.waitForFunction(() => document.activeElement?.classList.contains('doc-title'));
  await page.keyboard.type(title);
  await page.keyboard.press('Enter');
  await page.keyboard.type(body);
}

export async function openNote(page, title) {
  await page.evaluate((wanted) => {
    [...document.querySelectorAll('.note-card')].find((card) => card.querySelector('.note-card-title').textContent === wanted).click();
  }, title);
}

export const saveState = (page) => page.$eval('.save-state', (el) => el.dataset.state);
export const waitForSaveState = (page, state) => page.waitForFunction((s) => document.querySelector('.save-state')?.dataset.state === s, { timeout: 20000 }, state);
export const noteBody = (page) => page.$eval('.prose', (el) => el.textContent);
export const noteTitles = (page) => page.$$eval('.note-card-title', (els) => els.map((el) => el.textContent));

/** Wait for a file with this extension to finish downloading; returns its name. */
export async function waitForDownload(app, extension) {
  for (let i = 0; i < 100; i++) {
    const done = readdirSync(app.downloads).find((name) => name.endsWith(extension));
    if (done) return done;
    await sleep(100);
  }
  throw new Error(`No ${extension} file was downloaded`);
}

/** Whether this browser profile holds a stored vault file. */
export const hasStoredVault = (page) => page.evaluate(() => new Promise((resolve) => {
  const open = indexedDB.open('sifr');
  open.onsuccess = () => {
    const db = open.result;
    if (!db.objectStoreNames.contains('files')) { db.close(); resolve(false); return; }
    const request = db.transaction('files').objectStore('files').get('vault.sqlite');
    request.onsuccess = () => { db.close(); resolve(Boolean(request.result)); };
  };
}));
