import { STORAGE_KEY, addTask, deleteTask, editTask, emptyState, loadTasks, restoreTask, saveTasks, setCompleted } from '/todos.mjs';

const byId = id => document.getElementById(id);
const input = byId('task-input');
let storage;
try { storage = window.localStorage; } catch { storage = null; }
let { state: tasks, problem: storageProblem } = loadTasks(storage);
let undo = null;
let editingId = null;

const ICONS = {
  edit: 'M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z',
  delete: 'M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6'
};
const TOOLTIPS = { edit: 'Edit', delete: 'Delete' };
function iconButton(kind, label, onClick, disabled) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'icon-button';
  button.dataset.action = kind;
  button.setAttribute('aria-label', label);
  button.dataset.tooltip = TOOLTIPS[kind];
  button.disabled = disabled;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', ICONS[kind]);
  svg.append(path);
  button.append(svg);
  button.addEventListener('click', onClick);
  return button;
}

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
      li.className = 'task-row';
      if (task.id === editingId) { li.append(editRow(task)); container.append(li); continue; }
      // Not a <label>: only the checkbox itself toggles completion, not the text.
      const label = document.createElement('div');
      label.className = 'task-label';
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = task.completedOrder !== null;
      checkbox.disabled = storageProblem === 'corrupt';
      checkbox.dataset.taskId = task.id;
      checkbox.setAttribute('aria-label', task.text);
      const text = document.createElement('span');
      text.textContent = task.text;
      checkbox.addEventListener('change', () => changeCompletion(task.id, checkbox.checked));
      // A padded hit area around the box only, so near-misses still count.
      const hit = document.createElement('label');
      hit.className = 'check-hit';
      hit.append(checkbox);
      label.append(hit, text);
      const locked = storageProblem === 'corrupt';
      const actions = document.createElement('div');
      actions.className = 'task-actions';
      actions.append(
        iconButton('edit', `Edit task: ${task.text}`, () => startEdit(task.id), locked),
        iconButton('delete', `Delete task: ${task.text}`, () => removeTask(task.id), locked));
      li.append(label, actions);
      container.append(li);
    }
  }
  byId('empty-tasks').hidden = active.length > 0;
  byId('completed-count').textContent = `(${complete.length})`;
  byId('undo').hidden = !undo;
  byId('undo').disabled = storageProblem === 'corrupt';
  storageNotice();
  if (editingId) {
    const field = byId('edit-input');
    if (field) { if (focusId === 'edit') { field.focus(); field.select(); } }
    else editingId = null;
    if (focusId === 'edit') return;
  }
  if (focusId) {
    const checkbox = [...document.querySelectorAll('[data-task-id]')].find(node => node.dataset.taskId === focusId);
    if (checkbox && !checkbox.closest('details:not([open])')) checkbox.focus();
    else input.focus();
  }
}

function editRow(task) {
  const form = document.createElement('form');
  form.className = 'edit-form';
  const field = document.createElement('input');
  field.id = 'edit-input';
  field.value = task.text;
  field.maxLength = 500;
  field.required = true;
  field.autocomplete = 'off';
  field.setAttribute('aria-label', 'Edit task');
  let done = false;
  const finish = save => {
    if (done) return;
    done = true;
    if (save) saveEdit(task.id, field.value); else cancelEdit(task.id);
  };
  form.addEventListener('submit', event => { event.preventDefault(); finish(true); });
  field.addEventListener('keydown', event => { if (event.key === 'Escape') { event.preventDefault(); finish(false); } });
  field.addEventListener('blur', () => finish(true));
  form.append(field);
  return form;
}

function startEdit(id) {
  if (!latestTasks() || !tasks.tasks.some(task => task.id === id)) { renderTasks(); return; }
  editingId = id;
  byId('task-feedback').textContent = '';
  renderTasks('edit');
}

function cancelEdit(id) {
  editingId = null;
  renderTasks(id);
}

function saveEdit(id, text) {
  editingId = null;
  if (!latestTasks()) { renderTasks(); return; }
  const before = tasks.tasks.find(task => task.id === id);
  // An emptied field is treated as cancel rather than deletion.
  if (!before || !text.trim() || text.trim() === before.text) { renderTasks(id); return; }
  tasks = editTask(tasks, id, text);
  undo = { type: 'edit', id, text: before.text };
  persist();
  byId('task-feedback').textContent = 'Task updated.';
  renderTasks(id);
}

