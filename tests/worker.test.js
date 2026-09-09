import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SETTINGS } from '../extension/core.js';

test('worker integration: save schedules, block existing tabs, recheck SPA URLs, release overlays, restrict mutations', async t => {
  function event() { const listeners = []; return { listeners, addListener(fn) { listeners.push(fn); } }; }
  const origin = 'chrome-extension://unrot/';
  const store = { settings: { ...DEFAULT_SETTINGS, schedules: [] } };
  let rules = [{ id: 1, action: { type: 'redirect' } }];
  const overlays = new Map();
  const alarms = new Map();
  const tabs = new Map([[1, { id: 1, url: 'https://youtube.com/watch?v=one' }], [2, { id: 2, url: 'https://example.com/' }]]);
  const updates = [];
  globalThis.chrome = {
    runtime: { id: 'unrot', getURL: path => origin + path, onInstalled: event(), onStartup: event(), onMessage: event(), openOptionsPage: async () => {} },
    storage: { local: { get: async key => ({ [key]: store[key] }), set: async data => Object.assign(store, data), setAccessLevel: async () => {} }, onChanged: event() },
    declarativeNetRequest: { getDynamicRules: async () => rules, updateDynamicRules: async value => { rules = value.addRules; } },
    alarms: { onAlarm: event(), create: async (name, data) => alarms.set(name, data), get: async name => alarms.get(name), clear: async name => alarms.delete(name) },
    action: { onClicked: event(), setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {} },
    tabs: { sendMessage: async (id, message) => overlays.set(id, message), query: async () => [...tabs.values()], get: async id => { if (!tabs.has(id)) throw new Error('Closed'); return tabs.get(id); }, update: async (id, update) => { Object.assign(tabs.get(id), update); updates.push({ id, ...update }); } },
    scripting: { executeScript: async () => [] },
    webNavigation: { onCommitted: event(), onHistoryStateUpdated: event(), onReferenceFragmentUpdated: event() },
  };
  await import('../extension/background.js');
  const listener = chrome.runtime.onMessage.listeners[0];
  const send = (message, sender = { id: 'unrot', url: `${origin}options.html` }) => new Promise(resolve => listener(message, sender, resolve));
  assert.equal((await send({ type: 'status' })).active, false);
  assert.deepEqual(rules, [], 'Existing redirect rules are removed on upgrade');
  // Two contiguous windows cover every instant without an ambiguous equal-time range.
  const allDay = { ...DEFAULT_SETTINGS, schedules: [
    { id: 'a', name: 'A', days: [0,1,2,3,4,5,6], start: '00:00', end: '12:00' },
    { id: 'b', name: 'B', days: [0,1,2,3,4,5,6], start: '12:00', end: '00:00' },
  ] };
  assert.equal((await send({ type: 'saveSettings', settings: allDay })).ok, true);
  assert.equal(rules.length, 0);
  assert.equal(overlays.get(1).blocked, true);
  assert.equal(overlays.get(2).blocked, false);
  assert.equal(tabs.get(1).url, 'https://youtube.com/watch?v=one');
  assert.equal(tabs.get(2).url, 'https://example.com/');
  tabs.get(1).url = 'https://youtube.com/shorts/another';
  chrome.webNavigation.onHistoryStateUpdated.listeners[0]({ tabId: 1, frameId: 0 });
  await send({ type: 'status' });
  assert.equal(tabs.get(1).url, 'https://youtube.com/shorts/another');
  const blockedSender = { id: 'unrot', url: `${origin}blocked.html`, tab: { id: 1 }, frameId: 4 };
  assert.equal((await send({ type: 'saveSettings', settings: { ...allDay, schedules: [] } }, blockedSender)).ok, false);
  assert.equal((await send({ type: 'retryNavigation', url: 'https://youtube.com/' }, blockedSender)).ok, false);
  await send({ type: 'saveSettings', settings: { ...allDay, schedules: [] } });
  assert.equal(rules.length, 0);
  assert.equal((await send({ type: 'retryNavigation', url: 'javascript:alert(1)' }, blockedSender)).ok, false);
  assert.equal((await send({ type: 'retryNavigation', url: 'https://youtube.com/' }, blockedSender)).ok, true);
  assert.equal(tabs.get(1).url, 'https://youtube.com/shorts/another');
  assert.equal(overlays.get(1).blocked, false);
  assert.equal(updates.length, 0, 'Overlay release must never navigate the parent');
  const contentSender = { id: 'unrot', url: tabs.get(1).url, frameId: 0, tab: { id: 1 } };
  assert.deepEqual(await send({ type: 'blockState' }, contentSender), { ok: true, url: contentSender.url, blocked: false });
  assert.equal(listener({ type: 'saveSettings', settings: allDay }, contentSender, () => assert.fail()), undefined);
  assert.equal((await send({ type: 'retryNavigation', url: 'https://youtube.com/' }, { ...blockedSender, frameId: 0 })).ok, true);
  assert.equal(updates.length, 1, 'Legacy standalone pages retain their return action');
  assert.equal(listener({ type: 'status' }, { id: 'unrot', url: 'https://evil.test' }, () => assert.fail()), undefined);
  assert.deepEqual(Object.keys(store), ['settings']);

  await t.test('stale manifest without scripting reports reload once and recovers when available', async () => {
    const errors = [], warnings = [], badges = [], injections = [];
    const originalError = console.error, originalWarn = console.warn;
    console.error = (...args) => errors.push(args);
    console.warn = (...args) => warnings.push(args);
    const sendMessage = chrome.tabs.sendMessage;
    chrome.tabs.sendMessage = async () => { throw new Error('Could not establish connection. Receiving end does not exist.'); };
    chrome.action.setBadgeText = async ({ text }) => badges.push(text);
    delete chrome.scripting;
    try {
      await send({ type: 'saveSettings', settings: allDay });
      for (let i = 0; i < 3; i++) {
        chrome.webNavigation.onCommitted.listeners[0]({ tabId: 1, frameId: 0 });
        const status = await send({ type: 'status' });
        assert.equal(status.ok, true);
        assert.match(status.warning, /circular arrow.*chrome:\/\/extensions/);
        assert.equal(status.settings.focus, allDay.focus);
      }
      assert.deepEqual(errors, []);
      assert.equal(warnings.length, 1, 'One actionable notice per worker, not one failure per tab per check');
      assert.equal(badges.at(-1), '!');
      chrome.scripting = { executeScript: async ({ target }) => {
        injections.push(target.tabId);
        chrome.tabs.sendMessage = sendMessage;
      } };
      const recovered = await send({ type: 'status' });
      assert.equal(recovered.warning, null);
      assert.equal(badges.at(-1), 'ON');
      assert.deepEqual(injections, [1], 'Only matching tabs without a content script need injection');
      assert.equal(overlays.get(1).blocked, true);
      assert.deepEqual(errors, []);
    } finally {
      console.error = originalError;
      console.warn = originalWarn;
    }
  });
});
