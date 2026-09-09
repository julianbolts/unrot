# Unrot

Unrot helps you claw back your productive hours and stop doom scrolling endlessly. Private Chrome website blocking with flexible weekly schedules. 

No build steps or dependencies. Simple javascript/css/html so you can see vet what it does without a developer setup.

No data collection or storing of browser history.

<figure>
  <img src="assets/unrot-block-page-screenshot.png" alt="Example: Blocking youtube.com page">
  <figcaption align="center">Blocking youtube.com</figcaption>
</figure>

## Load locally

1. Open `chrome://extensions` in Chrome 120 or later.
2. Enable **Developer mode**.
3. Click **Load unpacked** and select the `extension` folder in this project (not the project root).
4. Pin Unrot. Click its toolbar icon to open settings (or _Extension options_ from Chrome extensions page).
5. Set domains to block, change/edit the time windows, declare what you're focusing on. When done, click **Save boundaries**.

Defaults block common distractors like YouTube (including youtu.be), Instagram, Reddit, TikTok, during working hours and during bedtime hours, in your device timezone. Matching tabs are covered during focus hours while the original URL, history, and page state stay intact.


<figure>
  <img src="assets/unrot-settings-page-screenshot.png.png" alt="Settings page">
  <figcaption align="center">Settings page</figcaption>
</figure>


If modifying the code, simply reload its card in `chrome://extensions` and reopen settings/blocked pages.

## Current scope

Version 0.1 implements domain blocking, arbitrary weekly windows, a local blocked page, top-three focus goals, and exact-phrase confirmation for weakening boundaries. It supports overnight and overlapping windows. It does not yet grant exceptions, call Ollama, count grants, or show a history dashboard. See [PLAN.md](PLAN.md).

Blocking masks the top-level page; the underlying site still loads and runs, including any media. Unrot does not change players or block subresources. Embedded videos on other allowed sites remain available. Other player extensions still need a real compatibility test.

## Privacy and permissions

- `storage`: settings in `chrome.storage.local`, restricted to trusted extension contexts. No Chrome sync.
- `scripting` + HTTP/HTTPS host access: insert the overlay into already-open tabs. A top-level content script handles new documents. Broad host access supports arbitrary user-entered domains; it is not permission to track them.
- `declarativeNetRequestWithHostAccess`: retained only to remove old redirect rules when upgrading. Unrot no longer creates network blocking or redirect rules.
- `webNavigation`: recheck top-level URLs when a page changes URL without a full load.
- `alarms`: schedule boundaries, startup/wake recovery and a one-minute reconciliation timer.
- No analytics, external images/fonts/scripts, accounts, remote redirects, or network calls. The current content security policy disables outgoing connections. A later Ollama milestone will add loopback-only access.

The blocked destination is transiently included in the local blocked page's fragment so it can be displayed. Unrot does not save a browsing log; Chrome can still retain URLs in its own history/session state. The extension will not prevent its own removal or changes to the system clock. Ending a focus block removes the overlay automatically. Disabling the extension preserves the website tab; if a mask remains, refresh the page to clear it.

## Verification

Run `npm test` for schedule, domain, privacy-boundary and worker-integration tests. Browser smoke-test instructions and results are in `TESTING.md`.
