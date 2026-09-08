export const DEFAULT_SETTINGS = {
  version: 1,
  domains: ['facebook.com','instagram.com','news.ycombinator.com','reddit.com','tiktok.com','x.com','youtu.be','youtube.com'],
  schedules: [
    { id: 'work-days', name: 'Work days', days: [1, 2, 3, 4, 5], start: '00:00', end: '18:30' },
    { id: 'work-nights', name: 'Work nights', days: [0, 1, 2, 3, 4], start: '22:30', end: '23:59' },
    { id: 'weekends', name: 'Weekends', days: [0, 6], start: '23:00', end: '06:00' },
  ],
  focus: 'Building cool stuff!',
};

export function minutes(time) {
  if (typeof time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new Error('Use a valid start and end time.');
  const [h, m] = time.split(':').map(Number);
  return h * 60 + m;
}

export function normalizeDomain(value) {
  const input = value.trim().toLowerCase().replace(/\.$/, '');
  if (!input || /[\s/:?#@*]/.test(input)) throw new Error(`Enter a domain only, such as youtube.com: ${value}`);
  let host;
  try { host = new URL(`https://${input}`).hostname; } catch { throw new Error(`Invalid domain: ${value}`); }
  if (host.length > 253 || !host.includes('.') || host.split('.').some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) {
    throw new Error(`Invalid domain: ${value}`);
  }
  return host;
}

export function validateSettings(value) {
  if (!value || !Array.isArray(value.domains) || !Array.isArray(value.schedules)) throw new Error('Invalid settings.');
  if (value.domains.length > 500 || value.schedules.length > 50) throw new Error('Maximum 500 domains and 50 schedules.');
  const domains = [...new Set(value.domains.map(normalizeDomain))].sort();
  const schedules = value.schedules.map((s, index) => {
    if (!Array.isArray(s.days) || !s.days.length || s.days.some(day => !Number.isInteger(day) || day < 0 || day > 6)) throw new Error(`Choose at least one day for schedule ${index + 1}.`);
    if (minutes(s.start) === minutes(s.end)) throw new Error(`Schedule ${index + 1}: start and end must differ. Use two windows for a full day.`);
    return { id: String(s.id || index), name: String(s.name || `Focus block ${index + 1}`).trim().slice(0, 60), days: [...new Set(s.days)].sort(), start: s.start, end: s.end };
  });
  return { version: 1, domains, schedules, focus: String(value.focus || '').slice(0, 10000) };
}

export function domainMatches(hostname, domain) {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  return host === domain || host.endsWith(`.${domain}`);
}

export function scheduleActive(schedule, date) {
  const current = date.getHours() * 60 + date.getMinutes();
  const start = minutes(schedule.start), end = minutes(schedule.end);
  if (start < end) return schedule.days.includes(date.getDay()) && current >= start && current < end;
  // Overnight windows belong to the day on which they start.
  return (schedule.days.includes(date.getDay()) && current >= start)
    || (schedule.days.includes((date.getDay() + 6) % 7) && current < end);
}

export function isFocusTime(settings, date = new Date()) {
  return settings.schedules.some(s => scheduleActive(s, date));
}

export function shouldBlock(url, settings, date = new Date()) {
  try {
    const parsed = new URL(url);
    return ['http:', 'https:'].includes(parsed.protocol) && isFocusTime(settings, date)
      && settings.domains.some(domain => domainMatches(parsed.hostname, domain));
  } catch { return false; }
}

export function nextTransition(settings, now = new Date()) {
  const candidates = new Set();
  for (let offset = -1; offset <= 8; offset++) {
    const day = new Date(now); day.setDate(day.getDate() + offset); day.setHours(0, 0, 0, 0);
    for (const s of settings.schedules) {
      if (!s.days.includes(day.getDay())) continue;
      const start = new Date(day), end = new Date(day);
      const a = minutes(s.start), b = minutes(s.end);
      start.setHours(Math.floor(a / 60), a % 60, 0, 0);
      if (a > b) end.setDate(end.getDate() + 1);
      end.setHours(Math.floor(b / 60), b % 60, 0, 0);
      candidates.add(start.getTime()); candidates.add(end.getTime());
    }
  }
  for (const timestamp of [...candidates].sort((a, b) => a - b)) {
    if (timestamp > now.getTime() && isFocusTime(settings, new Date(timestamp - 1)) !== isFocusTime(settings, new Date(timestamp))) return new Date(timestamp);
  }
  return null;
}

export function focusGoals(focus) {
  return focus.split('\n').map(line => line.trim()).filter(Boolean).slice(0, 3);
}

// Counts will use this focus-day key when the exception milestone is added.
export function focusDayKey(date = new Date(), resetHour = 4) {
  const day = new Date(date);
  if (day.getHours() < resetHour) day.setDate(day.getDate() - 1);
  return `${day.getFullYear()}${String(day.getMonth() + 1).padStart(2, '0')}${String(day.getDate()).padStart(2, '0')}`;
}

export function weakensProtection(before, after) {
  if (before.domains.some(domain => !after.domains.some(next => domainMatches(domain, next)))) return true;
  // Compare a normal calendar week; this also handles overlapping and overnight windows.
  const date = new Date(2026, 0, 4, 0, 0, 0);
  for (let i = 0; i < 7 * 1440; i++) {
    if (isFocusTime(before, date) && !isFocusTime(after, date)) return true;
    date.setMinutes(date.getMinutes() + 1);
  }
  return false;
}

export function makeRules(settings, extensionOrigin, now = new Date()) {
  if (!settings.domains.length || !isFocusTime(settings, now)) return [];
  return [{
    id: 1, priority: 1,
    action: { type: 'redirect', redirect: { regexSubstitution: `${extensionOrigin}/blocked.html#\\1` } },
    condition: { regexFilter: '^(https?://.*)$', requestDomains: settings.domains, resourceTypes: ['main_frame'] },
  }];
}
