import { validateSettings, weakensProtection } from './core.js';
import { request, transitionLabel } from './ui.js';

const $ = id => document.getElementById(id);
let saved;
let dirty = false;
const dayLabels = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function addSchedule(schedule) {
  const row = document.createElement('fieldset'); row.className = 'schedule'; row.dataset.id = schedule.id;
  const legend = document.createElement('legend'); legend.textContent = 'Focus window'; row.append(legend);
  const top = document.createElement('div'); top.className = 'schedule-top';
  const label = document.createElement('label'); label.textContent = 'Window name';
  const name = document.createElement('input'); name.className = 'schedule-name'; name.value = schedule.name; name.maxLength = 60; name.required = true; label.append(name); top.append(label);
  const timeFields = document.createElement('div'); timeFields.className = 'time-fields';
  for (const [key, text] of [['start', 'From'], ['end', 'Until']]) {
    const timeLabel = document.createElement('label'); timeLabel.textContent = text;
    const input = document.createElement('input'); input.type = 'time'; input.className = key; input.value = schedule[key]; input.required = true; timeLabel.append(input); timeFields.append(timeLabel);
  }
  top.append(timeFields);
  const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'remove secondary'; remove.textContent = 'Remove'; remove.setAttribute('aria-label', `Remove ${schedule.name} window`); remove.onclick = () => { row.remove(); changed(); }; top.append(remove); row.append(top);
  const days = document.createElement('div'); days.className = 'days';
  for (const day of [1, 2, 3, 4, 5, 6, 0]) {
    const dayLabel = document.createElement('label'); dayLabel.className = 'day';
    const input = document.createElement('input'); input.type = 'checkbox'; input.value = day; input.checked = schedule.days.includes(day);
    const span = document.createElement('span'); span.textContent = dayLabels[day]; dayLabel.append(input, span); days.append(dayLabel);
  }
  row.append(days); $('schedules').append(row);
}

function changed() { dirty = true; $('feedback').textContent = 'You have unsaved changes.'; }
function readForm() {
  return validateSettings({
    domains: $('domains').value.split('\n').map(s => s.trim()).filter(Boolean), focus: $('focus').value,
    schedules: [...document.querySelectorAll('.schedule')].map(row => ({
      id: row.dataset.id, name: row.querySelector('.schedule-name').value,
      days: [...row.querySelectorAll('input[type=checkbox]:checked')].map(input => Number(input.value)),
      start: row.querySelector('.start').value, end: row.querySelector('.end').value,
    })),
  });
}

function showStatus(status) {
  $('state').textContent = status.warning ? 'Unrot needs a reload.' : status.active ? 'Focus is protected.' : 'You’re outside a focus block.';
  $('transition').textContent = status.warning || (status.nextTransition ? `${status.active ? 'Next break' : 'Next focus block'} · ${transitionLabel(status.nextTransition)}` : 'No upcoming schedule change');
  document.querySelector('.status-dot').classList.toggle('inactive', !!status.warning || !status.active);
}

function confirmWeakening() {
  $('confirmation').value = ''; $('confirm-change').disabled = true;
  $('grandma').showModal();
  return new Promise(resolve => $('grandma').addEventListener('close', () => resolve($('grandma').returnValue === 'confirm'), { once: true }));
}
$('confirmation').addEventListener('input', () => { $('confirm-change').disabled = $('confirmation').value !== $('phrase').textContent; });
$('add-schedule').onclick = () => { addSchedule({ id: crypto.randomUUID(), name: 'Focus block', days: [1, 2, 3, 4, 5], start: '09:00', end: '17:00' }); changed(); };
$('settings-form').addEventListener('input', changed);
$('settings-form').addEventListener('submit', async event => {
  event.preventDefault(); if (!saved) return;
  $('save').disabled = true;
  try {
    const next = readForm();
    if (weakensProtection(saved, next) && !await confirmWeakening()) return;
    const status = await request('saveSettings', { settings: next }); saved = status.settings;
    dirty = false; showStatus(status); $('feedback').textContent = status.warning ? `Saved on this device. ${status.warning}` : 'Saved on this device. Your boundaries are active.';
  } catch (error) { $('feedback').textContent = error.message; }
  finally { $('save').disabled = false; }
});
window.addEventListener('beforeunload', event => { if (dirty) event.preventDefault(); });
$('timezone').textContent = Intl.DateTimeFormat().resolvedOptions().timeZone;
try {
  const status = await request('status'); saved = status.settings;
  $('domains').value = saved.domains.join('\n'); $('focus').value = saved.focus;
  saved.schedules.forEach(addSchedule); showStatus(status);
} catch (error) { $('feedback').textContent = error.message; $('save').disabled = true; $('state').textContent = 'Couldn’t load your settings.'; }
setInterval(async () => { try { showStatus(await request('status')); } catch { /* Keep form edits intact if the worker is temporarily unavailable. */ } }, 60000);
