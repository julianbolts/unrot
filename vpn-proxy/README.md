# VPN Proxy

Native mitmproxy plus a long-lived Python addon, targeting Chrome on macOS. No container, database, separate DNS resolver or policy service. Proxy port 10001; local landing page port 10002. Development uses manual start/stop only; no launchctl job is installed or run.

Parse URLs into components. Block `youtube.com` and all its subdomains at every path (`/*`), regardless of query string. The `*.youtube.com` rule includes the apex, `www`, `m`, `music` and nested subdomains, sharing one exception allowance and recharge. Watch pages, Shorts, search and API/media paths on these hosts are included. Keep rules in a small extensible list so later domains use the same handler and selective-interception configuration.

Initial schedule: Mon–Fri 08:00–17:00 in the Mac's local timezone, falling back to America/New_York. Three exceptions per scheduled block; each grants 15 minutes, followed by 25 minutes before another can be requested. Schedule/durations are editable config variables. Exception state is in memory and resets on process restart.

Requirements: [system-design/spec.md](system-design/spec.md). **Browsing problems: [RUNBOOK.md](RUNBOOK.md).** Remaining choices: [system-design/decisions.md](system-design/decisions.md).

## Install and verify

Use [uv](https://docs.astral.sh/uv/getting-started/installation/) with a project-local environment. The tested runtime is Python 3.13.7; dependencies are pinned in `requirements.lock`. Run the commands below from `vpn-proxy/` in your checkout. The TLS tests use the existing project CA. On a fresh checkout, generate it using the next section before running pytest; tests do not require installing trust.

```bash
uv venv --python 3.13.7 .venv
uv pip sync --python .venv/bin/python requirements.lock
.venv/bin/python -m pytest
node --test web/tests/todos.test.mjs
```

The optional `web/tests/browser.cjs` suite requires Playwright and Chrome. Run `node web/tests/browser.cjs` with Playwright available on Node’s module path. It uses a disposable browser profile and a loopback fixture, checks task persistence/eviction and page controls, and writes ignored screenshots under `.runtime/screenshots/`. It does not enable system proxy settings.

Python is downloaded by uv if needed. Node is only needed for frontend tests; serving the page requires no Node process or frontend build. The runtime uses mitmproxy, aiohttp for loopback controls, and tzlocal for named local timezones. All run in one Python process.

Edit `config.py` for schedule, rules and access/recharge durations, then restart manually. The rule blocks every path across `youtube.com` and `*.youtube.com`, including `/watch`, `/shorts`, `/results` and API/media paths. One exception permits all those paths and hosts until access expires. Path `/*` means all paths; an exact path such as `/` still limits a rule to that path. Other domains, such as `googlevideo.com` and `youtube-nocookie.com`, remain outside this rule. TLS interception covers matching hosts so paths can be inspected; CONNECT/SNI mismatches remain opaque tunnels. Cached pages, client-side navigation and already buffered media may avoid new requests or continue briefly; this is not device-wide VPN enforcement.

## Generate the local certificate authority

Run once from `vpn-proxy/` in your checkout:

```bash
python3 scripts/generate-ca.py
```

The script uses macOS OpenSSL, creates a three-year RSA/SHA-256 CA, verifies its self-signature and matching key, and refuses to overwrite an existing CA. It does not start a proxy, install trust, or change networking. Reuse the existing CA across restarts and additional configured domains.

Generated files under `.runtime/mitmproxy/`:

| File | Purpose |
|---|---|
| `mitmproxy-ca-cert.pem` | Public CA certificate to import/trust |
| `mitmproxy-ca-cert.cer` | Same public certificate, convenient for Keychain import |
| `mitmproxy-ca.pem` | Private signing key plus certificate; never import/share this bundle |

Runtime directories have mode 0700 and files 0600; all are gitignored. The startup script configures the proxy with `--set confdir=<project-directory>/.runtime/mitmproxy`. Otherwise mitmproxy can generate a different CA in its default directory. This follows mitmproxy's documented [custom CA format](https://docs.mitmproxy.org/stable/concepts/certificates/#using-a-custom-certificate-authority).

Inspect the public certificate before trusting it:

```bash
openssl x509 -in .runtime/mitmproxy/mitmproxy-ca-cert.pem -noout -subject -dates -fingerprint -sha256
```

The expected common name is `Unrot VPN Proxy Local CA`. Record the SHA-256 fingerprint printed for your local certificate and compare it with the certificate in Keychain Access before granting trust. If you regenerate the CA, remove trust for the old certificate and verify the new fingerprint before trusting the replacement.

## Add and trust it on macOS — user action

Use your **login** keychain and user-level SSL trust. The commands below assume you are in `vpn-proxy/` in your checkout.

GUI route:

1. Open **Keychain Access** using Spotlight. Select the **login** keychain.
2. Choose **File → Import Items** and import the public `.cer` file from the path above.
3. Find **Unrot VPN Proxy Local CA**, open it, and compare its SHA-256 fingerprint with the recorded value.
4. Expand **Trust**, set **Secure Sockets Layer (SSL)** to **Always Trust**, and leave unrelated trust policies at their defaults.
5. Close the window and authenticate when macOS asks. Quit/reopen Chrome if it still uses cached trust decisions.

Apple documents the certificate [trust controls](https://support.apple.com/guide/keychain-access/change-the-trust-settings-of-a-certificate-kyca11871/mac). Alternatively, this command performs the user-level import and SSL trust in one step; run it yourself instead of the GUI steps:

```bash
security add-trusted-cert -r trustRoot -p ssl \
  -k "$HOME/Library/Keychains/login.keychain-db" \
  .runtime/mitmproxy/mitmproxy-ca-cert.pem
```

macOS may require authentication. Do not use `sudo` or `-d` for this user-level procedure. Trusting the CA permits certificates it signs for any hostname; the application's rule-derived interception configuration, not the Keychain setting, must enforce our selected-host scope. The CA alone does not route or capture any traffic.

## Remove trust and the certificate

Restore the previous Mac proxy settings and stop the proxy first, so the browser is not still sent through an interception CA it no longer trusts. The manual process commands do not change or restore Mac network settings; use the runbook.

In **Keychain Access → login → Certificates**, find the CA, verify its fingerprint, and delete only **Unrot VPN Proxy Local CA**. Authenticate if requested. Do not delete the keychain or unrelated certificates.

Alternatively, while the public certificate file still exists, run:

```bash
VPN_PROXY_CA_CERT=.runtime/mitmproxy/mitmproxy-ca-cert.pem
VPN_PROXY_CA_SHA256="$(openssl x509 -in "$VPN_PROXY_CA_CERT" -noout -fingerprint -sha256 | cut -d= -f2 | tr -d ':')"
security remove-trusted-cert "$VPN_PROXY_CA_CERT"
security delete-certificate -Z "$VPN_PROXY_CA_SHA256" -t "$HOME/Library/Keychains/login.keychain-db"
```

These commands remove this certificate's user trust and login-keychain entry. If you previously imported it into another keychain, remove that matching copy there as well. Keep the public certificate until removal is complete so you can identify the exact certificate. Restart Chrome afterward. For permanent removal, then delete this project's private `.runtime/mitmproxy/` directory; do not delete another application's mitmproxy CA directory.

## Manual development startup

Automatic login startup is deferred. Do not install or load a launchctl job during development.

After installing the project dependencies, manage the process from the project folder:

```bash
.venv/bin/python scripts/proxy.py start
.venv/bin/python scripts/proxy.py status
.venv/bin/python scripts/proxy.py stop
```

Start runs the proxy in the background and checks readiness. Closing the terminal does not stop it. A crash or reboot does; start it manually again. `restart` deliberately clears in-memory exceptions and briefly interrupts proxied traffic. Browser todos persist separately.

These commands do not modify Mac proxies, DNS or certificate trust. Before routing your browser, record the current settings for the active network service, including server, port, authentication, exclusions and enabled switches. Use **System Settings → Network → active connection → Details → Proxies**. After successful startup, set both **Web Proxy (HTTP)** and **Secure Web Proxy (HTTPS)** to server `127.0.0.1`, port `10001`. Keep DNS and Chrome Secure DNS unchanged. Fully quit/reopen Chrome to avoid existing direct connections.

Restore the original settings before stopping the process. For an originally unproxied home network, disable those two switches. If the proxy crashes, the same restoration works offline. See [RUNBOOK.md](RUNBOOK.md) for quick recovery. System proxy routing affects all participating web traffic; unrelated sites can also fail while the proxy is down.

## Focus page and tasks

Open **http://127.0.0.1:10002/**. Blocked document requests redirect to this isolated local origin, carrying the rule id and the blocked URL (`?rule=…&url=…`). A muted **Retry** link next to the exception button reopens the blocked URL, for example once the focus window ends, and a granted exception returns you to it. The dark page pairs the supplied poster with focus status, temporary access controls and a local todo list.

Unfinished tasks stay visible. Completing a task moves it into the muted **Completed** list. Only the 15 most recently completed tasks are retained; the oldest completion is removed when a sixteenth is added. Reopening a task restores it to the unfinished list. There is no time-based expiry for unfinished tasks.

Tasks persist in this browser/profile's localStorage, including across proxy restarts. They are not synced to another browser; clearing site data or ending a private session may remove them. Use the exact same portal address: `localhost` and `127.0.0.1` have separate browser storage.

## Verification limits

Backend tests exercise policy boundaries, CSRF checks and actual loopback CONNECT/TLS with the project CA, including passthrough for unrelated or mismatched hostnames. Browser tests exercise the page against a local API fixture. These checks do not substitute for a manual Chrome browsing pilot with the real network and Secure DNS enabled. Real-upstream streaming/latency has not been benchmarked. Actual laptop suspend/resume and screen-reader use remain manual checks; clock boundary/suspend behavior is covered deterministically in policy tests.
