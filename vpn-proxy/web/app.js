import { STORAGE_KEY, addTask, emptyState, loadTasks, saveTasks, setCompleted } from '/todos.mjs';

const byId = id => document.getElementById(id);
const input = byId('task-input');
let storage;
try { storage = window.localStorage; } catch { storage = null; }
let { state: tasks, problem: storageProblem } = loadTasks(storage);
let undo = null;

function storageNotice() {
  const warning = byId('storage-warning');
  warning.hidden = !storageProblem;
  warning.textContent = storageProblem === 'corrupt'
    ? 'Saved tasks could not be read. The saved data is unchanged. Start a new list to replace it, or recover it from browser storage first.'
    : 'Tasks cannot be saved in this browser. Changes stay in this page only; keep it open or copy your tasks before closing.';
  byId('reset-storage').hidden = storageProblem !== 'corrupt';
  input.disabled = storageProblem === 'corrupt';
  byId('task-form').querySelector('button').disabled = storageProblem === 'corrupt';
}

function renderTasks(focusId = null) {
  const active = tasks.tasks.filter(task => task.completedOrder === null);
  const complete = tasks.tasks.filter(task => task.completedOrder !== null).sort((a, b) => b.completedOrder - a.completedOrder);
  for (const [listId, list] of [['active-tasks', active], ['completed-tasks', complete]]) {
    const container = byId(listId);
    container.replaceChildren();
    for (const task of list) {
      const li = document.createElement('li');
      const label = document.createElement('label');
      label.className = 'task-label';
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = task.completedOrder !== null;
      checkbox.disabled = storageProblem === 'corrupt';
      checkbox.dataset.taskId = task.id;
      const text = document.createElement('span');
      text.textContent = task.text;
      checkbox.addEventListener('change', () => changeCompletion(task.id, checkbox.checked));
      label.append(checkbox, text);
      li.append(label);
      container.append(li);
    }
  }
  byId('empty-tasks').hidden = active.length > 0;
  byId('completed-count').textContent = `(${complete.length})`;
  byId('undo').hidden = !undo;
  byId('undo').disabled = storageProblem === 'corrupt';
  storageNotice();
  if (focusId) {
    const checkbox = [...document.querySelectorAll('[data-task-id]')].find(node => node.dataset.taskId === focusId);
    if (checkbox && !checkbox.closest('details:not([open])')) checkbox.focus();
    else input.focus();
  }
}

function latestTasks() {
  if (storageProblem) return storageProblem === 'unavailable';
  const loaded = loadTasks(storage);
  if (loaded.problem) {
    storageProblem = loaded.problem;
    storageNotice();
    return loaded.problem !== 'corrupt';
  }
  tasks = loaded.state;
  return true;
}

function persist() {
  if (!saveTasks(storage, tasks)) storageProblem = 'unavailable';
}

function changeCompletion(id, complete) {
  if (!latestTasks()) { renderTasks(); return; }
  const task = tasks.tasks.find(item => item.id === id);
  if (!task) { renderTasks(); return; }
  const activeBefore = tasks.tasks.filter(item => item.completedOrder === null);
  const index = activeBefore.findIndex(item => item.id === id);
  tasks = setCompleted(tasks, id, complete);
  undo = { id, complete: !complete };
  persist();
  byId('task-feedback').textContent = complete ? 'Task completed.' : 'Task reopened.';
  renderTasks(complete ? (activeBefore[index + 1] || activeBefore[index - 1])?.id || 'input' : id);
}

byId('task-form').addEventListener('submit', event => {
  event.preventDefault();
  if (!latestTasks()) return;
  try {
    tasks = addTask(tasks, input.value, crypto.randomUUID());
    persist();
    input.value = '';
    byId('task-error').hidden = true;
    input.removeAttribute('aria-invalid');
    byId('task-feedback').textContent = 'Task added.';
    undo = null;
    renderTasks();
    input.focus();
  } catch (error) {
    byId('task-error').textContent = error.message;
    byId('task-error').hidden = false;
    input.setAttribute('aria-invalid', 'true');
    input.focus();
  }
});
byId('undo').addEventListener('click', () => {
  if (!undo || !latestTasks()) return;
  const { id, complete } = undo;
  tasks = setCompleted(tasks, id, complete);
  undo = null;
  persist();
  byId('task-feedback').textContent = complete ? 'Task completed again.' : 'Task reopened.';
  renderTasks(complete ? 'input' : id);
});
byId('reset-storage').addEventListener('click', () => {
  tasks = emptyState();
  storageProblem = null;
  undo = null;
  persist();
  byId('task-feedback').textContent = 'New task list started.';
  renderTasks('input');
});
window.addEventListener('storage', event => {
  if (event.key !== STORAGE_KEY && event.key !== null) return;
  // Never replace unsaved, in-memory tasks after a storage failure.
  if (storageProblem === 'unavailable') return;
  const loaded = loadTasks(storage);
  if (!loaded.problem) tasks = loaded.state;
  storageProblem = loaded.problem;
  undo = null;
  renderTasks();
  byId('task-feedback').textContent = 'Task list updated in another tab.';
});
renderTasks();

