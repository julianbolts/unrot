# VPN Proxy — current specification

## Outcome

Block requests to every path on `youtube.com` and all its subdomains during focus time on one macOS laptop, targeting Google Chrome first. Show a custom HTML block page and provide a limited number of temporary exceptions. Run entirely locally with free/open-source mitmproxy and a small Python addon. No browser extension. Existing Internet service remains necessary to reach allowed websites.

This document defines the implementation requirements. Development uses manual process management only; automatic login startup is deferred. Product choices marked pending are listed in [decisions.md](decisions.md).

## Process and networking

Run `mitmdump` natively on macOS, loading one Python addon. Python starts once. The addon object and its state remain in the process across requests. The development entry point imports the addon directly and does not watch files. Apply code/configuration changes with a manual restart; this resets its in-memory state.

Use an isolated Python environment and pin the tested mitmproxy/dependency versions. From `vpn-proxy/` in your checkout, start with:

```bash
.venv/bin/python scripts/proxy.py start
```

The private `scripts/serve.py` entry point creates mitmproxy's `DumpMaster`, loads one `Focus` instance, derives TLS scope from configured rules, and uses `.runtime/mitmproxy/` as its confdir. Do not substitute a bare mitmdump command that omits these controls.

Configure the chosen macOS network service's HTTP and HTTPS web proxies to `127.0.0.1:10001`. Preserve the exact previous settings and exclusions for restoration; no automatic DIRECT fallback for listed services. System DNS and Chrome Secure DNS settings remain unchanged. Configuration changes and certificate trust are installation actions, never hidden test side effects.

The proxy is a forward proxy. Chrome supplies the requested hostname using CONNECT for HTTPS and delegates destination resolution to the proxy. Its Secure DNS setting cannot circumvent the allow/block decision for that proxied connection. This does not mean Chrome's chosen encrypted DNS resolver is used for proxied destination lookups.

```mermaid
flowchart TD
    chrome[Chrome] -->|Mac HTTP and HTTPS proxy settings| proxy[mitmdump on localhost:10001]
    subgraph process[One native Python process]
        proxy --> scope{Configured rule host?}
        scope -->|Yes: selective TLS interception| addon[Python request hook]
        addon <--> state[In-memory policy and exceptions]
        addon --> decision{Allowed now?}
        decision -->|No| page[Redirect document to local portal]
        decision -->|Yes| forward[Forward request]
        portal[Local controls on localhost:10002] <--> state
    end
    scope -->|No: encrypted tunnel| site[Requested website]
    forward --> site
    page --> chrome
    chrome -->|Request exception| portal
```

The asynchronous local control server shares the same process/state; it is not a separate policy service. It serves the landing page from its own loopback origin so task storage is separate from the intercepted website. The proxy port is fixed at 10001; a separate controls listener uses 10002. Bind every local listener to loopback.

## State and policy

Keep a small, readable inline list of URL rules. Current entry: hostname pattern `*.youtube.com`, path `/*` (all paths, including root); ignore query strings. The leading wildcard includes the apex and any depth of subdomains. Every matched hostname shares the single `youtube-main` rule and its quota/access/recharge state. Support adding additional domain/path entries to the same list without changing request-handler logic. No external blocklist service or database. Use the approved schedule, quota, access duration and recharge settings below.

Parse request URLs using a URL object such as `urllib.parse.urlsplit`; compare the normalized parsed hostname and parsed path, never raw URL strings or substring matches. Empty paths normalize to `/`. Query strings do not participate in the decision. Initial conceptual configuration: `RULES = [{"id": "youtube-main", "host": "*.youtube.com", "path": "/*"}]`. Host interception is derived from this configured list; do not hardcode a separate YouTube-only interception mechanism. Adding a new hostname does not require a new CA or trust installation.

### Schedule and editable configuration

Keep a readable per-weekday schedule in `config.py`, with a list of time blocks for each day so adding a second block later is straightforward. Initial values:

