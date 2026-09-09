import { focusGoals, shouldBlock } from './core.js';
import { request, transitionLabel } from './ui.js';
const $ = id => document.getElementById(id);
for (const link of document.querySelectorAll('a[href="options.html"]')) {
  link.onclick = async event => {
    event.preventDefault();
    try { await request('openOptions'); }
    catch (error) { $('error').textContent = error.message; }
  };
}
let target;
function readTarget() {
  target = null;
  try {
    const url = new URL(location.hash.slice(1));
    if (['http:', 'https:'].includes(url.protocol)) target = url;
  } catch { /* Directly opening this page is safe. */ }
  $('domain').textContent = target?.hostname || 'This website';
}
async function refresh() {
  try {
    const status = await request('status');
    const blocked = target && shouldBlock(target.href, status.settings);
    $('block-status').textContent = blocked
      ? `Focus time${status.nextTransition ? ` · Next break ${transitionLabel(status.nextTransition)}` : ''}`
      : 'This boundary is currently open.';
    $('return').hidden = !target || blocked;
    const goals = focusGoals(status.settings.focus);
    $('goals').replaceChildren(...goals.map(text => { const li = document.createElement('li'); li.textContent = text; return li; }));
    $('goals-section').hidden = !goals.length;
  } catch (error) { $('error').textContent = error.message; }
}
$('return').onclick = async () => {
  if (!target) return;
  try { await request('retryNavigation', { url: target.href }); }
  catch (error) { $('error').textContent = error.message; }
};
window.addEventListener('hashchange', () => { readTarget(); refresh(); });
readTarget(); refresh(); setInterval(refresh, 30000);
