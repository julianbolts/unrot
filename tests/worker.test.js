import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SETTINGS } from '../extension/core.js';

test('worker integration: save schedules, block existing tabs, recheck SPA URLs, release rules, restrict mutations', async () => {
  function event() { const listeners = []; return { listeners, addListener(fn) { listeners.push(fn); } }; }
  const origin = 'chrome-extension://unrot/';
  const store = { settings: { ...DEFAULT_SETTINGS, schedules: [] } };
  let rules = [];
  const alarms = new Map();
  const tabs = new Map([[1, { id: 1, url: 'https://youtube.com/watch?v=one' }], [2, { id: 2, url: 'https://example.com/' }]]);
  const updates = [];
  globalThis.chrome = {
    runtime: { id: 'unrot', getURL: path => origin + path, onInstalled: event(), onStartup: event(), onMessage: event(), openOptionsPage: async () => {} },
    storage: { local: { get: async key => ({ [key]: store[key] }), set: async data => Object.assign(store, data), setAccessLevel: async () => {} }, onChanged: event() },
    declarativeNetRequest: { getDynamicRules: async () => rules, updateDynamicRules: async value => { rules = value.addRules; } },
    alarms: { onAlarm: event(), create: async (name, data) => alarms.set(name, data), get: async name => alarms.get(name), clear: async name => alarms.delete(name) },
    action: { onClicked: event(), setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {} },
    tabs: { query: async () => [...tabs.values()], get: async id => { if (!tabs.has(id)) throw new Error('Closed'); return tabs.get(id); }, update: async (id, update) => { Object.assign(tabs.get(id), update); updates.push({ id, ...update }); } },
    webNavigation: { onCommitted: event(), onHistoryStateUpdated: event(), onReferenceFragmentUpdated: event() },
  };
  await import('../extension/background.js');
  const listener = chrome.runtime.onMessage.listeners[0];
  const send = (message, sender = { id: 'unrot', url: `${origin}options.html` }) => new Promise(resolve => listener(message, sender, resolve));
  assert.equal((await send({ type: 'status' })).active, false);
  // Two contiguous windows cover every instant without an ambiguous equal-time range.
  const allDay = { ...DEFAULT_SETTINGS, schedules: [
    { id: 'a', name: 'A', days: [0,1,2,3,4,5,6], start: '00:00', end: '12:00' },
    { id: 'b', name: 'B', days: [0,1,2,3,4,5,6], start: '12:00', end: '00:00' },
  ] };
  assert.equal((await send({ type: 'saveSettings', settings: allDay })).ok, true);
  assert.equal(rules.length, 1);
  assert.equal(tabs.get(1).url, `${origin}blocked.html#https://youtube.com/watch?v=one`);
  assert.equal(tabs.get(2).url, 'https://example.com/');
  tabs.get(1).url = 'https://youtube.com/shorts/another';
  chrome.webNavigation.onHistoryStateUpdated.listeners[0]({ tabId: 1, frameId: 0 });
  await send({ type: 'status' });
  assert.equal(tabs.get(1).url, `${origin}blocked.html#https://youtube.com/shorts/another`);
  const blockedSender = { id: 'unrot', url: `${origin}blocked.html`, tab: { id: 1 } };
  assert.equal((await send({ type: 'saveSettings', settings: { ...allDay, schedules: [] } }, blockedSender)).ok, false);
  assert.equal((await send({ type: 'retryNavigation', url: 'https://youtube.com/' }, blockedSender)).ok, false);
  await send({ type: 'saveSettings', settings: { ...allDay, schedules: [] } });
  assert.equal(rules.length, 0);
  assert.equal((await send({ type: 'retryNavigation', url: 'javascript:alert(1)' }, blockedSender)).ok, false);
  assert.equal((await send({ type: 'retryNavigation', url: 'https://youtube.com/' }, blockedSender)).ok, true);
  assert.equal(tabs.get(1).url, 'https://youtube.com/');
  assert.equal(listener({ type: 'status' }, { id: 'unrot', url: 'https://evil.test' }, () => assert.fail()), undefined);
  assert.deepEqual(Object.keys(store), ['settings']);
  assert.ok(updates.length >= 3);
});
