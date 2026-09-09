# Unrot 0.1 verification

Verified on 2026-09-07. This is the local-blocking milestone; exception grants, Ollama and counts are not yet implemented.

## Overlay blocking — 2026-09-09

The current implementation masks the original document with a full-screen extension iframe. The redirect results below are historical.

- `npm test`: 10 tests pass, covering schedules, domain matching, manifest constraints, migration cleanup of legacy redirect rules, overlay state messages, release without parent navigation, and restricted settings mutations. Three old schedule expectations were aligned with the current defaults; production schedules were unchanged.
- `tests/browser-smoke.mjs`: passes in a disposable Chrome for Testing profile with local fixture domains. Existing and fresh tabs retain their website URL; blocking preserves browser history and unsaved form data. The iframe fills the viewport with a 5px inset at desktop and 390px widths, and the opaque border and iframe theme follow live device preference changes. A transformed page root, conflicting page iframe styles, and restrictive `frame-src 'none'` / `style-src 'none'` policies do not alter the overlay.
- Actual disable/re-enable through `chrome://extensions` preserves the original website tab and unsaved input. Cleanup removes the mask and restores page interaction; re-enabling covers the existing tab once. Refresh is the fallback if Chrome leaves injected DOM behind.
- SPA URL changes update the iframe destination. Reload reapplies the mask, settings links open the extension options, allowed-site subresources still run, and relaxing boundaries removes masks automatically.
- Screenshots `test-results/overlay-light.png` and `overlay-dark.png` show the full overlay with its 5px edge. Both screenshots were visually inspected.

## Existing-installation upgrade — 2026-09-09

`tests/browser-upgrade.mjs` reproduced enabling an existing unpacked installation after changing its manifest on disk. Chrome retained the old manifest, leaving `chrome.scripting` unavailable. Clicking the card’s developer-mode reload arrow loaded the new manifest and restored blocking without reinstalling. Saved schedules/goals, the original website tab, and unsaved form input all survived.

The worker now checks API availability, emits one actionable reload notice per worker lifetime, and displays an `!` badge plus a settings-page notice. It continues servicing settings and existing content scripts. It avoids injecting into allowed tabs without a content script. `npm test` passes 11 tests, including repeated reconciliation/navigation without scripting and recovery when the API becomes available.

Run the upgrade test with the same `PLAYWRIGHT_PATH` and `CHROMIUM_PATH` variables as the browser smoke test. It uses a temporary extension copy and disposable profile; it does not alter the installed extension or normal browser profile.

## Automated checks

`npm test` — 11 tests passed on Node 26.7.0 with America/New_York timezone.

Coverage:

- Independent weekday/weekend windows and exact start/end boundaries.
- Overnight windows across a week boundary; overlapping windows without false break times.
- 04:00 scheduling across spring/fall DST changes; the 04:00 focus-day helper across year/month boundaries.
- Domain/subdomain matching, lookalikes, IDN normalization, invalid input, empty configuration.
- Weakened protection detection for time windows and domains.
- Local DNR document-only rules and manifest privacy constraints.
- Mocked worker integration: already-open tabs, History API URL changes, forbidden mutations, blocked retries, allowed retries after release, and settings-only storage.

## Real-browser smoke test

`tests/browser-smoke.mjs` ran with bundled Playwright and existing Chrome for Testing 148.0.7778.96. It created and removed a temporary profile and used a loopback HTTP server with synthetic .test domains. It did not modify the normal Chrome profile or install into the user's browser.

To rerun with Playwright available:

```sh
node tests/browser-smoke.mjs
```

If using an external runtime, set `PLAYWRIGHT_PATH` to the Playwright package directory. Optionally set `CHROMIUM_PATH` to the Chrome for Testing executable. The test requires permission to listen on loopback and launch a browser. Standard Chrome releases may restrict extension-loading command-line flags; use Chromium or Chrome for Testing.

Passed:

- Manifest V3 loads successfully; service worker and settings page communicate.
- Enabling focus redirects an already-open blocked tab to `chrome-extension://…/blocked.html`.
- A fresh blocked navigation redirects before the HTTP server receives its document request.
- Original query parameters survive the local redirect.
- Top three goals render; no continue action is available while blocked; blocked page refresh works.
- An allowed page loads JavaScript hosted on a blocked domain normally.
- Grandma confirmation rejects the wrong phrase and accepts the exact sentence.
- Relaxing the block releases rules; the local continue action can reopen the original URL.
- Only settings are persisted in extension local storage.
- No uncaught settings-page errors; 390px layout has no horizontal overflow.

Screenshots generated in ignored `test-results/`: settings, blocked screen, confirmation, narrow settings. Settings and blocked screenshots visually inspected.

## Theme verification — 2026-09-07

An isolated Chrome for Testing profile verified live light → dark → light switching without reloading, native dark time inputs, unchanged saved settings, and no horizontal overflow at 390px. Settings, blocked page and grandma dialog screenshots were visually inspected. Measured dark-theme foreground/background text pairs exceeded 4.5:1 contrast (lowest tested pair: secondary text on input surfaces, 6.86:1). No blocking logic or saved settings were changed by the theme update.

Screenshots: `test-results/theme-dark-settings.png`, `theme-dark-blocked.png`, `theme-dark-grandma.png`, `theme-dark-mobile.png`, and `theme-light-settings.png`.

## Screenshot refresh — 2026-09-08

Run `node tests/capture-screenshots.mjs` with Playwright available (or set `PLAYWRIGHT_PATH` and `CHROMIUM_PATH` as above). The script uses a disposable profile and local extension pages; it never changes the user's saved schedules.

The refreshed set contains light/dark settings, schedule sections, blocked pages, confirmation dialogs, narrow settings, and 1920px-wide settings/blocked pages showing both bamboo clusters. Original filenames are refreshed as light-theme aliases. Screenshots are viewport captures: full-page captures misrepresent the fixed background below the viewport. Blocked-page captures use demo goals and an all-day schedule in the disposable profile so they are reproducible at any hour.

## Remaining manual checks

- Real YouTube and the user's specific player extension together (extension name is still unknown).
- Long-running sleep/wake and restart behavior in the user's normal Chrome version.
- Exact timing under background throttling. Chrome alarms may be delayed; the app uses boundary alarms plus minute reconciliation and checks current time on navigation.
- Chrome's back/forward cache and prerendering on actual target sites. Same-document URL changes are tested with a mocked navigation event in this milestone, not a real YouTube SPA flow.
- Unrot is not tamper-proof and does not block embedded content on otherwise allowed pages.
