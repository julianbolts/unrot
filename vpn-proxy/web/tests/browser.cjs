/* Run with Playwright on NODE_PATH. Uses a disposable browser profile and a
 * loopback fixture server, never the Mac's proxy or certificate settings. */
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');

(async () => {
  const root = path.resolve(__dirname, '..');
  const shots = path.resolve(process.env.SCREENSHOT_DIR || '.runtime/screenshots');
  fs.mkdirSync(shots, { recursive: true });
  const ready = { csrf_token: 'fixture-token', target: 'youtube-main', state: 'ready', remaining: 3, quota: 3, access_seconds: 0, recharge_seconds: 0, access_minutes: 15, recharge_minutes: 25, return_url: 'https://youtube.com/' };
  let status = { ...ready };
  let grants = 0;
  const server = http.createServer(async (req, res) => {
    const pathname = new URL(req.url, 'http://localhost').pathname;
    res.setHeader('Cache-Control', 'no-store');
    if (pathname === '/api/state') { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(status)); return; }
    if (pathname === '/api/grant') {
      let body = ''; for await (const chunk of req) body += chunk;
      assert.equal(req.headers['x-csrf-token'], ready.csrf_token);
      assert.deepEqual(JSON.parse(body), { target: 'youtube-main' });
      grants++;
      status = { ...ready, state: 'access', remaining: 2, access_seconds: 900 };
      res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(status)); return;
    }
    const file = path.join(root, pathname === '/' ? 'index.html' : pathname);
    if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); res.end(); return; }
    res.setHeader('Content-Type', ({ '.html':'text/html', '.css':'text/css', '.js':'text/javascript', '.mjs':'text/javascript', '.png':'image/png' })[path.extname(file)] || 'application/octet-stream');
    fs.createReadStream(file).pipe(res);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  let browser;
  try {
    browser = await chromium.launch({ channel: 'chrome', headless: true });
    const context = await browser.newContext({ viewport: { width: 1440, height: 1050 } });
    // Completion order remains deterministic even when all clocks report the same millisecond.
    await context.addInitScript(() => { window.actualDateNow = Date.now; Date.now = () => 1700000000000; });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(base);
    await page.getByRole('heading', { name: 'Focus time', exact: true }).waitFor();
    const add = async text => { await page.getByLabel('Add a task').fill(text); await page.getByLabel('Add a task').press('Enter'); };
    await add('Finish the project outline');
    await add('Read the next chapter');
    await add('Take a short walk');
    await page.screenshot({ path: path.join(shots, 'portal-desktop.png'), fullPage: true });
    assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme), 'dark');
    await page.reload();
    assert.equal(await page.locator('#active-tasks li').count(), 3);
    await page.locator('#active-tasks input').first().focus();
    await page.keyboard.press('Space');
    assert.equal(await page.locator('#active-tasks li').count(), 2);
    assert.equal(await page.locator('#completed').getAttribute('open'), null);
    assert.equal(await page.locator('#active-tasks input').first().evaluate(node => node === document.activeElement), true);
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    assert.equal(await page.locator('#active-tasks li').count(), 3);
    await page.evaluate(() => localStorage.clear()); await page.reload();
    for (let i = 0; i < 17; i++) await add(`Task ${i}`);
    for (let i = 0; i < 16; i++) await page.locator('#active-tasks input').first().click();
    assert.equal(await page.locator('#active-tasks li').count(), 1);
    assert.equal(await page.locator('#completed-count').textContent(), '(15)');
    await page.reload();
    await page.locator('#completed summary').click();
    assert.equal(await page.locator('#completed-tasks li').count(), 15);
    assert.equal(await page.locator('#completed-tasks').getByText('Task 0', { exact: true }).count(), 0);
    assert.equal(await page.locator('#completed-tasks li').first().textContent(), 'Task 15');
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('unrot.tasks.v1')));
    assert.equal(new Set(saved.tasks.filter(task => task.completedAt !== null).map(task => task.completedAt)).size, 1);
    await page.locator('#completed-tasks input').first().click();
    assert.equal(await page.locator('#active-tasks li').count(), 2);
    assert.equal(await page.locator('#completed-count').textContent(), '(14)');
    await page.locator('#active-tasks').getByLabel('Task 15', { exact: true }).click();
    assert.equal(await page.locator('#completed-tasks li').first().textContent(), 'Task 15');
    const injection = '<img src=x onerror="window.injected=true">';
    await add(injection);
    assert.equal(await page.locator('#active-tasks img').count(), 0);
    assert.equal(await page.locator('#active-tasks').getByText(injection, { exact: true }).count(), 1);
    assert.equal(await page.evaluate(() => window.injected), undefined);
    const page2 = await context.newPage(); await page2.goto(base);
    await page2.getByLabel('Add a task').fill('From another tab'); await page2.getByLabel('Add a task').press('Enter');
    await page.locator('#active-tasks').getByText('From another tab', { exact: true }).waitFor();
    await page2.evaluate(() => localStorage.setItem('unrot.tasks.v1', '{bad'));
    await page.locator('#storage-warning').waitFor();
    assert.equal(await page.locator('#active-tasks input').first().isDisabled(), true);
    assert.equal(await page.locator('#undo').isVisible(), false);
    // Even a synthetic change event cannot bypass the corrupt-data write guard.
    await page.locator('#active-tasks input').first().dispatchEvent('change');
    assert.equal(await page.evaluate(() => localStorage.getItem('unrot.tasks.v1')), '{bad');
    await page2.close();
    await page.reload();
    assert.equal(await page.locator('#storage-warning').isVisible(), true);
    assert.equal(await page.getByLabel('Add a task').isDisabled(), true);
    assert.equal(await page.evaluate(() => localStorage.getItem('unrot.tasks.v1')), '{bad');
    await page.getByRole('button', { name: 'Start a new task list' }).click();
    assert.equal(await page.getByLabel('Add a task').isEnabled(), true);
    await add('Write one useful paragraph');
    await add('Review the next small step');
    await page.evaluate(() => { Date.now = window.actualDateNow; });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await page.screenshot({ path: path.join(shots, 'portal-mobile.png'), fullPage: true });
    await page.screenshot({ path: path.join(shots, 'portal-mobile-viewport.png') });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.evaluate(() => document.documentElement.style.fontSize = '32px');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await page.screenshot({ path: path.join(shots, 'portal-200-text.png'), fullPage: true });
    await page.evaluate(() => document.documentElement.style.fontSize = '');
    for (const state of ['access', 'recharging', 'exhausted', 'outside_focus', 'ready']) {
      status = { ...ready, state, remaining: state === 'exhausted' ? 0 : 2, access_seconds: 600, recharge_seconds: 1500 };
      await page.evaluate(() => window.dispatchEvent(new Event('focus')));
      await page.waitForFunction(expected => document.querySelector('#focus-heading').textContent.includes(expected), ({access:'Temporary access', recharging:'recharging', exhausted:'no exceptions', outside_focus:'Outside focus', ready:'Focus time'})[state]);
      assert.equal(await page.locator('#grant').isEnabled(), state === 'ready');
    }
    await page.route('https://youtube.com/', route => route.fulfill({ contentType: 'text/html', body: '<title>Allowed fixture</title>' }));
    await page.getByRole('button', { name: 'Use a 15-minute exception' }).click();
    await page.waitForURL('https://youtube.com/');
    assert.equal(grants, 1);
    assert.deepEqual(errors, []);
    await context.close();
    const denied = await browser.newContext();
    await denied.addInitScript(() => Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('Denied', 'SecurityError'); } }));
    const deniedPage = await denied.newPage(); await deniedPage.goto(base);
    await deniedPage.locator('#storage-warning').waitFor();
    await deniedPage.getByLabel('Add a task').fill('Unsaved session task'); await deniedPage.getByLabel('Add a task').press('Enter');
    assert.equal(await deniedPage.locator('#active-tasks li').count(), 1);
    assert.match(await deniedPage.locator('#storage-warning').textContent(), /cannot be saved/);
    await denied.close();
    console.log('Browser checks passed: persistence, 16 completions/same timestamp, reopen/undo, keyboard focus, XSS text, cross-tab sync, corrupt/denied storage, five focus states, grant header/body/redirect, mobile and 200% text overflow.');
    console.log(`Screenshots: ${shots}`);
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
