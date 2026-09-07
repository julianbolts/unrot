// PLAYWRIGHT_PATH points to an installed Playwright package; no project dependency is required.
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright');
const root = fileURLToPath(new URL('..', import.meta.url));
const profile = await mkdtemp(path.join(tmpdir(), 'unrot-smoke-'));
const artifacts = path.join(root, 'test-results');
await mkdir(artifacts, { recursive: true });
const requests = [];
const server = createServer((req, res) => {
  requests.push(`${req.headers.host}${req.url}`);
  if (req.url === '/player.js') { res.setHeader('Content-Type', 'application/javascript'); res.end('window.playerScriptRan = true;'); return; }
  res.setHeader('Content-Type', 'text/html');
  res.end(`<!doctype html><title>Local test document</title><h1>Allowed document</h1><script src="http://blocked.unrot.test:${server.address().port}/player.js"></script>`);
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
let context;
try {
  context = await chromium.launchPersistentContext(profile, {
    channel: 'chromium', executablePath: process.env.CHROMIUM_PATH, headless: true,
    args: [`--disable-extensions-except=${path.join(root, 'extension')}`, `--load-extension=${path.join(root, 'extension')}`, '--host-resolver-rules=MAP *.unrot.test 127.0.0.1', '--no-proxy-server'],
    viewport: { width: 1280, height: 1000 },
  });
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  const id = new URL(worker.url()).host;
  const extension = `chrome-extension://${id}`;
  const options = await context.newPage();
  const errors = [];
  options.on('pageerror', error => errors.push(error.message));
  await options.goto(`${extension}/options.html`);
  await options.waitForFunction(() => document.getElementById('domains').value.includes('youtube.com'));
  const original = await options.evaluate(async () => (await chrome.storage.local.get('settings')).settings);
  const send = (type, fields = {}) => options.evaluate(async ({ type, fields }) => chrome.runtime.sendMessage({ type, ...fields }), { type, fields });
  const allDay = { ...original, domains: ['blocked.unrot.test'], focus: 'Ship the first version\nLearn the necessary tools\nFinish meaningful work\nA fourth goal', schedules: [
    { id: 'a', name: 'First half', days: [0,1,2,3,4,5,6], start: '00:00', end: '12:00' },
    { id: 'b', name: 'Second half', days: [0,1,2,3,4,5,6], start: '12:00', end: '00:00' },
  ] };
  assert.equal((await send('saveSettings', { settings: { ...allDay, schedules: [] } })).ok, true);
  const blockedUrl = `http://blocked.unrot.test:${server.address().port}/watch?v=one&list=two`;
  const allowedUrl = `http://allowed.unrot.test:${server.address().port}/`;
  const existing = await context.newPage(); await existing.goto(blockedUrl);
  assert.equal((await send('saveSettings', { settings: allDay })).ok, true);
  await existing.waitForURL(`${extension}/blocked.html#**`);
  assert.equal(existing.url(), `${extension}/blocked.html#${blockedUrl}`);
  await existing.waitForFunction(() => document.querySelectorAll('#goals li').length === 3);
  assert.equal(await existing.locator('#return').isVisible(), false);
  const visitsBefore = requests.filter(url => url.includes('/watch')).length;
  const direct = await context.newPage();
  await direct.goto(blockedUrl).catch(error => { if (!error.message.includes('ERR_ABORTED')) throw error; });
  await direct.waitForURL(`${extension}/blocked.html#**`);
  assert.equal(direct.url(), `${extension}/blocked.html#${blockedUrl}`);
  assert.equal(requests.filter(url => url.includes('/watch')).length, visitsBefore, 'DNR should redirect before the blocked document reaches the local server');
  await direct.waitForFunction(() => document.querySelectorAll('#goals li').length === 3);
  await direct.screenshot({ path: path.join(artifacts, 'blocked.png'), fullPage: true });
  await direct.reload(); assert.ok(direct.url().startsWith(extension));
  const allowed = await context.newPage(); await allowed.goto(allowedUrl);
  assert.equal(await allowed.evaluate(() => window.playerScriptRan), true, 'Scripts hosted on blocked domains should still run in allowed documents');
  assert.equal(allowed.url(), allowedUrl);
  await options.reload(); await options.waitForFunction(() => document.querySelectorAll('.schedule').length === 2);
  // Exercise the exact-phrase guard through real form controls.
  await options.locator('#domains').fill(''); await options.locator('#save').click();
  await options.locator('#grandma').waitFor({ state: 'visible' });
  assert.equal(await options.locator('#confirm-change').isEnabled(), false);
  await options.locator('#confirmation').fill('wrong phrase');
  assert.equal(await options.locator('#confirm-change').isEnabled(), false);
  await options.screenshot({ path: path.join(artifacts, 'confirmation.png'), fullPage: true });
  await options.locator('#confirmation').fill('I will make my family proud with what I build.');
  await options.locator('#confirm-change').click();
  await options.waitForFunction(() => document.getElementById('feedback').textContent.startsWith('Saved'));
  // Blocked page's continue action must reconcile stale DNR rules before returning.
  await direct.reload(); await direct.locator('#return').waitFor({ state: 'visible' });
  await direct.locator('#return').click(); await direct.waitForURL(blockedUrl);
  assert.deepEqual(await options.evaluate(async () => Object.keys(await chrome.storage.local.get(null))), ['settings']);
  assert.deepEqual(errors, []);
  await send('saveSettings', { settings: original });
  await options.reload(); await options.waitForFunction(() => document.getElementById('domains').value.includes('youtube.com'));
  await options.screenshot({ path: path.join(artifacts, 'settings.png'), fullPage: true });
  await options.setViewportSize({ width: 390, height: 844 });
  await options.screenshot({ path: path.join(artifacts, 'settings-mobile.png'), fullPage: true });
  assert.equal(await options.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, 'Settings should fit a narrow viewport');
  console.log('PASS: extension load, active-tab enforcement, pre-request local redirects, URL query preservation, local goals, blocked refresh, allowed subresources, exact-phrase guard, schedule release, settings-only storage, responsive layout.');
  console.log(`Screenshots: ${artifacts}`);
} finally {
  await context?.close(); await new Promise(resolve => server.close(resolve));
  await rm(profile, { recursive: true, force: true });
}