function removeTask(id) {
  if (!latestTasks()) { renderTasks(); return; }
  const index = tasks.tasks.findIndex(task => task.id === id);
  if (index < 0) { renderTasks(); return; }
  const task = tasks.tasks[index];
  const peers = tasks.tasks.filter(item => (item.completedOrder === null) === (task.completedOrder === null));
  if (task.completedOrder !== null) peers.sort((a, b) => b.completedOrder - a.completedOrder);
  const at = peers.findIndex(item => item.id === id);
  tasks = deleteTask(tasks, id);
  undo = { type: 'delete', task, index };
  persist();
  byId('task-feedback').textContent = 'Task deleted.';
  renderTasks((peers[at + 1] || peers[at - 1])?.id || 'input');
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
  undo = { type: 'complete', id, complete: !complete };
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
    byId('task-feedback').textContent = '';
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
  const action = undo;
  undo = null;
  let message, focus;
  if (action.type === 'delete') {
    tasks = restoreTask(tasks, action.task, action.index);
    [message, focus] = ['Task restored.', action.task.id];
  } else if (action.type === 'edit') {
    if (tasks.tasks.some(task => task.id === action.id)) tasks = editTask(tasks, action.id, action.text);
    [message, focus] = ['Edit undone.', action.id];
  } else {
    tasks = setCompleted(tasks, action.id, action.complete);
    [message, focus] = [action.complete ? 'Task completed again.' : 'Task reopened.', action.complete ? 'input' : action.id];
  }
  persist();
  byId('task-feedback').textContent = message;
  renderTasks(focus);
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
// Rule ids live in config.py; without a rule the server picks its grant rule.
const params = new URLSearchParams(location.search);
const requestedTarget = params.get('rule');
const blockedUrl = (() => {
  // Only http(s) destinations are offered; anything else (javascript:, data:, junk) is dropped.
  try { const url = new URL(params.get('url')); return ['https:', 'http:'].includes(url.protocol) ? url : null; }
  catch { return null; }
})();
// e.g. https://www.youtube.com/@Formula1/videos -> youtube.com/@Formula1/videos
function shortUrl(url) {
  const host = url.host.startsWith('www.') ? url.host.slice(4) : url.host;
  const path = url.pathname === '/' ? '' : url.pathname.length > 20 ? `${url.pathname.slice(0, 20)}…` : url.pathname;
  return host + path;
}
const retryLink = byId('retry-url');
if (blockedUrl) {
  retryLink.href = blockedUrl.href;
  retryLink.textContent = `Retry ${shortUrl(blockedUrl)}`;
  retryLink.title = blockedUrl.href;
  retryLink.hidden = false;
}
const grant = byId('grant');
const continueLink = byId('continue');
const isHttpsUrl = value => { try { return new URL(value).protocol === 'https:'; } catch { return false; } };
const duration = seconds => `${Math.max(1, Math.ceil(seconds / 60))} ${Math.ceil(seconds / 60) === 1 ? 'minute' : 'minutes'}`;

function renderFocus(data) {
  const states = {
    ready: ['Focus time', 'YouTube is paused.'],
    access: ['Temporary access is active', `About ${duration(data.access_seconds)} remaining. The same exception applies across matching tabs.`],
    recharging: ['Focus time · recharging', `Another exception is available in about ${duration(data.recharge_seconds)}, if any remain.`],
    exhausted: ['Focus time · no exceptions left', 'YouTube stays paused until this focus block ends.'],
    outside_focus: ['Outside focus time', 'YouTube is available.']
  };
  if (!states[data.state] || !Number.isInteger(data.remaining) || !Number.isInteger(data.quota) ||
      typeof data.csrf_token !== 'string' || typeof data.target !== 'string' || !data.target ||
      (requestedTarget && data.target !== requestedTarget) || !isHttpsUrl(data.return_url)) throw new Error('Invalid focus status');
  focusState = data;
  const [heading, detail] = states[data.state];
  byId('focus-heading').textContent = heading;
  byId('focus-detail').textContent = detail;
  byId('focus-quota').textContent = data.state === 'outside_focus' ? '' : `${data.remaining} of ${data.quota} exceptions left this block. Each gives ${data.access_minutes || 15} minutes, then a ${data.recharge_minutes || 25}-minute wait.`;
  grant.textContent = `Use a ${data.access_minutes || 15}-minute exception`;
  grant.hidden = data.state === 'access' || data.state === 'outside_focus';
  grant.disabled = requesting || data.state !== 'ready';
  continueLink.href = data.return_url;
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
    const query = requestedTarget ? `?target=${encodeURIComponent(requestedTarget)}` : '';
    const response = await fetch(`/api/state${query}`, { cache: 'no-store', signal: AbortSignal.timeout(8000) });
    if (response.status === 400) throw new Error('Unknown page target. Open the portal without a target to continue.');
    if (!response.ok) throw new Error('Could not read focus status. Retry the connection.');
    renderFocus(await response.json());
  } catch (error) { showFocusError(error.message || 'Could not connect to the local proxy.'); }
  finally { fetching = false; }
}

grant.addEventListener('click', async () => {
  if (!focusState || focusState.state !== 'ready' || requesting) return;
  const { target, return_url: expectedReturn } = focusState;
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
      // The server's rule must be unchanged; the blocked URL (if any) is where the user was headed.
      if (data.state !== 'access' || data.target !== target || data.return_url !== expectedReturn) throw new Error('Unexpected exception response. Refresh focus status.');
      location.assign(blockedUrl ? blockedUrl.href : data.return_url);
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
