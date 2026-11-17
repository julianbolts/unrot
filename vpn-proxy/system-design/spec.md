# VPN Proxy — current specification

## Outcome

Block distracting web services during focus time on one macOS laptop, targeting Google Chrome first. Show a custom HTML block page and provide a limited number of temporary exceptions. Run entirely locally with free/open-source mitmproxy and a small Python addon. No browser extension. Existing Internet service remains necessary to reach allowed websites.

This document describes the current design, not a finished application. Product choices marked pending are listed in [decisions.md](decisions.md).

## Process and networking

Run `mitmdump` natively on macOS, loading one Python addon. Python starts once. The addon object and its state remain in the process across requests. File edits trigger addon reload and reset its in-memory state, just as a process restart does.

Use an isolated Python environment and pin the tested mitmproxy/dependency versions. A command illustrating the interface is:

```bash
mitmdump --listen-host 127.0.0.1 --listen-port 10001 -s focus.py
```

Configure the chosen macOS network service's HTTP and HTTPS web proxies to `127.0.0.1:10001`. Preserve the exact previous settings and exclusions for restoration; no automatic DIRECT fallback for listed services. System DNS and Chrome Secure DNS settings remain unchanged. Configuration changes and certificate trust are installation actions, never hidden test side effects.

The proxy is a forward proxy. Chrome supplies the requested hostname using CONNECT for HTTPS and delegates destination resolution to the proxy. Its Secure DNS setting cannot circumvent the allow/block decision for that proxied connection. This does not mean Chrome's chosen encrypted DNS resolver is used for proxied destination lookups.

```mermaid
flowchart TD
    chrome[Chrome] -->|Mac HTTP and HTTPS proxy settings| proxy[mitmdump on localhost:10001]
    subgraph process[One native Python process]
        proxy --> scope{Listed service host?}
        scope -->|Yes: selective TLS interception| addon[Python request hook]
        addon <--> state[In-memory policy and exceptions]
        addon --> decision{Allowed now?}
        decision -->|No| page[Custom blocked response]
        decision -->|Yes| forward[Forward request]
        portal[Local controls on localhost:10002] <--> state
    end
    scope -->|No: encrypted tunnel| site[Requested website]
    forward --> site
    page --> chrome
    chrome -->|Request exception| portal
```

The control server, if required, shares the same process/state; it is not a separate policy service. Prefer a small asynchronous local HTTP server started by the addon. A hosted mitmproxy application is also viable if the spike demonstrates a simpler installation. The proxy port is fixed at 10001; a separate controls listener uses 10002. Bind every local listener to loopback.

## State and policy

Keep readable constants for service-domain groups, schedule/session configuration, quota and grant duration. YouTube is required. More services, activation rules, quota-reset cadence and duration are pending user answers. Do not introduce editable settings infrastructure or dynamic blocklist downloads for the initial small list.

Match a domain exactly or as a subdomain (`host == domain` or `host.endswith('.' + domain)`), after normalization. Do not use substring matching. Cover tested YouTube navigation, API, short-link and video hosts; avoid blanket Google-domain rules.

One addon instance owns:

- Current quota-bucket identifier and number of exceptions used.
- Current schedule/session boundaries.
- Per-service active grant IDs and fixed expiration deadlines.
- A transient control-session/CSRF token and a lock if access spans threads.

Request decisions are a hostname lookup and time comparison. No subprocess, database query or call to another service occurs per request. Use early request hooks where possible; do not wait for an entire upload just to reject a listed host. Avoid blocking I/O, sleeps and unbounded synchronous work in hooks. Stream allowed media rather than buffering whole videos. Benchmark proxy overhead and validate streaming in the spike.

Grant creation validates focus-time status and quota, then atomically increments the counter and records an expiry. Double-clicks/concurrent requests for an already-active service return its existing grant without consuming another or extending time. Reject requests when exhausted or outside focus time. One grant unlocks one service across all tabs and matching requests. Closing early does not refund a consumed grant unless the user explicitly requests that behavior.

Use timezone-aware wall-clock boundaries for schedules/reset buckets and monotonic elapsed time for fixed grant duration. Bound a grant by the active focus period's end. Sleep counts toward elapsed real time: expire stale grants on wake and on every decision; validate the chosen macOS/Python clock behavior rather than assuming a timer fired while asleep. Recompute relevant schedule/date state before allocation or filtering.

## Request lifecycle and exception controls

1. Chrome connects through the proxy. Unlisted HTTPS hosts tunnel without decryption.
2. A listed HTTPS host completes TLS against our trusted local CA, then the addon examines the request.
3. Outside focus time, or during a valid grant, forward normally.
4. Otherwise return custom HTML for a document navigation, with a link to local exception controls. Media/API/background requests receive an appropriate blocked response, not a redirect to an HTML page.
5. The user requests a grant on the controls origin. Validate a same-origin POST/CSRF token, allocate in memory, and return to a validated original URL.
6. Subsequent requests pass while the grant is valid. At expiry, subsequent requests block again. Existing streamed/buffered media may continue; stronger cutoff is pending discussion.

