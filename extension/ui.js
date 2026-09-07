export async function request(type, fields = {}) {
  const result = await chrome.runtime.sendMessage({ type, ...fields });
  if (!result?.ok) throw new Error(result?.error || 'Unrot did not respond. Reload the extension and try again.');
  return result;
}

export function transitionLabel(iso) {
  if (!iso) return 'No upcoming schedule change';
  return new Intl.DateTimeFormat(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(iso));
}
