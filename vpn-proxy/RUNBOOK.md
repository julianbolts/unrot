# Browsing recovery runbook

Keep a local copy of this runbook so you can open it offline.

Development uses **manual start/stop only**. No launch agent is installed or used. Process commands do not change Mac network settings; stopping the process does not switch the browser back to direct access.

## Get browsing working again

1. Open **System Settings → Network → your active connection → Details → Proxies**. Check the connection you actually use: Wi-Fi and Ethernet have separate settings.
2. Restore the settings you recorded before enabling this project. If you previously had no proxies, turn off **Web Proxy (HTTP)** and **Secure Web Proxy (HTTPS)** pointing to `127.0.0.1:10001`, then save/apply. Leave unrelated work/VPN proxy settings intact.
3. Retry an unrelated website. Fully quit/reopen Chrome if stale connections or errors persist.
4. If needed, open `vpn-proxy/` in your checkout and stop the project process:

   ```bash
   .venv/bin/python scripts/proxy.py stop
   ```

Restore routing **before** stopping a working proxy. If it already crashed, restore routing first anyway. No Internet or running proxy is needed to change these settings. Certificate trust can remain during a temporary bypass. Do not change DNS, Chrome Secure DNS or the router.

### Terminal alternative

Find the active network service and inspect its settings:

```bash
networksetup -listallnetworkservices
VPN_PROXY_SERVICE="Wi-Fi"  # Replace with the active service name.
networksetup -getwebproxy "$VPN_PROXY_SERVICE"
networksetup -getsecurewebproxy "$VPN_PROXY_SERVICE"
```

Only when these are this project's localhost:10001 proxies **and the service originally had no proxy**, disable the two switches:

```bash
sudo networksetup -setwebproxystate "$VPN_PROXY_SERVICE" off
sudo networksetup -setsecurewebproxystate "$VPN_PROXY_SERVICE" off
```

These commands do not restore a previous custom proxy. Restore its recorded server/port/authentication settings instead. The current manual-development tools do not snapshot or change network settings for you.

If browsing still fails, confirm the correct network service, then test a different browser or network. The connection, VPN or destination may be responsible.

## Start, inspect, restart

Run these commands from `vpn-proxy/` in your checkout:

```bash
.venv/bin/python scripts/proxy.py start
.venv/bin/python scripts/proxy.py status
```

Wait for successful readiness before manually enabling the Mac's HTTP and HTTPS proxies. Open `http://127.0.0.1:10002/` for the local focus page. Proxy listener: `127.0.0.1:10001`.

For an intentional restart:

```bash
.venv/bin/python scripts/proxy.py restart
```

Restart briefly interrupts routed connections and clears all in-memory passes, access and recharge. Browser todos persist. The process runs detached after manual start; closing the terminal is fine. It does not automatically restart after a crash or reboot. Start it manually again before re-enabling routing.

Read-only diagnostics:

```bash
lsof -nP -iTCP:10001 -sTCP:LISTEN
lsof -nP -iTCP:10002 -sTCP:LISTEN
networksetup -getwebproxy "Wi-Fi"
networksetup -getsecurewebproxy "Wi-Fi"
scutil --proxy
```

A listening socket alone does not establish addon health; use the status command too. If a port belongs to another service, do not kill it blindly. Restore browsing, stop only this project's process, and resolve the conflict before restarting. Do not improvise a bare mitmdump launch that omits the addon, selective interception or project CA.

## Symptoms and next actions

| Symptom | What to check |
|---|---|
| Many websites show proxy connection errors | Listener stopped or crashed while Mac routing remains enabled. Restore routing above, then inspect/start manually. |
| Browser waits indefinitely | Proxy or upstream network may be stuck. Restore routing first; inspect status before restarting. There is no automatic hang recovery. |
| Focus page appears on any youtube.com or subdomain page | Expected Mon–Fri 08:00–17:00 local time without active access. Request a pass if eligible. |
| Pass has a recharge countdown | A 09:00 grant allows access until 09:15; next grant is available at 09:40 if quota remains. |
| No passes left | Three used in this scheduled block. Recharge does not refill them. The next block starts with three. |
| YouTube page opens unexpectedly | Check schedule, active pass, routing, hostname and path. All paths on the base domain, www, m and other youtube.com subdomains should block without an active exception. Cache or SPA navigation can avoid a new request. Buffered media or requests to other domains may continue. |
| Certificate error on youtube.com or its subdomains | Compute the local CA fingerprint as described in the README, then verify it in Keychain Access and check user SSL trust and the project confdir. Never bypass certificate errors or disable upstream verification as a fix. |
| Certificate error on an unrelated HTTPS host | It should tunnel without decryption. Restore routing, then inspect interception config and other VPN/proxy software. |
| Works on Wi-Fi but not Ethernet | Settings are per network service. Inspect the active connection and its recorded original settings. |
| Stops working after reboot | Start manually before enabling proxy settings. No launchctl job is used during development. |
| Schedule/pass seems stale after wake | Refresh the portal; the next request reevaluates time. If the process died, restore routing then start manually. |
| Todos missing | Use exactly `http://127.0.0.1:10002/` in the same browser/profile. localhost and 127.0.0.1 are different storage origins. Clearing site data/private browsing can discard tasks. |
| Old completed task disappeared | Expected: only the 15 most recently completed tasks are retained. Unfinished tasks do not expire. |
| Cannot save tasks | Check the on-page storage message and browser storage permissions. Avoid clearing site data if you need saved tasks. |

## Failure scope

All web traffic using the configured proxy depends on it, even though only configured rule hosts are decrypted. A dead proxy can break unrelated websites and every YouTube path; it cannot serve a custom error page while stopped. Apps ignoring Mac proxy settings may continue normally.

Hostname-selective PAC and automatic direct fallback are not implemented. No VPN/TUN enforcement or per-tab exceptions are promised. Secure DNS stays enabled, but proxied destination lookups are performed by the proxy.

## Remove the setup

Restore the recorded Mac proxy settings, then run `scripts/proxy.py stop` through the project Python environment. Follow [README.md](README.md#remove-trust-and-the-certificate) to remove this CA's trust if desired. Only then remove the project's private CA/runtime files. No launch agent needs removal for this development build. Keep unrelated certificates and network settings intact.

Traffic bodies, cookies and full browsing URLs must not be saved as diagnostics. Never share `mitmproxy-ca.pem` or private runtime tokens when reporting a problem.
