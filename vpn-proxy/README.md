# VPN Proxy

Native mitmproxy plus a long-lived Python addon, targeting Chrome on macOS. No container, database, separate DNS resolver or policy service. Proxy port 10001; optional local controls port 10002. The application is still being specified; the certificate generator below is implemented.

Parse URLs into components. Initially block the exact hostname `youtube.com` with path empty or `/`, regardless of query string. Other paths and www remain allowed. Keep rules in a small extensible list so later domains use the same handler and selective-interception configuration.

Initial schedule: Mon–Fri 08:00–17:00 in the Mac's local timezone, falling back to America/New_York. Three exceptions per scheduled block; each grants 15 minutes, followed by 25 minutes before another can be requested. Schedule/durations are editable config variables. Exception state is in memory and resets on process restart or addon reload.

Requirements: [system-design/spec.md](system-design/spec.md). **Browsing problems: [RUNBOOK.md](RUNBOOK.md).** Remaining choices: [system-design/decisions.md](system-design/decisions.md).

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

Runtime directories have mode 0700 and files 0600; all are gitignored. Configure the eventual proxy with `--set confdir=<project-directory>/.runtime/mitmproxy`. Otherwise mitmproxy can generate a different CA in its default directory. This follows mitmproxy's documented [custom CA format](https://docs.mitmproxy.org/stable/concepts/certificates/#using-a-custom-certificate-authority).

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

Restore the previous Mac proxy settings and stop the proxy first, so the browser is not still sent through an interception CA it no longer trusts. Startup/restore tooling is not implemented yet.

In **Keychain Access → login → Certificates**, find the CA, verify its fingerprint, and delete only **Unrot VPN Proxy Local CA**. Authenticate if requested. Do not delete the keychain or unrelated certificates.

Alternatively, while the public certificate file still exists, run:

```bash
VPN_PROXY_CA_CERT=.runtime/mitmproxy/mitmproxy-ca-cert.pem
VPN_PROXY_CA_SHA256="$(openssl x509 -in "$VPN_PROXY_CA_CERT" -noout -fingerprint -sha256 | cut -d= -f2 | tr -d ':')"
security remove-trusted-cert "$VPN_PROXY_CA_CERT"
security delete-certificate -Z "$VPN_PROXY_CA_SHA256" -t "$HOME/Library/Keychains/login.keychain-db"
```

These commands remove this certificate's user trust and login-keychain entry. If you previously imported it into another keychain, remove that matching copy there as well. Keep the public certificate until removal is complete so you can identify the exact certificate. Restart Chrome afterward. For permanent removal, then delete this project's private `.runtime/mitmproxy/` directory; do not delete another application's mitmproxy CA directory.

## Automatic startup — Option B selected

Use a per-user launchd agent named `com.unrot.vpn-proxy`, installed in `~/Library/LaunchAgents/com.unrot.vpn-proxy.plist`. Start at login and restart after process exit. The proxy remains running outside focus hours; schedule rules decide when to block. No cron job or daily restart is required.

Implementation must provide explicit install/enable, disable/restore, restart, status and uninstall operations. Disable must first prevent automatic reactivation/unload the job, then restore the original per-network-service proxy settings even if the process or Internet is down. Restart resets in-memory exception state. Readiness must be verified before setting Mac proxies. Existing custom proxy settings must be snapshotted and preserved.

The launch agent and commands are not implemented/installed yet. See [RUNBOOK.md](RUNBOOK.md) for built-in macOS recovery steps, expected failure symptoms and future command behavior. Do not install a launch agent or change settings as a side effect of development tests.
