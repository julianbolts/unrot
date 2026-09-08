// Capture the actual extension in a disposable profile, without external sites.
// Set PLAYWRIGHT_PATH and optionally CHROMIUM_PATH for an external runtime.
import { createRequire } from 'node:module';
import { mkdtemp, mkdir, rm, copyFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
const root = fileURLToPath(new URL('..', import.meta.url));
const output = path.join(root, 'test-results');
const profile = await mkdtemp(path.join(tmpdir(), 'unrot-screenshots-'));
await mkdir(output, { recursive: true });
let context;
let count = 0;
try {
  context = await chromium.launchPersistentContext(profile, {
    channel: 'chromium', executablePath: process.env.CHROMIUM_PATH, headless: true,
    args: [`--disable-extensions-except=${path.join(root, 'extension')}`, `--load-extension=${path.join(root, 'extension')}`],
    viewport: { width: 1280, height: 1000 }, timezoneId: 'America/New_York',
  });
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  const origin = `chrome-extension://${new URL(worker.url()).host}`;
  const options = await context.newPage();
  // Viewport captures accurately show fixed artwork and sticky controls.
  const capture = async (page, name, fullPage = false) => {
    await page.evaluate(async () => {
      await document.fonts.ready;
      const art = new Image(); art.src = 'bamboo.svg'; await art.decode();
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    await page.screenshot({ path: path.join(output, name), fullPage, animations: 'disabled' });
    count++;
  };
  await options.goto(`${origin}/options.html`);
  await options.waitForFunction(() => document.querySelectorAll('.schedule').length === 2);
  for (const theme of ['light', 'dark']) {
    await options.emulateMedia({ colorScheme: theme });
    await options.setViewportSize({ width: 1280, height: 1000 });
    await capture(options, `theme-${theme}-settings.png`);
    await options.setViewportSize({ width: 1920, height: 1080 });
    await capture(options, `theme-${theme}-settings-wide.png`);
    await options.setViewportSize({ width: 1280, height: 1000 });
    await options.evaluate(() => window.scrollTo(0, document.getElementById('schedules').closest('.panel').offsetTop - 24));
    await capture(options, `theme-${theme}-schedules.png`);
    await options.evaluate(() => window.scrollTo(0, 0));
    await options.setViewportSize({ width: 390, height: 844 });
    await capture(options, `theme-${theme}-mobile.png`);
  }
  await options.setViewportSize({ width: 1280, height: 1000 });
  await options.locator('#domains').fill('');
  await options.locator('#save').click();
  await options.locator('#grandma').waitFor({ state: 'visible' });
  for (const theme of ['light', 'dark']) {
    await options.emulateMedia({ colorScheme: theme });
    await capture(options, `theme-${theme}-grandma.png`, false);
  }
  await options.locator('button[value=cancel]').click();

  // Representative blocked state, independent of the time the capture is run.
  // These fixture settings exist only in this disposable profile.
  await options.evaluate(async () => {
    const { settings } = await chrome.storage.local.get('settings');
    const result = await chrome.runtime.sendMessage({ type: 'saveSettings', settings: {
      ...settings, focus: 'Ship the first version\nLearn the necessary tools\nFinish meaningful work',
      schedules: [
        { id: 'a', name: 'Morning', days: [0,1,2,3,4,5,6], start: '00:00', end: '12:00' },
        { id: 'b', name: 'Afternoon', days: [0,1,2,3,4,5,6], start: '12:00', end: '00:00' },
      ],
    } });
    if (!result.ok) throw new Error(result.error);
  });
  const blocked = await context.newPage();
  await blocked.goto(`${origin}/blocked.html#https://youtube.com/watch?v=demo`);
  await blocked.waitForFunction(() => document.querySelectorAll('#goals li').length === 3);
  for (const theme of ['light', 'dark']) {
    await blocked.emulateMedia({ colorScheme: theme });
    await blocked.setViewportSize({ width: 1280, height: 1000 });
    await capture(blocked, `theme-${theme}-blocked.png`);
    await blocked.setViewportSize({ width: 1920, height: 1080 });
    await capture(blocked, `theme-${theme}-blocked-wide.png`);
  }
  // Refresh the original screenshot filenames used by the project documentation.
  for (const [source, destination] of [
    ['theme-light-settings.png', 'settings.png'],
    ['theme-light-mobile.png', 'settings-mobile.png'],
    ['theme-light-grandma.png', 'confirmation.png'],
    ['theme-light-blocked.png', 'blocked.png'],
  ]) { await copyFile(path.join(output, source), path.join(output, destination)); count++; }
  console.log(`Updated ${count} screenshots in ${output}`);
} finally {
  await context?.close();
  await rm(profile, { recursive: true, force: true });
}
