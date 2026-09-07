import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DEFAULT_SETTINGS, validateSettings, normalizeDomain, domainMatches, scheduleActive, isFocusTime, shouldBlock, nextTransition, focusDayKey, weakensProtection, makeRules, focusGoals } from '../extension/core.js';

const settings = validateSettings(DEFAULT_SETTINGS);
const local = value => new Date(value);
const window = (days, start, end) => ({ id: 'test', name: 'Test', days, start, end });

test('defaults keep weekdays and weekends independently editable', () => {
  const custom = { ...settings, schedules: [window([1,2,3,4,5], '04:00', '20:00'), window([0,6], '10:00', '12:00')] };
  assert.equal(isFocusTime(custom, local('2026-09-07T04:00:00')), true);
  assert.equal(isFocusTime(custom, local('2026-09-07T20:00:00')), false);
  assert.equal(isFocusTime(custom, local('2026-09-12T09:59:59')), false);
  assert.equal(isFocusTime(custom, local('2026-09-12T10:00:00')), true);
});
test('overnight windows follow their start day across the week boundary', () => {
  const rule = window([6], '22:00', '02:00');
  assert.equal(scheduleActive(rule, local('2026-09-12T22:00:00')), true);
  assert.equal(scheduleActive(rule, local('2026-09-13T01:59:59')), true);
  assert.equal(scheduleActive(rule, local('2026-09-13T02:00:00')), false);
  assert.equal(scheduleActive(rule, local('2026-09-12T01:00:00')), false);
});
test('overlaps do not report a false end-of-block transition', () => {
  const custom = { ...settings, schedules: [window([1], '04:00', '12:00'), window([1], '10:00', '20:00')] };
  assert.equal(nextTransition(custom, local('2026-09-07T05:00:00')).getTime(), local('2026-09-07T20:00:00').getTime());
  assert.equal(nextTransition(custom, local('2026-09-07T20:00:00')).getTime(), local('2026-09-14T04:00:00').getTime());
});
test('spring-forward and fall-back transitions use wall-clock dates', () => {
  assert.equal(nextTransition(settings, local('2026-03-08T01:59:00')).getTime(), local('2026-03-08T04:00:00').getTime());
  assert.equal(nextTransition(settings, local('2026-11-01T00:59:00')).getTime(), local('2026-11-01T04:00:00').getTime());
});
test('focus day rolls at 4am, including month/year and DST changes', () => {
  assert.equal(focusDayKey(local('2026-01-01T03:59:59')), '20251231');
  assert.equal(focusDayKey(local('2026-01-01T04:00:00')), '20260101');
  assert.equal(focusDayKey(local('2026-03-08T03:30:00')), '20260307');
});
test('domains match exact hosts and subdomains, never lookalikes or URL text', () => {
  assert.equal(normalizeDomain('YouTube.COM.'), 'youtube.com');
  assert.equal(normalizeDomain('bücher.de'), 'xn--bcher-kva.de');
  for (const invalid of ['com', 'https://youtube.com', '*.youtube.com', 'youtube.com/watch', 'youtube.com?x=1', 'foo..com']) assert.throws(() => normalizeDomain(invalid));
  assert.equal(domainMatches('m.youtube.com', 'youtube.com'), true);
  assert.equal(domainMatches('notyoutube.com', 'youtube.com'), false);
  assert.equal(domainMatches('youtube.com.evil.test', 'youtube.com'), false);
  const now = local('2026-09-07T12:00:00');
  assert.equal(shouldBlock('https://example.com/?url=youtube.com', settings, now), false);
  assert.equal(shouldBlock('https://m.youtube.com/watch?v=abc', settings, now), true);
  assert.equal(shouldBlock('chrome-extension://id/options.html', settings, now), false);
  assert.equal(shouldBlock('https://youtube.com/', settings, local('2026-09-07T23:00:00')), false);
});
test('invalid and empty configuration is handled explicitly', () => {
  assert.throws(() => validateSettings({ ...settings, schedules: [window([], '04:00', '20:00')] }));
  assert.throws(() => validateSettings({ ...settings, schedules: [window([1], '04:00', '04:00')] }));
  assert.throws(() => validateSettings({ ...settings, schedules: [window([1], '24:00', '20:00')] }));
  assert.equal(nextTransition({ ...settings, schedules: [] }), null);
  assert.equal(isFocusTime({ ...settings, schedules: [] }), false);
  assert.deepEqual(focusGoals(' First\n\nSecond\nThird\nFourth '), ['First', 'Second', 'Third']);
});
test('weakening detects removed domains and time, without penalizing expanded coverage', () => {
  assert.equal(weakensProtection(settings, { ...settings, domains: ['youtube.com'] }), true);
  assert.equal(weakensProtection(settings, { ...settings, domains: [...settings.domains, 'example.com'] }), false);
  assert.equal(weakensProtection(settings, { ...settings, schedules: [window([1,2,3,4,5], '04:00', '20:00')] }), true);
  const broad = { ...settings, schedules: [window([0,1,2,3,4,5,6], '03:00', '21:00')] };
  assert.equal(weakensProtection(settings, broad), false);
  assert.equal(weakensProtection({ ...settings, domains: ['news.example.com'] }, { ...settings, domains: ['example.com'] }), false);
});
test('DNR redirects locally and filters documents only', () => {
  const rules = makeRules(settings, 'chrome-extension://unrot', local('2026-09-07T12:00:00'));
  assert.deepEqual(rules[0].condition.resourceTypes, ['main_frame']);
  assert.equal(rules[0].action.redirect.regexSubstitution, 'chrome-extension://unrot/blocked.html#\\1');
  assert.deepEqual(makeRules(settings, 'chrome-extension://unrot', local('2026-09-07T23:00:00')), []);
});
test('manifest has no page injection or outbound networking', () => {
  const manifest = JSON.parse(readFileSync(new URL('../extension/manifest.json', import.meta.url)));
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.content_scripts, undefined);
  assert.match(manifest.content_security_policy.extension_pages, /connect-src 'none'/);
  assert.equal(manifest.permissions.includes('history'), false);
  assert.equal(manifest.permissions.includes('webRequestBlocking'), false);
});