```python
SCHEDULE = {
    "mon": [("08:00", "17:00")],
    "tue": [("08:00", "17:00")],
    "wed": [("08:00", "17:00")],
    "thu": [("08:00", "17:00")],
    "fri": [("08:00", "17:00")],
    "sat": [],
    "sun": [],
}
EXCEPTIONS_PER_BLOCK = 3
ACCESS_MINUTES = 15
RECHARGE_MINUTES = 25
TIMEZONE = "local"
FALLBACK_TIMEZONE = "America/New_York"
```

These are configuration variables, not scattered constants. Validate positive durations, valid times and nonoverlapping blocks at startup. Manual sessions are outside the initial scope.

Discover the Mac's local named timezone and honor daylight-saving transitions. Fall back to `America/New_York` only when local timezone discovery fails; do not use a fixed UTC offset. Evaluate blocks as start-inclusive/end-exclusive: Monday 08:00 starts blocking and 17:00 ends it; weekends are unrestricted. Identify each occurrence by local date and configured block, not merely weekday. Re-evaluate the active occurrence before each request or grant, including after sleep. A timezone change must trigger recomputation; it must not accidentally reuse a grant from a different occurrence.

Every new scheduled block begins with three unused exceptions and no recharge carried from the previous block. Starting the addon midway through a block also provides a full allowance, consistent with accepted in-memory reset behavior. No midnight refresh within the same occurrence. Separate blocks on the same day each get three exceptions. Restart resets the counter, active grant and recharge deadline.

### Access and recharge

A grant consumes one of the block's three exceptions. It permits all paths on every matching YouTube hostname for 15 minutes, then blocks them for another 25 minutes before a new grant can be requested. Recharge is a waiting period, not a refill: no fourth exception is available within a block even after waiting.

```text
access_ends_at = min(granted_at + ACCESS_MINUTES, block.ends_at)
next_eligible_at = access_ends_at + RECHARGE_MINUTES

Example: grant 09:00 -> access ends 09:15 -> next grant eligible 09:40.
```

All tabs and YouTube hostname variants share the same active grant and recharge state. Clicking again during active access returns the same grant without charging or extending it. During recharge, deny a new grant and show the remaining wait. At exactly the next-eligible boundary, permit a new grant only if the same block remains active and quota remains. At the block's end, access is unrestricted; discard its recharge when the next block starts. Closing a browser tab does not cancel/restart the countdown. No early-end control is required for the initial implementation.

Approved initial URL matching:

| URL | Matches blocking rule during focus time? |
|---|---|
| `https://youtube.com` | Yes |
| `https://youtube.com/` | Yes |
| `http://youtube.com/` | Yes |
| `https://youtube.com/watch?v=abc` | Yes |
| `https://youtube.com/shorts/abc` | Yes |
| `https://youtube.com/results?search_query=example` | Yes |
| `https://www.youtube.com/` | Yes |
| `https://m.youtube.com/` | Yes |
| `https://a.b.youtube.com/` | Yes |
| `https://www.youtube.com/watch?v=abc` | Yes |
| `https://youtube.com.evil/` | No |
| `https://youtube.com/?feature=example` | Yes: query ignored |

Normalize the hostname's case and the absent path to `/`. For each configured entry, match the parsed hostname against the exact host or leading-wildcard pattern, and either the parsed path exactly or all paths when the configured path is `/*`; ignore all query keys/values. Wildcard matching respects DNS label boundaries; `notyoutube.com` and `youtube.com.evil` do not match `*.youtube.com`. URL fragments do not reach the proxy and do not participate. A leading `*.` is the only supported wildcard syntax; it includes the apex and all nested subdomains. Exact-host entries continue to match only that hostname. All paths, including playback/API paths, match `/*`. Other domains remain outside the rule. Only the whole-path wildcard `/*` is supported; partial patterns such as `/watch*` are rejected. The canonical return URL uses `/`, never a literal wildcard. Future additional domain entries use the same matcher.

