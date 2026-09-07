import { DEFAULT_SETTINGS, validateSettings, makeRules, nextTransition, shouldBlock, isFocusTime } from './core.js';

const origin = chrome.runtime.getURL('').replace(/\/$/, '');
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
  const url = tab.pendingUrl || tab.url;
  if (!shouldBlock(url, current)) return;
  try { await chrome.tabs.update(tabId, { url: `${origin}/blocked.html#${url}` }); }
  catch (error) {
    // Navigations can race tab closure. Surface other failures to the caller.
    try { await chrome.tabs.get(tabId); } catch { return; }
    throw error;
  }
}

async function reconcile() {
  const current = await settings();
  const desired = makeRules(current, origin);
  const existing = await chrome.declarativeNetRequest.getDynamicRules();
  if (JSON.stringify(existing) !== JSON.stringify(desired)) {
    await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: existing.map(r => r.id), addRules: desired });
  }
  const transition = nextTransition(current);
  if (transition) await chrome.alarms.create('boundary', { when: transition.getTime() });
  else await chrome.alarms.clear('boundary');
  if (!await chrome.alarms.get('reconcile')) await chrome.alarms.create('reconcile', { periodInMinutes: 1 });
  const active = isFocusTime(current) && current.domains.length > 0;
  await chrome.action.setBadgeText({ text: active ? 'ON' : '' });
  await chrome.action.setBadgeBackgroundColor({ color: '#37614B' });
  if (active) {
    const tabs = await chrome.tabs.query({});
    const results = await Promise.allSettled(tabs.filter(t => t.id >= 0).map(t => enforceTab(t.id, current)));
    for (const result of results) if (result.status === 'rejected') console.error('Unrot tab enforcement failed:', result.reason.message);
  }
  return { settings: current, active, nextTransition: transition?.toISOString() || null };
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
  const page = sender.url?.split(/[?#]/)[0];
  if (sender.id !== chrome.runtime.id || ![`${origin}/options.html`, `${origin}/blocked.html`].includes(page)) return;
  if (!['status', 'saveSettings', 'retryNavigation'].includes(message.type)) return;
  enqueue(async () => {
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
      await chrome.tabs.update(sender.tab.id, { url: target.href });
    }
    return status;
  }).then(result => sendResponse({ ok: true, ...result }), error => sendResponse({ ok: false, error: error.message }));
  return true;
});

// Reconcile whenever Chrome restarts the worker, including after sleep.
enqueue(reconcile);
