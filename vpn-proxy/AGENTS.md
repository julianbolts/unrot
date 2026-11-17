# Project instructions

This effort lives in `vpn-proxy/`.

Read `system-design/spec.md` and `system-design/decisions.md` before implementation. User answers override proposed defaults. Do not silently settle unanswered product questions.

Use native mitmproxy with a long-lived Python addon. Keep the small service list/schedule inline, exception state in memory, one running process. No database, container runtime, separate DNS filter, or policy microservice. Do not recreate earlier infrastructure or archives.

Use localhost ports 10001 for the proxy and 10002 for the local controls if needed; use the same values throughout documentation/configuration. Leave macOS DNS and Chrome Secure DNS settings unchanged. Proxy settings and certificate trust need explicit installation steps with exact restore/removal instructions; do not modify them as a side effect of normal tests.

No automatic commits. Keep certificate private keys/tokens/runtime files gitignored. Do not print them in chat or logs. Set your working directory to this project before running commands.

Initial blocking scope: exactly the bare `youtube.com` homepage (empty path or `/`). Do not block www, other paths, video playback, APIs, or related domains. Parse URLs with a URL object; match hostname and root path, ignoring query strings. Use an extensible inline domain/path list and derive selective TLS interception from it. HTTPS interception is required to inspect paths.

Approved timing: per-day editable schedule, initially Mon–Fri 08:00–17:00, Mac local timezone with America/New_York fallback. Reset three exceptions at each scheduled block. Access lasts 15 minutes, then 25 minutes must elapse before another grant; both durations configurable. Recharge does not refill the three-pass quota.

Certificate generation is authorized; installing trust is user-performed. Do not run security add-trusted-cert or change Keychain trust on the user’s behalf. The README must document CA generation, manual trust, fingerprint verification, and removal. Reuse `.runtime/mitmproxy/` as mitmproxy confdir.

Development startup: manual start/stop only. Do not install or run a launchctl/launchd job during development. Option B automatic startup remains deferred until separately activated by the user. Normal start/stop/test commands must not change macOS proxy, DNS or certificate trust settings. Document manual routing setup and offline recovery in RUNBOOK.md.

The block landing page lives on an isolated loopback origin, not the intercepted website origin. Use the user-provided poster image and a localStorage todo list. Unfinished tasks do not expire. Completed tasks are hidden behind a muted accessible disclosure control; retain only the 15 most recently completed, evicting the oldest completion when another is added. No database or server-side todo persistence.
