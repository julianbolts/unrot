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
  if (req.url === '/strict') res.setHeader('Content-Security-Policy', "default-src 'none'; frame-src 'none'; style-src 'none'");
  res.end(`<!doctype html><title>Local test document</title><h1>Allowed document</h1><input id="draft" value="original"><style>html { transform: translateZ(0); color-scheme: light; } iframe { display: none !important; }</style><script src="http://blocked.unrot.test:${server.address().port}/player.js"></script>`);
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
  let options = await context.newPage();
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
  await existing.locator('#draft').fill('Unsaved work');
  const historyBefore = await existing.evaluate(() => history.length);
  assert.equal((await send('saveSettings', { settings: allDay })).ok, true);
  const blocker = page => page.frameLocator('#unrot-overlay iframe');
  await blocker(existing).locator('#goals li').nth(2).waitFor();
  assert.equal(existing.url(), blockedUrl);
  assert.equal(await existing.evaluate(() => history.length), historyBefore);
  assert.equal(await blocker(existing).locator('#return').isVisible(), false);
  assert.equal(await existing.locator('#draft').inputValue(), 'Unsaved work');
  assert.equal(await existing.evaluate(() => document.body.inert), true);
  assert.equal(await existing.locator('#unrot-overlay').count(), 1);
  for (const colorScheme of ['light', 'dark', 'light']) {
    await existing.emulateMedia({ colorScheme });
    await existing.waitForFunction(expected => getComputedStyle(document.getElementById('unrot-overlay')).backgroundColor === expected,
      colorScheme === 'dark' ? 'rgb(0, 0, 0)' : 'rgb(255, 255, 255)');
    assert.equal(await blocker(existing).locator('html').evaluate(el => getComputedStyle(el).colorScheme), colorScheme);
    const box = await existing.locator('#unrot-overlay iframe').boundingBox();
    assert.deepEqual(box, { x: 5, y: 5, width: 1270, height: 990 });
    await existing.screenshot({ path: path.join(artifacts, `overlay-${colorScheme}.png`) });
  }
  await existing.setViewportSize({ width: 390, height: 844 });
  assert.deepEqual(await existing.locator('#unrot-overlay iframe').boundingBox(), { x: 5, y: 5, width: 380, height: 834 });
  await existing.setViewportSize({ width: 1280, height: 1000 });
  // A same-document URL change updates the embedded target without navigation.
  await existing.evaluate(() => history.pushState({}, '', '/shorts/another#position'));
  await existing.waitForFunction(() => document.querySelector('#unrot-overlay').shadowRoot.querySelector('iframe').src.endsWith('/shorts/another#position'));
  const visitsBefore = requests.filter(url => url.includes('/watch')).length;
  const direct = await context.newPage();
  await direct.goto(blockedUrl);
  await blocker(direct).locator('#goals li').nth(2).waitFor();
  assert.equal(direct.url(), blockedUrl);
  assert.equal(requests.filter(url => url.includes('/watch')).length, visitsBefore + 1, 'The original document loads underneath the mask');
  await direct.reload();
  await blocker(direct).locator('#goals li').nth(2).waitFor();
  assert.equal(direct.url(), blockedUrl);
  const strict = await context.newPage();
  await strict.goto(`http://blocked.unrot.test:${server.address().port}/strict`);
  await blocker(strict).locator('#goals li').nth(2).waitFor();
  assert.deepEqual(await strict.locator('#unrot-overlay iframe').boundingBox(), { x: 5, y: 5, width: 1270, height: 990 });
  await blocker(direct).locator('summary').click();
  await blocker(direct).getByText('Manage your focus settings').click();
  assert.ok(context.pages().some(page => page.url() === `${extension}/options.html`));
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
  await direct.locator('#unrot-overlay').waitFor({ state: 'detached' });
  await existing.locator('#unrot-overlay').waitFor({ state: 'detached' });
  assert.equal(direct.url(), blockedUrl);
  assert.equal(await existing.locator('#draft').inputValue(), 'Unsaved work');
  assert.equal(await existing.evaluate(() => document.body.inert), false);
  // Disable/re-enable the actual extension in the disposable profile. The tab,
  // URL, and unsaved state must survive; re-enabling covers already-open tabs.
  await send('saveSettings', { settings: allDay });
  await blocker(existing).locator('#goals li').nth(2).waitFor();
  const manager = await context.newPage();
  await manager.goto('chrome://extensions');
  const toggle = manager.locator(`extensions-item[id="${id}"] #enableToggle`);
  await toggle.click();
  await existing.bringToFront();
  await existing.locator('#unrot-overlay').waitFor({ state: 'detached' });
  assert.equal(existing.isClosed(), false);
  assert.equal(await existing.locator('#draft').inputValue(), 'Unsaved work');
  assert.equal(await existing.evaluate(() => document.body.inert), false);
  await toggle.click();
  await blocker(existing).locator('#goals li').nth(2).waitFor();
  assert.equal(await existing.locator('#unrot-overlay').count(), 1);
  options = await context.newPage();
  await options.goto(`${extension}/options.html`);
  assert.deepEqual(await options.evaluate(async () => Object.keys(await chrome.storage.local.get(null))), ['settings']);
  assert.deepEqual(errors, []);
  await send('saveSettings', { settings: original });
  await options.reload(); await options.waitForFunction(() => document.getElementById('domains').value.includes('youtube.com'));
  await options.screenshot({ path: path.join(artifacts, 'settings.png'), fullPage: true });
  await options.setViewportSize({ width: 390, height: 844 });
  await options.screenshot({ path: path.join(artifacts, 'settings-mobile.png'), fullPage: true });
  assert.equal(await options.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, 'Settings should fit a narrow viewport');
  console.log('PASS: existing/fresh tabs, original URL/history/form preservation, iframe goals, 5px layout, device themes, SPA updates, reload, settings link, allowed subresources, schedule release, actual disable/re-enable, settings-only storage, responsive layout.');
  console.log(`Screenshots: ${artifacts}`);
} finally {
  await context?.close(); await new Promise(resolve => server.close(resolve));
  await rm(profile, { recursive: true, force: true });
}