let focusState = null;
let requesting = false;
let fetching = false;
const target = new URLSearchParams(location.search).get('target') || 'youtube-home';
const grant = byId('grant');
const continueLink = byId('continue');
const duration = seconds => `${Math.max(1, Math.ceil(seconds / 60))} ${Math.ceil(seconds / 60) === 1 ? 'minute' : 'minutes'}`;

function renderFocus(data) {
  const states = {
    ready: ['Focus time', 'The YouTube homepage is paused.'],
    access: ['Temporary access is active', `About ${duration(data.access_seconds)} remaining. The same exception applies across matching tabs.`],
    recharging: ['Focus time · recharging', `Another exception is available in about ${duration(data.recharge_seconds)}, if any remain.`],
    exhausted: ['Focus time · no exceptions left', 'The YouTube homepage stays paused until this focus block ends.'],
    outside_focus: ['Outside focus time', 'The YouTube homepage is available.']
  };
  if (!states[data.state] || !Number.isInteger(data.remaining) || !Number.isInteger(data.quota) ||
      typeof data.csrf_token !== 'string' || data.target !== 'youtube-home') throw new Error('Invalid focus status');
  focusState = data;
  const [heading, detail] = states[data.state];
  byId('focus-heading').textContent = heading;
  byId('focus-detail').textContent = detail;
  byId('focus-quota').textContent = data.state === 'outside_focus' ? '' : `${data.remaining} of ${data.quota} exceptions left this block. Each gives ${data.access_minutes || 15} minutes, then a ${data.recharge_minutes || 25}-minute wait.`;
  grant.textContent = `Use a ${data.access_minutes || 15}-minute exception`;
  grant.hidden = data.state === 'access' || data.state === 'outside_focus';
  grant.disabled = requesting || data.state !== 'ready';
  continueLink.hidden = !['access', 'outside_focus'].includes(data.state);
  byId('focus-error').hidden = true;
  byId('retry-status').hidden = true;
}

function showFocusError(message) {
  focusState = null;
  byId('focus-heading').textContent = 'Focus status unavailable';
  byId('focus-detail').textContent = 'Start the local proxy, then retry the connection.';
  byId('focus-quota').textContent = '';
  grant.hidden = false;
  grant.disabled = true;
  continueLink.hidden = true;
  byId('focus-error').textContent = message;
  byId('focus-error').hidden = false;
  byId('retry-status').hidden = false;
}

async function refreshStatus() {
  if (fetching || requesting || document.hidden) return;
  fetching = true;
  try {
    if (target !== 'youtube-home') throw new Error('Unknown page target. Open the portal without a target to continue.');
    const response = await fetch(`/api/state?target=${encodeURIComponent(target)}`, { cache: 'no-store', signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error('Could not read focus status. Retry the connection.');
    renderFocus(await response.json());
  } catch (error) { showFocusError(error.message || 'Could not connect to the local proxy.'); }
  finally { fetching = false; }
}

grant.addEventListener('click', async () => {
  if (!focusState || focusState.state !== 'ready' || requesting) return;
  requesting = true;
  grant.disabled = true;
  grant.textContent = 'Requesting exception…';
  try {
    const response = await fetch('/api/grant', {
      method: 'POST', cache: 'no-store', signal: AbortSignal.timeout(8000),
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': focusState.csrf_token },
      body: JSON.stringify({ target })
    });
    const data = await response.json();
    if (response.ok) {
      renderFocus(data);
      // Both the target and final destination are fixed to the approved rule.
      if (data.state !== 'access' || data.return_url !== 'https://youtube.com/') throw new Error('Unexpected exception response. Refresh focus status.');
      location.assign(data.return_url);
    } else if (response.status === 409) {
      renderFocus(data);
    } else throw new Error('The exception could not be requested. Retry the connection.');
  } catch (error) { showFocusError(error.message || 'Could not request an exception.'); }
  finally {
    requesting = false;
    if (focusState) renderFocus(focusState);
  }
});
byId('retry-status').addEventListener('click', refreshStatus);
window.addEventListener('focus', refreshStatus);
document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshStatus(); });
setInterval(refreshStatus, 15000);
refreshStatus();
