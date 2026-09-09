// Verify updating an unpacked extension without removing/re-adding it.
// Uses only a disposable profile, a temporary extension copy, and a local page.
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { cp, mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
const root = fileURLToPath(new URL('..', import.meta.url));
const temporary = await mkdtemp(path.join(tmpdir(), 'unrot-upgrade-'));
const extensionPath = path.join(temporary, 'extension');
await cp(path.join(root, 'extension'), extensionPath, { recursive: true });
const manifestPath = path.join(extensionPath, 'manifest.json');
const currentManifest = await readFile(manifestPath, 'utf8');
const oldManifest = JSON.parse(currentManifest);
oldManifest.permissions = oldManifest.permissions.filter(permission => permission !== 'scripting');
delete oldManifest.content_scripts;
await writeFile(manifestPath, JSON.stringify(oldManifest));
const server = createServer((req, res) => {
  res.setHeader('Content-Type', 'text/html');
  res.end('<!doctype html><title>Preserved tab</title><input id="draft">');
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
let context;
try {
  context = await chromium.launchPersistentContext(path.join(temporary, 'profile'), {
    channel: 'chromium', executablePath: process.env.CHROMIUM_PATH, headless: true,
    args: [`--disable-extensions-except=${extensionPath}`, `--load-extension=${extensionPath}`, '--host-resolver-rules=MAP *.unrot.test 127.0.0.1', '--no-proxy-server'],
  });
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  const id = new URL(worker.url()).host;
  const origin = `chrome-extension://${id}`;
  let options = await context.newPage();
  await options.goto(`${origin}/options.html`);
  await options.waitForFunction(() => document.getElementById('state').textContent === 'Unrot needs a reload.');
  const saved = await options.evaluate(async () => {
    const settings = {
      version: 1, domains: ['blocked.unrot.test'], focus: 'Keep my saved goal',
      schedules: [
        { id: 'a', name: 'Morning', days: [0,1,2,3,4,5,6], start: '00:00', end: '12:00' },
        { id: 'b', name: 'Evening', days: [0,1,2,3,4,5,6], start: '12:00', end: '00:00' },
      ],
    };
    return (await chrome.runtime.sendMessage({ type: 'saveSettings', settings })).settings;
  });
  const site = await context.newPage();
  const url = `http://blocked.unrot.test:${server.address().port}/`;
  await site.goto(url);
  await site.locator('#draft').fill('Unsaved work');
  const manager = await context.newPage();
  await manager.goto('chrome://extensions');
  const item = manager.locator(`extensions-item[id="${id}"]`);
  await item.locator('#enableToggle').click();
  await writeFile(manifestPath, currentManifest);
  await item.locator('#enableToggle').click();
  options = await context.newPage();
  await options.goto(`${origin}/options.html`);
  const loaded = await options.evaluate(() => ({
    scripting: typeof chrome.scripting?.executeScript,
    declared: chrome.runtime.getManifest().permissions.includes('scripting'),
  }));
  assert.deepEqual(loaded, { scripting: 'undefined', declared: false }, 'Toggling retains the previously loaded manifest');
  await options.waitForFunction(() => document.getElementById('state').textContent === 'Unrot needs a reload.');
  for (let i = 0; i < 3; i++) {
    const status = await options.evaluate(() => chrome.runtime.sendMessage({ type: 'status' }));
    assert.match(status.warning, /circular arrow/);
    assert.deepEqual(status.settings, saved);
  }
  // The developer-mode reload re-reads the manifest without reinstalling.
  await manager.evaluate(() => chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true }));
  await item.locator('#dev-reload-button').click();
  await site.frameLocator('#unrot-overlay iframe').locator('#goals li').waitFor();
  assert.equal(site.url(), url);
  assert.equal(await site.locator('#draft').inputValue(), 'Unsaved work');
  options = await context.newPage();
  await options.goto(`${origin}/options.html`);
  const recovered = await options.evaluate(() => chrome.runtime.sendMessage({ type: 'status' }));
  assert.equal(recovered.warning, null);
  assert.deepEqual(recovered.settings, saved);
  console.log('PASS: enable retains stale manifest; explicit reload restores scripting and blocking, preserving settings, original tab, and unsaved input.');
} finally {
  await context?.close();
  await new Promise(resolve => server.close(resolve));
  await rm(temporary, { recursive: true, force: true });
}
