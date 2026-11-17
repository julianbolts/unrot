# Browsing recovery runbook

Keep this file available locally: `vpn-proxy/RUNBOOK.md`. Internet access and a functioning proxy are not required to read it.

**Status:** Option B (automatic per-user launchd startup) is selected. The addon, launch agent and friendly management commands have not been implemented/installed yet. Recovery commands below use built-in macOS tools; launchctl examples apply once the specified agent is installed. Do not assume a missing agent means there is a separate problem.

## Get browsing working again

1. Stop automatic restarts for this agent, if installed:

   ```bash
   launchctl disable "gui/$(id -u)/com.unrot.vpn-proxy"
   launchctl bootout "gui/$(id -u)/com.unrot.vpn-proxy"
   ```

   These target only this user's VPN Proxy agent. A missing-service error from `bootout` is expected if it is already unloaded/not installed. Disabling it prevents the agent from coming back and reapplying proxy settings. Killing mitmdump alone is insufficient: launchd may restart it.

2. Open **System Settings → Network → your active connection → Details → Proxies**. The active service might be Wi-Fi or Ethernet; check the connection you are actually using.
3. Restore the proxy values recorded before installation. For a home connection that previously had no proxies, turn off **Web Proxy (HTTP)** and **Secure Web Proxy (HTTPS)** if they point to `127.0.0.1:10001`, then save/apply. Do not change a work/VPN proxy you did not configure for this project. The current design does not install a PAC URL or SOCKS proxy.
4. Retry an unrelated website, then YouTube. Fully quit/reopen Chrome if old connections or errors persist.

Certificate trust can remain installed during a temporary bypass. A trusted CA by itself does not route traffic. Do not change DNS, Chrome Secure DNS or your router to recover from this proxy outage.

### Terminal alternative for network settings

Find the network service and inspect before changing it:

```bash
networksetup -listallnetworkservices
VPN_PROXY_SERVICE="Wi-Fi"  # Replace with the active service name above.
networksetup -getwebproxy "$VPN_PROXY_SERVICE"
networksetup -getsecurewebproxy "$VPN_PROXY_SERVICE"
```

Only if these are this project's localhost:10001 proxies and the service had no proxy before installation:

```bash
sudo networksetup -setwebproxystate "$VPN_PROXY_SERVICE" off
sudo networksetup -setsecurewebproxystate "$VPN_PROXY_SERVICE" off
```

These commands disable the HTTP/HTTPS proxy switches; they do not restore a previous custom proxy. If you had one, restore its saved configuration instead. The future project's `disable`/`restore` command must handle that exact restoration automatically, including when mitmproxy is dead.

If direct browsing still fails after restoration, verify the correct active network service was changed. Test another browser or a different network. The issue may be your connection, VPN or destination; avoid deleting certificates or changing DNS as a first response.

## What different failures look like

| Symptom | Likely cause / next action |
|---|---|
| Many sites show proxy connection errors | Proxy settings are enabled but the listener is down. Use recovery above or inspect launchd/listener status below. |
| Browser waits indefinitely | Process may be hung or network/upstream unavailable. Launchd restarts exited processes, not necessarily hung ones. Restore browsing first; inspect before restarting. |
| Custom focus block page on youtube.com root | Expected during Mon–Fri 08:00–17:00 local time without active access. Use a pass if eligible. |
| Pass unavailable with a countdown | Access has ended and recharge is running. A 09:00 grant gives access until 09:15, with another grant available at 09:40 if quota remains. |
| No passes left | Three have been consumed in the current scheduled block. Recharge does not add another pass. |
| Homepage allows unexpectedly | Check schedule/timezone, active grant and proxy settings. www and non-root paths are intentionally allowed. Restart/reload also resets the quota. Browser caches or client-side navigation may avoid a fresh matching network request. |
| Certificate error on a configured host | Verify the current CA fingerprint, user SSL trust, and mitmproxy confdir; see README. Do not click through or disable upstream TLS verification as a fix. |
| Certificate error on an unrelated HTTPS host | That host should be tunneled unchanged. Disable/restore, then inspect selective-interception configuration and any other proxy/VPN. |
| Works on Wi-Fi, fails on Ethernet | Settings are per network service. Inspect the active service and its saved snapshot. Never blindly copy settings across services. |
| Breaks after reboot/login/wake | Check agent state and listener. Before login the per-user agent is unavailable. On wake it should reevaluate schedules/grants; do not reset DNS. |

## Inspect without changing anything

```bash
launchctl print "gui/$(id -u)/com.unrot.vpn-proxy"
launchctl print-disabled "gui/$(id -u)"
lsof -nP -iTCP:10001 -sTCP:LISTEN
networksetup -getwebproxy "Wi-Fi"
networksetup -getsecurewebproxy "Wi-Fi"
scutil --proxy
```

Replace Wi-Fi when another network service is active. Listener presence proves only that a process bound the port, not that the addon is healthy. The future `status` command must check actual proxy/controls readiness and effective settings.

Once implemented, agent logs belong in `.runtime/logs/` with bounded rotation and no traffic bodies, credentials, cookies or full browsing URLs. Look for startup exceptions, occupied port, missing environment/files, malformed config and permission errors. Do not share the CA private key or raw traffic dumps when reporting a problem.

## Restart or re-enable

For a loaded, enabled job, a deliberate process restart is:

```bash
launchctl kickstart -k "gui/$(id -u)/com.unrot.vpn-proxy"
```

Restart/reload clears in-memory passes, active access and recharge. It briefly interrupts proxied connections. It is not a normal way to allocate an extra pass; it is an accepted technical limitation.

After disabling/unloading, re-enable the installed job with:

```bash
launchctl enable "gui/$(id -u)/com.unrot.vpn-proxy"
launchctl bootstrap "gui/$(id -u)" "$HOME/Library/LaunchAgents/com.unrot.vpn-proxy.plist"
```

Only run this after the agent file exists and the original failure is fixed. If the job is already loaded, use status/restart instead of bootstrap. The implemented startup path must verify addon/controls readiness before applying the recorded network service's settings. Do not simply re-enable Mac proxies against a dead listener. A missing plist or command is expected before implementation; do not improvise an unfiltered mitmdump launch.

## Failure scope and fallback

The selected startup mode does not change traffic routing. The current design sends HTTP/HTTPS browsing through mitmproxy, while only listed hosts are decrypted. Consequently a dead proxy can break unrelated proxied sites as well as every path on youtube.com; a custom block page cannot be served by a dead process. Apps bypassing system proxies can continue normally.

Hostname-selective PAC routing and direct fallback have been discussed but are **not selected or implemented**. Do not assume a failed proxy is bypassed automatically. Changing to PAC requires a separate routing decision and a recovery section for Automatic Proxy Configuration.

## Permanent removal

Disable/unload the job and restore original network-service settings first. Remove only `~/Library/LaunchAgents/com.unrot.vpn-proxy.plist` once the job is unloaded. Follow the README's exact certificate-removal steps if you no longer want local interception. Remove private CA/runtime files only after removing that CA's trust. Keep unrelated launch agents, certificates and network settings intact.

Built-in command syntax was checked against this Mac's `launchctl help` and `networksetup -help`. The agent lifecycle and live recovery flow still require testing once implemented. [Apple launchd reference](https://developer.apple.com/library/archive/documentation/MacOSX/Conceptual/BPSystemStartup/Chapters/CreatingLaunchdJobs.html)