Path-level matching requires HTTPS interception: CONNECT alone supplies only the hostname/port. Decrypt requests for the configured rule hostnames to inspect paths, but forward every nonmatching request unchanged. Other hosts remain tunneled without decryption. This includes direct video links and API/media requests on every matching hostname. TLS interception includes all matching subdomains to inspect their paths; CONNECT/SNI disagreement still forces an opaque tunnel, even when both names match the wildcard. Client-side navigation or cached pages that produce no matching network request are outside request-based enforcement; do not broaden hostname coverage to unrelated domains to compensate.

One addon instance owns:

- Current quota-bucket identifier and number of exceptions used.
- Current scheduled occurrence identifier and start/end boundaries.
- Active YouTube-rule grant ID, fixed access expiry, and next-eligible/recharge deadline.
- A transient control-session/CSRF token and a lock if access spans threads.

Request decisions are a hostname/path/query match and time comparison. No subprocess, database query or call to another service occurs per request. Use early request hooks where possible; do not wait for an entire upload just to reject a matching request. Avoid blocking I/O, sleeps and unbounded synchronous work in hooks. Stream allowed media rather than buffering whole videos. Benchmark proxy overhead and validate streaming in the spike.

The proxy must stay lightweight over multi-day runs. Beyond loading the addon, requests that match no rule add no extra work or memory. The proxy keeps no per-client or per-URL browsing state: no blocked-URL history, return-URL memory or per-tab records. The only in-memory state is the schedule/quota/grant policy and the short-lived per-connection CONNECT target, which is dropped when the client disconnects. Anything the portal needs about a blocked request travels in the redirect URL.

Grant creation validates active-block status, remaining quota and recharge eligibility, then atomically increments the counter and records access/recharge deadlines. Double-clicks/concurrent requests for an already-active YouTube rule return its existing grant without consuming another or extending time. Reject grant requests when exhausted, recharging or outside focus time. One grant temporarily permits all matched YouTube hosts and paths across all tabs.

Use timezone-aware wall-clock boundaries for schedules/reset buckets and monotonic elapsed time for fixed access and recharge durations. Bound a grant by the active focus period's end. Sleep counts toward elapsed real time: expire stale grants on wake and on every decision; validate the chosen macOS/Python clock behavior rather than assuming a timer fired while asleep. Recompute relevant schedule/date state before allocation or filtering.

## Request lifecycle and exception controls

1. Chrome connects through the proxy. Unlisted HTTPS hosts tunnel without decryption.
2. An HTTPS host present in the configured rule list completes TLS against our trusted local CA, then the addon examines the request.
3. If the URL does not match the YouTube rule, forward normally. For matching requests, also forward outside focus time or during a valid grant.
4. Otherwise redirect a document navigation to the local HTML portal as `http://127.0.0.1:10002/?rule=<rule id>&url=<blocked URL>`. `rule` is the configured rule id; `url` is the full blocked URL (including path and query), percent-encoded. The proxy computes this only for a blocked document navigation and stores neither value. Media/API/background requests receive an appropriate blocked response, not a redirect to an HTML page.
5. The user requests a grant on the controls origin. Validate a same-origin POST/CSRF token, check block/quota/recharge and allocate in memory. The server never accepts a return URL; the grant request carries only the rule id. After a successful grant the page navigates to the blocked URL from its `url` parameter, or to the rule's canonical homepage when there is none.
   The portal reads `url` client-side only. It accepts only `http:`/`https:` URLs and ignores anything else. When valid, a muted **Retry {url}** link sits next to the exception button in every focus state and navigates straight to the blocked URL. Retrying during a block just returns to the portal. Typical use: a tab left on the portal until the focus window ends, then Retry. `{url}` is the host (a leading `www.` is dropped; other subdomains are kept) plus the first 20 characters of the path (`…` when truncated, nothing for `/`); no protocol, no query. Example: `https://www.youtube.com/@Formula1/videos` shows as `Retry youtube.com/@Formula1/videos`, and the link tooltip shows the full URL.
