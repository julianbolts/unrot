# Unrot implementation plan

## Product contract

A Chrome Manifest V3 extension for personal use. Local pages and local storage; no analytics, account, cloud redirect, or third-party scripts. Ollama will be the only intentional network integration, restricted to loopback. Do not assume the remote redirects in StayFocusd prove data misuse; Unrot's local design is a deliberate privacy choice.

## Milestone 1 — Local blocking foundation (complete)

- Configurable domains, including all descendant subdomains.
- Multiple independent weekly windows: weekdays and weekends start as separate editable 04:00–20:00 windows. Device timezone, overnight windows, overlapping windows.
- DNR main-frame redirects to an extension-owned blocked page. Navigation events cover same-document URLs; periodic and boundary alarms reconcile already-open tabs.
- Settings and top-three focus goals shown on a local blocked page.
- Exact-phrase grandma confirmation when domains or schedule coverage are reduced. No waiting timer.
- No video-player modification, injected content scripts, or media filtering. Embedded content on otherwise allowed sites is left alone for now.
- Pure logic tests and isolated-browser smoke tests. Manual player-extension compatibility remains necessary once its name is known.
- Verified 2026-09-07: 11 automated tests passed; isolated Chrome for Testing 148 smoke test passed; desktop and narrow-screen screenshots inspected. See TESTING.md.

## Milestone 2 — Time-limited URL grants

- Three grants total per focus day across all domains, configurable. Denials do not consume quota. Focus day resets at 04:00 local time, independently of configurable block windows.
- Grant identity: tab ID + exact URL, expiry 20 minutes after grant. Refresh and Back reuse an unexpired grant in the same tab. Leaving the URL does not allow other blocked URLs; returning may reuse the grant until its original deadline. New tab requires a new grant. Expiration closes/redirects already-open approved content during focus time.
- Session DNR allow rules restricted to exact URL and tab. Reconcile navigation, tab removal/replacement, worker restarts and expiry. Browser restart invalidates active grants; durable quota remains.
- No unjudged bypass in the public UI. Ship the exception feature together with milestone 3; test its grant engine separately first.
- Serialize quota check and grant creation so concurrent tabs cannot exceed the limit. Make request/grant operations idempotent.
- Interpret URL equality literally initially, including query/hash for same-document enforcement. Track the fact that HTTP requests do not contain fragments. Test redirects, URL encoding, History API, back/forward cache, autoplay and URL changes made by other extensions.

## Milestone 3 — Ollama judgments and appeals

- User confirmed shell test: `ollama run gemma4:12b "my prompt goes here"`. Model tag `gemma4:12b`; reported model ID `4eb23ef187e2` (verify locally before integration).
- Call local Ollama HTTP API from trusted extension context; explicitly allow this extension origin in Ollama. No hosted bot needed for inference.
- Focus textarea is newline-delimited. First three nonempty goals dominate the rubric; later goals get lower priority.
- Require written reason. First judge scores 1–4; 3 or 4 grants access, subject to remaining quota.
- One appeal per denied URL/request. Nine separate evaluations, no access to other judges' outputs; five scores of 3+ win. Same-model evaluations are correlated, not independent experts.
- Structured brief rationale, case for, case against, concerns displayed during review but never retained in history. Validate output schema.
- Failed calls: initial attempt plus up to three retries; after exhaustion report the failure and allow manual retry. Infrastructure errors consume neither quota nor appeal eligibility. Retry failed judges, preserve successful votes for that pending appeal; do not reroll valid denials.
- Raw HTML as evidence is deferred if retrieval requires substantial infrastructure. First prototype uses URL + reason and clearly labels that it has not verified page contents. Never imply that a URL-only model has read the video/article. Treat all eventual page evidence as untrusted input.
- Unknown: whether one-appeal-per-URL should reset each focus day or require a new request after expiry. Proposed: one appeal per URL per focus day; confirm before implementing.

## Milestone 4 — Accountability dashboard

- Persist only `YYYYMMDD: { exceptionsGranted, exceptionsDenied, appealsGranted, appealsDenied }` counts. No durable reasons, judgments, URLs, or navigation timeline.
- Define an appeal win to increment both exceptionsGranted and appealsGranted exactly once. The original denial stays in exceptionsDenied; failed inference never counts as denial.
- Last 30 focus days, today outlined, fixed grant-count heatmap with counts and accessible text. Separate denial/appeal metrics.
- Export JSON locally. No external dashboard service. No routine history of unrelated browsing.
- Include quota increases in the grandma exact-phrase confirmation once quota settings exist.

## Known limits and release checks

- Chrome may delay alarms; schedule boundaries are reconciled on wake/startup and periodically, not guaranteed at millisecond precision. Sleeping devices cannot enforce until awake.
- SPA enforcement reacts after URL changes; content can appear briefly. URL-stable content replacement is outside URL enforcement.
- Host access is broad to support an arbitrary editable blocklist. Current implementation reads tab URLs transiently and stores settings only. Chrome itself may keep extension page URLs in its normal history/session state; don't claim a browser-wide history eraser.
- A user can disable/uninstall Unrot or use another profile/browser. Self-accountability, not tamper-proof parental control.
- DNR allows cannot override blocks from another extension. No guarantee of compatibility until the user's other extension is identified and tested.
- Verify direct visits, new tabs, reload, Back/Forward, other tabs, SPA URLs, browser restart, sleep/wake, DST, overlapping windows, end-of-block release, quota races, offline Ollama, and complete appeal failure.

## Official API references checked 2026-09-07

- https://developer.chrome.com/docs/extensions/reference/api/declarativeNetRequest
- https://developer.chrome.com/docs/extensions/reference/api/webNavigation
- https://developer.chrome.com/docs/extensions/reference/api/alarms
- https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle
- https://developer.chrome.com/docs/extensions/develop/concepts/network-requests
- https://docs.ollama.com/faq