Use `Cache-Control: no-store` on block pages/control responses. Do not let a cached block page survive a grant. Browser/service-worker caches may serve content without contacting the proxy; test and document that limit. Start the pilot with fresh browser connections so already-open direct connections do not masquerade as proxy bypasses.

Only the canonical local controls origin can mutate state. A POST embedded under an intercepted website's origin must not grant access. Validate Host and Origin, reject cross-origin mutations, keep tokens out of URLs, and validate redirect destinations. Multiple website subresource requests must never consume quota automatically.

## Lifecycle

No persisted exception state and no database. These are in-memory transitions:

```mermaid
stateDiagram-v2
    [*] --> BLOCKED: focus time without active grant
    BLOCKED --> ALLOWED: allocate one exception
    ALLOWED --> BLOCKED: grant expires or ends early
    BLOCKED --> OUTSIDE_FOCUS: focus time ends
    ALLOWED --> OUTSIDE_FOCUS: focus time ends
    OUTSIDE_FOCUS --> BLOCKED: next focus period starts
```

The diagram represents effective policy per service. Quota resetting is a separate date/period calculation, not a traffic-triggered allocation. Restart/reload clears counters and active grants; if focus time is active, the service starts blocked with a fresh allowance. This reset behavior is explicitly accepted. A process restart should not silently erase user-configured manual session boundaries without defining the chosen session model first.

Persist only the mitmproxy CA material and any narrowly scoped installation metadata needed to restore Mac proxy settings. CA private keys must be private and gitignored. Reusing the same CA avoids trusting a new certificate on every restart. Do not save traffic dumps, account cookies or full browsing logs by default.

## TLS and coverage

Proposed interception scope: configured service hosts only, continuously including permitted periods, so toggling grants does not depend on tearing down connections to change interception mode. Trust the locally generated CA once through an explicit setup step. Keep ordinary websites in passthrough mode. Certificate-pinned applications can reject interception; do not disable upstream certificate verification or promise app-wide coverage.

Chrome with the configured proxy is the initial acceptance target. CLI tools such as curl can require explicit proxy flags/environment variables. Apps ignoring system proxy settings, raw sockets, bypass exclusions and direct connections remain outside enforcement. No VPN/TUN/local-capture mode in the initial build; consider those only if the user expands coverage.

If the process stops while the Mac still points at it, proxied browsing fails. Provide a host-side restore command that needs neither the running proxy nor working Internet. Native login startup is pending; do not install agents silently. No system DNS edits are required.

## Implementation steps and checks

1. **Native proxy spike:** pin/install mitmproxy in a project environment; load a stateful addon and prove the same object handles multiple requests. Demonstrate state reset on reload, direct custom responses, selective interception, trusted certificates and passthrough of an unlisted host. Use an explicitly configured test client before changing Mac settings.
2. **Policy:** implement approved schedule/session rules, domain matching, quota reset and grants. Test simultaneous requests, exact/subdomain boundaries, expiry, early end, sleep/wake and restart semantics. Inject clock dependencies for deterministic checks.
3. **Controls:** implement a minimal block page and local controls sharing one state object. Verify CSRF/origin checks, duplicate requests, return URLs, exhaustion and cache behavior. No per-request RPC.
4. **Mac integration:** implement explicit install/restore and start/stop instructions. Snapshot prior proxy settings, preserve unrelated networking and restore with the process offline. Do not change DNS or Secure DNS. Add login startup only if requested.
5. **Chrome pilot:** verify YouTube blocks with Secure DNS enabled, grants permit playback, new requests block on expiry, related Google services remain usable, and long streams behave as documented. Measure browsing latency/memory and verify the proxy does not buffer entire media responses.

Suggested source layout: `focus.py`, `policy.py`, `config.py`, `web/`, `tests/`, pinned Python project metadata and an ignored `.runtime/` directory. Keep the one-process architecture; split modules for readability, not services.

## Reference documentation

- [Addon object lifecycle and live reload](https://docs.mitmproxy.org/stable/addons/overview/).
- [Event hooks](https://docs.mitmproxy.org/stable/api/events.html).
- [Stateful counters, hosted web apps, direct responses and nonblocking hooks](https://docs.mitmproxy.org/stable/addons/examples/).
- [Proxy modes and application coverage](https://docs.mitmproxy.org/stable/concepts/modes/).
- [Certificate installation and pinning](https://docs.mitmproxy.org/stable/concepts/certificates/).
- [Chrome proxy resolution and CONNECT](https://chromium.googlesource.com/chromium/src/+/HEAD/net/docs/proxy.md).