6. Subsequent requests pass while the grant is valid. At expiry, subsequent requests block again. New API/media requests on matching YouTube hosts are also blocked after expiry. Already buffered content and traffic to unrelated domains such as googlevideo.com can continue; an immediate playback cutoff is not guaranteed.

Use `Cache-Control: no-store` on block pages/control responses. Do not let a cached block page survive a grant. Browser/service-worker caches may serve content without contacting the proxy; test and document that limit. Start the pilot with fresh browser connections so already-open direct connections do not masquerade as proxy bypasses.

Only the canonical local controls origin can mutate state. A POST embedded under an intercepted website's origin must not grant access. Validate Host and Origin, reject cross-origin mutations, keep tokens out of URLs, and accept only `http:`/`https:` blocked URLs for retry/post-grant navigation. Multiple website subresource requests must never consume quota automatically.

## Lifecycle

No persisted exception state and no database. These are in-memory transitions:

```mermaid
stateDiagram-v2
    [*] --> OUTSIDE_FOCUS
    OUTSIDE_FOCUS --> READY: scheduled block starts, reset quota
    READY --> ACCESS: grant accepted, consume one exception
    ACCESS --> RECHARGING: access duration ends
    RECHARGING --> READY: recharge ends, quota remains
    RECHARGING --> EXHAUSTED: recharge ends, no quota remains
    READY --> OUTSIDE_FOCUS: block ends
    ACCESS --> OUTSIDE_FOCUS: block ends
    RECHARGING --> OUTSIDE_FOCUS: block ends
    EXHAUSTED --> OUTSIDE_FOCUS: block ends
```

All matching YouTube requests are blocked in READY, RECHARGING and EXHAUSTED; permitted in ACCESS and OUTSIDE_FOCUS. Derive this state from the active occurrence, quota and timestamps rather than trusting that a timer fired. Restart during focus time starts READY with three fresh exceptions and no recharge; this reset behavior is explicitly accepted. The schedule itself remains in source configuration and is not lost on restart.

Persist the mitmproxy CA material and narrowly scoped process-management metadata locally. Todos persist separately in browser localStorage on the portal origin; they are not proxy policy state. CA private keys must be private and gitignored. Reusing the same CA avoids trusting a new certificate on every restart. Do not save traffic dumps, account cookies or full browsing logs by default.

## TLS and coverage

Approved interception scope: the hostname patterns in the configured rule list, currently `youtube.com` and every subdomain via `*.youtube.com`, continuously including permitted periods so toggling grants does not depend on tearing down connections. Certificate trust is a manual installation step. Keep installation and removal instructions in the README. The generated CA lives in `.runtime/mitmproxy/`; always launch mitmproxy with that confdir so it does not generate a second CA. The CA is reusable across configured domains. Selective interception is enforced by proxy configuration, not by a hostname restriction on the trusted root. Keep ordinary websites in passthrough mode. Certificate-pinned applications can reject interception; do not disable upstream certificate verification or promise app-wide coverage.

Chrome with the configured proxy is the initial acceptance target. CLI tools such as curl can require explicit proxy flags/environment variables. Apps ignoring system proxy settings, raw sockets, bypass exclusions and direct connections remain outside enforcement. No VPN/TUN/local-capture mode in the initial build; consider those only if the user expands coverage.

If the process stops while the Mac still points at it, proxied browsing fails across all routed websites, not just blocked paths. Development is manual start/stop only: provide start, stop, restart and status commands without installing or invoking launchctl/launchd. These commands do not modify system proxy settings. Start must verify addon and controls readiness; stop must identify only the process it owns. Startup errors and occupied ports must be actionable. Keep bounded private logs without request URLs or traffic bodies.

