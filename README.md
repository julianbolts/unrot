# Unrot

Unrot helps you claw back your productive hours and stop doom scrolling endlessly. Private Chrome website blocking with flexible weekly schedules. 

No build steps or dependencies. Simple javascript/css/html so you can see vet what it does without a developer setup.

No data collection or storing of browser history.

## Load locally

1. Open `chrome://extensions` in Chrome 120 or later.
2. Enable **Developer mode**.
3. Click **Load unpacked** and select the `extension` folder in this project (not the project root).
4. Pin Unrot. Click its toolbar icon to open settings.
5. Set domains and separate weekday/weekend windows, then **Save boundaries**.

Defaults block YouTube (including youtu.be), Instagram, Reddit and TikTok, every day 04:00–20:00 in your device timezone. Already-open matching tabs are redirected during focus hours. Save any work in those tabs before loading. Turn off StayFocusd while evaluating Unrot so its rules do not mask these results.

After editing extension code, reload its card in `chrome://extensions` and reopen settings/blocked pages.

The settings, blocked page, and confirmation dialog follow your device's light/dark appearance automatically, including changes made while a page is open. Light mode uses warm paper and forest green; dark mode uses deep evergreen, sage, and warm off-white. For CSS-only updates, refresh the open extension page to load the new stylesheet; saved windows are unaffected.

## Current scope

Version 0.1 implements domain blocking, arbitrary weekly windows, a local blocked page, top-three focus goals, and exact-phrase confirmation for weakening boundaries. It supports overnight and overlapping windows. It does not yet grant exceptions, call Ollama, count grants, or show a history dashboard. See [PLAN.md](PLAN.md).

No page overlays, content scripts, player changes, or subresource blocks. Embedded videos on other allowed sites remain available. Other player extensions still need a real compatibility test.

## Privacy and permissions

- `storage`: settings in `chrome.storage.local`, restricted to trusted extension contexts. No Chrome sync.
- `declarativeNetRequestWithHostAccess` + HTTP/HTTPS host access: redirect configurable blocked domains. Broad host access supports arbitrary user-entered domains; it is not permission to track them.
- `webNavigation`: recheck top-level URLs when a page changes URL without a full load.
- `alarms`: schedule boundaries, startup/wake recovery and a one-minute reconciliation timer.
- No analytics, external images/fonts/scripts, accounts, remote redirects, or network calls. The current content security policy disables outgoing connections. A later Ollama milestone will add loopback-only access.

The blocked destination is transiently included in the local blocked page's fragment so it can be displayed/reopened. Unrot does not save a browsing log; Chrome can still retain URLs in its own history/session state. The extension will not prevent its own removal or changes to the system clock.

## Verification

Run `npm test` for schedule, domain, privacy-boundary and worker-integration tests. Browser smoke-test instructions and results are in `TESTING.md`.
