import { DEFAULT_SETTINGS, validateSettings, nextTransition, shouldBlock, isFocusTime } from './core.js';

const origin = chrome.runtime.getURL('').replace(/\/$/, '');
const reloadNotice = 'Reload Unrot using the circular arrow on its card at chrome://extensions to finish updating. Your saved settings will be kept.';
let reportedMissingScripting = false;
function injectionAvailable() {
  if (typeof chrome.scripting?.executeScript === 'function') {
    reportedMissingScripting = false;
    return true;
  }
  if (!reportedMissingScripting) {
    console.warn(reloadNotice);
    reportedMissingScripting = true;
  }
  return false;
}
let work = Promise.resolve();
function enqueue(task) {
  const result = work.then(task);
  work = result.catch(error => console.error('Unrot operation failed:', error.message));
  return result;
}

async function settings() {
  const stored = await chrome.storage.local.get('settings');
  return validateSettings(stored.settings || DEFAULT_SETTINGS);
}

async function enforceTab(tabId, current) {
  let tab;
  try { tab = await chrome.tabs.get(tabId); } catch { return; } // The tab may have closed.
  const url = tab.url;
  if (!/^https?:\/\//.test(url || '')) return;
  try {
    const message = { type: 'blockState', url, blocked: shouldBlock(url, current) };
    try { await chrome.tabs.sendMessage(tabId, message, { frameId: 0 }); }
    catch {
      if (!injectionAvailable() || !message.blocked) return;
      // Also install on tabs that were open before the extension was enabled.
      await chrome.scripting.executeScript({ target: { tabId, frameIds: [0] }, files: ['content.js'] });
      await chrome.tabs.sendMessage(tabId, message, { frameId: 0 });
    }
  }
  catch (error) {
    // Navigations can race tab closure. Surface other failures to the caller.
    try { await chrome.tabs.get(tabId); } catch { return; }
    throw error;
  }
}

async function reconcile() {
  const current = await settings();
  // Migration: dynamic redirect rules survive extension updates. Retain the DNR
  // permission only to remove rules left by the previous blocking mechanism.
  const existing = await chrome.declarativeNetRequest.getDynamicRules();
  if (existing.length) {
    await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: existing.map(r => r.id), addRules: [] });
  }
  const transition = nextTransition(current);
  if (transition) await chrome.alarms.create('boundary', { when: transition.getTime() });
  else await chrome.alarms.clear('boundary');
  if (!await chrome.alarms.get('reconcile')) await chrome.alarms.create('reconcile', { periodInMinutes: 1 });
  const active = isFocusTime(current) && current.domains.length > 0;
  const warning = injectionAvailable() ? null : reloadNotice;
  await chrome.action.setBadgeText({ text: warning ? '!' : active ? 'ON' : '' });
  await chrome.action.setBadgeBackgroundColor({ color: warning ? '#9a452f' : '#37614B' });
  const tabs = await chrome.tabs.query({});
  const results = await Promise.allSettled(tabs.filter(t => t.id >= 0).map(t => enforceTab(t.id, current)));
  for (const result of results) if (result.status === 'rejected') console.error('Unrot tab enforcement failed:', result.reason.message);
  return { settings: current, active, warning, nextTransition: transition?.toISOString() || null };
}

chrome.runtime.onInstalled.addListener(() => enqueue(async () => {
  await chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
  if (!(await chrome.storage.local.get('settings')).settings) await chrome.storage.local.set({ settings: validateSettings(DEFAULT_SETTINGS) });
  await reconcile();
}));
chrome.runtime.onStartup.addListener(() => enqueue(reconcile));
chrome.alarms.onAlarm.addListener(() => enqueue(reconcile));
chrome.storage.onChanged.addListener((changes, area) => { if (area === 'local' && changes.settings) enqueue(reconcile); });
chrome.action.onClicked.addListener(() => chrome.runtime.openOptionsPage());

function navigation(details) {
  if (details.frameId !== 0 || details.tabId < 0) return;
  enqueue(async () => {
    // Recompute from the clock, not a timer's last remembered state.
    const current = await settings();
    await enforceTab(details.tabId, current);
  });
}
chrome.webNavigation.onCommitted.addListener(navigation);
chrome.webNavigation.onHistoryStateUpdated.addListener(navigation);
chrome.webNavigation.onReferenceFragmentUpdated.addListener(navigation);

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id) return;
  if (message.type === 'blockState' && sender.tab && sender.frameId === 0 && /^https?:\/\//.test(sender.url || '')) {
    enqueue(async () => ({ url: sender.url, blocked: shouldBlock(sender.url, await settings()) }))
      .then(result => sendResponse({ ok: true, ...result }), error => sendResponse({ ok: false, error: error.message }));
    return true;
  }
  const page = sender.url?.split(/[?#]/)[0];
  if (![`${origin}/options.html`, `${origin}/blocked.html`].includes(page)) return;
  if (!['status', 'saveSettings', 'retryNavigation', 'openOptions'].includes(message.type)) return;
  enqueue(async () => {
    if (message.type === 'openOptions') {
      await chrome.runtime.openOptionsPage();
      return {};
    }
    if (message.type === 'saveSettings') {
      if (page !== `${origin}/options.html`) throw new Error('Settings may only be changed from the settings page.');
      await chrome.storage.local.set({ settings: validateSettings(message.settings) });
    }
    const status = await reconcile();
    if (message.type === 'retryNavigation') {
      if (page !== `${origin}/blocked.html` || !sender.tab) throw new Error('Open the blocked page in a tab.');
      const target = new URL(message.url);
      if (!['http:', 'https:'].includes(target.protocol)) throw new Error('Invalid destination.');
      if (shouldBlock(target.href, status.settings)) throw new Error('This site is still in a focus block.');
      // Embedded blockers disappear during reconciliation, preserving the page.
      // Keep the return action for legacy, directly opened blocked-page tabs.
      if (sender.frameId === 0) await chrome.tabs.update(sender.tab.id, { url: target.href });
    }
    return status;
  }).then(result => sendResponse({ ok: true, ...result }), error => sendResponse({ ok: false, error: error.message }));
  return true;
});

// Reconcile whenever Chrome restarts the worker, including after sleep.
enqueue(reconcile);