The user manually records original settings and configures or restores the active network service using README/RUNBOOK instructions. Recovery must work with the process stopped and Internet unavailable. Do not change DNS, Secure DNS, certificate trust or system proxy settings during tests. Option B automatic login startup is deferred; do not ship or activate a job as part of this development stage. No daily restart or cron job is needed.

## Landing page and todos

Use the supplied subway-poster image in a responsive, calm dark-mode HTML page with expressive typography, generous spacing and deliberate alignment with a clear todo input and focus/exception status. Serve assets locally. Keep browser task storage on the isolated portal origin, never YouTube's origin. No external fonts, analytics, database or separate web process.

Tasks persist in localStorage across page reloads and proxy restarts. Unfinished tasks remain visible and do not expire. Completing a task moves it into a collapsed completed list reached by a muted accessible control. Retain at most 15 completed tasks, ordered by completion recency: when a sixteenth is completed, remove the least recently completed item. This is a completion-order capacity limit, not a wall-clock TTL or access-recency cache. Reopening a task returns it to the unfinished list; completing it again gives it a new completion position.

Render task text as text, validate saved state, handle unavailable/corrupt storage with useful feedback, and preserve keyboard operation, visible focus, mobile layouts and text zoom. Do not imply that localStorage syncs between browsers or survives clearing site data. Test persistence, capacity eviction, reopening, same-timestamp completion order and unsafe input.

## Implementation steps and checks

1. **Native proxy spike:** pin/install mitmproxy in a project environment; load a stateful addon and prove the same object handles multiple requests. Demonstrate state reset on manual restart, direct custom responses, selective interception, trusted certificates and passthrough of an unlisted host. Use an explicitly configured test client before changing Mac settings.
2. **Policy:** implement per-day scheduled blocks and access/recharge rules, exact-host/path and wildcard URL matching, quota reset and grants. Test simultaneous requests, apex/subdomain versus unrelated hostname boundaries, root versus other paths, query-insensitive parsed URL matching, multiple configured rule hosts, 15-minute access, 25-minute recharge, exact time boundaries, block resets, sleep/wake and restart semantics. Inject clock dependencies for deterministic checks.
3. **Controls:** implement a minimal block page and local controls sharing one state object. Verify CSRF/origin checks, duplicate requests, return URLs, exhaustion, recharge countdown and cache behavior. No per-request RPC.
4. **Manual Mac integration:** implement start/stop/status/restart with verified ownership and readiness. Document how the user records and restores existing proxy settings even with the process offline. Verify commands do not modify networking or install a launch agent. Stop every process started for development tests.
5. **Chrome pilot:** verify root, watch, Shorts and search pages on `youtube.com` and all its subdomains block with Secure DNS enabled, grants permit those pages, and fresh matching requests block on expiry. Verify non-document API requests receive 403 during focus and are allowed during a grant. Related Google services outside the hostname rule remain allowed. Document client-side navigation/cache bypasses. Verify a 09:00 grant refuses a new grant until 09:40 and a fourth grant is refused for that block. Measure browsing latency/memory and verify the proxy does not buffer entire media responses.

Suggested source layout: `focus.py`, `policy.py`, `config.py`, `web/`, `tests/`, pinned Python project metadata and an ignored `.runtime/` directory. Keep the one-process architecture; split modules for readability, not services.

## Reference documentation

- [Addon object lifecycle and live reload](https://docs.mitmproxy.org/stable/addons/overview/).
- [Event hooks](https://docs.mitmproxy.org/stable/api/events.html).
- [Stateful counters, hosted web apps, direct responses and nonblocking hooks](https://docs.mitmproxy.org/stable/addons/examples/).
- [Proxy modes and application coverage](https://docs.mitmproxy.org/stable/concepts/modes/).
- [Certificate installation and pinning](https://docs.mitmproxy.org/stable/concepts/certificates/).
- [Chrome proxy resolution and CONNECT](https://chromium.googlesource.com/chromium/src/+/HEAD/net/docs/proxy.md).
