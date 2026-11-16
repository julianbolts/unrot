# Focus Local — implementation handoff for Sol

November 16, 2026. Canonical specification for the revised, single-laptop MVP. Supersedes `focus-network-implementation-brief.md`. This is a build specification, not a tested implementation.

**Objective.** Block distracting services during work periods on the same laptop that runs the filter. Local browser portal for three timed exceptions per period. Free/open-source software; local hardware and state; no paid service, hosted application, browser extension, VPN or additional Wi-Fi network.

**Target and defaults.** Target the current macOS laptop first; verify OS/architecture through read-only discovery before selecting binaries. Use Colima with Docker Engine/Compose in a dedicated profile. Keep the application portable, but Windows/Linux installation is outside this release. Start with YouTube as the only configured service. Three exceptions per period, ten minutes each, capped at period end. All tabs/apps using this laptop’s system DNS share the policy. These are editable configuration defaults. Work hours must be supplied explicitly; ship an example schedule without silently enabling it.

**Scope boundaries.** No router management, device registration, DHCP server, network forwarding, traffic interception, certificates, per-tab/video exceptions, forced DNS interception or packet-filter kill switch. The user can deliberately bypass the system. Browser private DNS, Private Relay and other VPNs can also bypass or conflict with it; the setup guide must explain how to use system DNS. Cached addresses and ongoing streams may outlast an exception. Blocked HTTPS navigation produces a normal browser error, not a custom redirect. The local portal is the custom page.

**Components and traffic.** Three Compose services: `adguard`, `focusd`, and `unbound`. `focusd` is a small Go application serving embedded HTML/CSS/JavaScript, scheduling work periods, managing SQLite, and updating AdGuard. Unbound resolves allowed domains locally so filtering does not depend on a hosted recursive resolver. Ordinary Internet DNS authority queries are expected. No remote reputation lookups, telemetry, CDN assets or cloud application dependencies.

```mermaid
flowchart TB
    subgraph laptop[Same laptop]
        apps[Browsers and apps]
        osdns[System DNS setting]
        browser[Portal browser tab]
        subgraph vm[Dedicated Colima VM]
            agh[AdGuard Home]
            unbound[Unbound recursive DNS]
            focus[focusd: portal and controller]
            sqlite[(SQLite)]
            agh -->|Allowed DNS queries| unbound
            focus -.->|Apply and verify service list| agh
            focus -.->|Durable state| sqlite
        end
        apps -->|Address lookup| osdns
        osdns -->|UDP and TCP 53| agh
        browser -->|Loopback HTTP| focus
    end
    unbound -->|Recursive DNS| authorities[Public DNS authorities]
    apps -->|Normal HTTPS, existing connection| websites[Websites]
```

**Networking decision — prove this first.** Prefer a private, host-reachable VM IP using Colima `network.address: true`, shared mode, rather than bridging onto the household LAN. Publish AdGuard’s TCP and UDP port 53 on that VM interface. Set the selected macOS network service’s DNS server to that address only after testing. Discover the actual address; never assume a hardcoded one. Restrict DNS access to the host/required VM sources and verify another household device cannot query it.

Colima’s documented default port forwarder is SSH/TCP-only; its gRPC forwarder supports UDP but is marked experimental. A published UDP container port alone therefore does not prove macOS can reach it through localhost. A host-reachable VM address avoids depending on that forwarding path. Validate against the installed version; if this approach fails, produce a concrete alternative and its tradeoffs before changing the architecture. [Colima configuration](https://raw.githubusercontent.com/abiosoft/colima/main/embedded/defaults/colima.yaml), [Lima networking](https://lima-vm.io/docs/config/network/)

| Endpoint | Exposure |
|---|---|
| AdGuard DNS | Host-reachable VM address, TCP/UDP 53; no household LAN service |
| Portal | `http://127.0.0.1:8787`; literal address works even if DNS is broken |
| AdGuard control API | Compose network only; diagnostic host exposure disabled by default |
| Unbound DNS | Compose network only; never a second resolver advertised to the laptop |
| SQLite | Private persistent volume; no network endpoint |

AdGuard supports container operation and separate data/config persistence. Use its DNS ports only; do not expose DHCP or unrelated encrypted-DNS ports. [AdGuard Docker documentation](https://adguard-dns.io/kb/adguard-home/docker/)

Configure AdGuard’s upstream explicitly to Unbound. Use container service discovery or a chosen private address, not the laptop’s system DNS as an upstream. Unbound must recurse directly, never forward back to the host, VM default resolver or AdGuard. Test this after changing host DNS to prevent a resolution loop. Cache all required images/build artifacts before enabling filtering; ordinary startup must not require image downloads. [Unbound documentation](https://unbound.docs.nlnetlabs.nl/en/latest/use-cases/home-resolver.html)

**Host integration and reversible installation.** Implement a host-side `focusctl` script with `up`, `doctor`, `enable`, `status`, `disable`, `down`, and `backup` commands. The normal test suite never changes system DNS.

- `up`: start the dedicated VM/profile and services without editing host DNS. Keep other Colima profiles/contexts untouched; use explicit runtime context flags.
- `doctor`: verify UDP/TCP DNS, IPv4/IPv6 record handling, upstream recursion, portal binding, API health, installed versions, persistence and active macOS resolver configuration. Report VPN/private-DNS conflicts that can be detected; never claim all application overrides are detectable.
- `enable --service <name>`: snapshot the selected macOS network service’s original DNS configuration to durable host storage, including whether it used automatic/DHCP DNS. Probe the full path, change that service’s DNS, then verify resolution using a macOS system-resolver API. Roll back on failure. Repeated enable must not overwrite the original snapshot with the filter address.
- `disable`: restore the saved configuration exactly. Must work with the VM, portal and Internet all down. Only restore a service if its current DNS still matches the value this tool installed; otherwise report the conflict and preserve the user’s newer setting. Keep quota/history intact.
- `down`: restore DNS before stopping the owned runtime; refuse to stop automatically if restoration fails. Do not stop unrelated workloads.
- `backup`: use a consistent SQLite backup plus configuration/export; never copy a live database file while ignoring its WAL.

Do not disable IPv6 globally. Manage the selected service’s resolver list without leaving an unfiltered secondary DNS server. Test A, AAAA and HTTPS/SVCB responses. Scoped VPN resolvers, corporate split DNS, captive portals and newly created network services are compatibility boundaries: diagnose, document and allow manual disable. Restoring DNS is an explicit bypass, not a quota reset.

Provide opt-in login startup only after `up`/`enable`/`disable` work. The local VM may be unavailable before login or while stopped; explain this plainly. A startup helper should detect VM-IP changes and repair the installed resolver only when the current setting still matches its recorded ownership. Do not install a persistent privileged daemon for the MVP. If address repair needs privileges, report the exact command to run. Startup must remain possible with no working host DNS.

**Policy behavior.** The controller is the only writer of distraction schedules and blocked-service settings. Use AdGuard’s global service list; no per-client configuration. Keep AdGuard protection enabled and its independent pause schedule empty. Do not implement exceptions by globally disabling all protection.

```text
No active work period: blocked services = empty set
Active work period:    blocked services = period.service_snapshot
                                         minus services with valid grants

Valid grant:
  state is APPLYING or ACTIVE
  belongs to the current period
  now < expires_at

expires_at = min(accepted_at + configured_duration, period.ends_at)
```

Use the pinned release’s service catalog for YouTube’s related domains; do not assume blocking `youtube.com` alone is sufficient. Avoid broad Google-domain blocks. The adapter uses service-list update/readback and representative host checks under `/control`; verify exact payloads against the selected version. Maintain a sole writer and replace the full desired service set on reconciliation. [AdGuard API](https://github.com/AdguardTeam/AdGuardHome/blob/master/openapi/openapi.yaml)

Start blocked-answer TTL at five seconds. Evaluate, then document, whether a short positive-answer TTL cap helps on the actual machine. Clearing AdGuard’s cache cannot clear browser/OS caches or close existing connections. Diagnostic output must distinguish a server policy change from a browser-visible effect. [AdGuard configuration](https://adguard-dns.io/kb/adguard-home/configuration/)

**Request lifecycle.** A fresh lookup goes from system DNS to AdGuard. A blocked domain returns NXDOMAIN. An allowed lookup resolves through Unbound, after which the app connects to the website normally. Cached lookups and established connections can bypass this lookup path.

```mermaid
sequenceDiagram
    participant B as Portal
    participant F as focusd
    participant S as SQLite
    participant A as AdGuard
    B->>F: POST /api/grants with service and idempotency key
    F->>F: Validate current period, service, quota and health
    F->>S: Transaction: create PENDING with fixed expiry
    S-->>F: Committed
    F-->>B: 202 with grant ID
    F->>S: Mark APPLYING before external write
    F->>A: Set desired service list
    F->>A: Read back and verify representative domains
    A-->>F: Confirmed
    F->>S: Mark ACTIVE
    B->>F: Poll status
    F-->>B: Access enabled until deadline
    Note over B,A: User retries site; cached DNS failure may persist briefly
    F->>S: Deadline reached; mark CLOSING
    F->>A: Apply current baseline and verify
    A-->>F: Confirmed
    F->>S: Mark CLOSED
```

Expiry is wall-clock time, including sleep. Acceptance time starts the window, so slow activation reduces usable time. Repeated clicks do not extend a pass. One nonterminal grant per service; different services share the three-pass period quota. Ending early does not refund a consumed pass. Outside work, requesting a pass returns an explicit no-period result and consumes nothing.

**Persisted state machines.** Use three small machines; no device or owner registry.

```mermaid
stateDiagram-v2
    [*] --> SCHEDULED
    SCHEDULED --> ACTIVE: start reached
    SCHEDULED --> ENDED: period missed during downtime
    SCHEDULED --> CANCELLED: future schedule replaced
    ACTIVE --> ENDED: end reached
    ENDED --> [*]
    CANCELLED --> [*]
```

Periods have immutable UTC boundaries and a snapshot of applicable settings. Store the IANA timezone, default `America/New_York`. Weekly schedule intervals must not overlap; reject overnight intervals in v1 with guidance to split them at midnight. Materialize deterministic occurrence IDs from schedule version/date/slot, so restart cannot create a second quota. Edits affect future occurrences and never replace an active period. Use timestamp boundaries for eligibility; do not trust a stale state label. A terminal occurrence never reopens after a backward clock change.

Specify/test daylight-saving handling: nonexistent boundary moves to the next valid local time; ambiguous start uses the earlier occurrence and ambiguous end the later occurrence. Reject collapsed or overlapping expanded intervals. Never allocate two quotas for the repeated hour.

```mermaid
stateDiagram-v2
    [*] --> PENDING: reserve a quota slot
    PENDING --> APPLYING: persist attempt before API call
    PENDING --> VOID: cancelled or expired before attempt
    APPLYING --> ACTIVE: verified before deadline
    APPLYING --> APPLYING: uncertain result; reconcile
    APPLYING --> CLOSING: expired, cancelled or aborted
    ACTIVE --> CLOSING: expiry, early end or period end
    CLOSING --> CLOSING: removal unconfirmed; retry
    CLOSING --> CLOSED: current baseline verified
    VOID --> [*]
    CLOSED --> [*]
```

`PENDING` reserves one slot. `APPLYING` consumes it conservatively because a timed-out write may have succeeded. `ACTIVE`, `CLOSING` and `CLOSED` retain that charge; `VOID` releases only an unattempted reservation. No automatic refund for ambiguous application failures. Closed grants never reopen. At period end, the baseline normally becomes unrestricted; cleanup must not accidentally restore an old work-period block.

```mermaid
stateDiagram-v2
    [*] --> DIRTY
    DIRTY --> APPLYING: apply current desired revision
    APPLYING --> SYNCED: readback and checks match
    APPLYING --> DEGRADED: failure or uncertainty
    DEGRADED --> APPLYING: bounded retry
    SYNCED --> DIRTY: policy change, time boundary or drift
    SYNCED --> DIRTY: restart invalidates verification
```

Restart invalidates verification from every state, not just SYNCED. One reconciler serializes writes, recomputes deadlines before each apply/verification, and cannot mark an obsolete revision synced. On a late successful allow response after expiry, persist CLOSING and immediately apply the current restrictive policy. Network calls have bounded timeouts. Run a lightweight clock check at least once per second while awake; reconcile changes promptly and check drift periodically without constantly rewriting identical settings.

**Database and concurrency.** SQLite with foreign keys, migrations and durable transactions, on a Docker named volume backed by the Linux VM filesystem. Avoid a macOS shared mount for a live WAL database. Exports/backups go to a user-visible host directory. Import validated configuration into immutable policy versions in SQLite; SQLite is authoritative for runtime decisions. Reject invalid file edits without replacing the last valid version, and apply accepted edits only to future occurrences.

| Table | Minimum fields |
|---|---|
| `policies` | version, timezone, schedule JSON, service IDs, quota, duration, effective date |
| `periods` | ID, unique occurrence key, policy snapshot, start/end UTC, state |
| `grants` | ID, period ID, service ID, idempotency key, request hash, state, accepted/attempted/verified/expiry/closed timestamps, close reason |
| `policy_sync` | desired revision/hash, verified revision/hash, state, last verification, error |
| `audit_events` | timestamp, entity ID, transition, reason; bounded retention |

Within `BEGIN IMMEDIATE` or equivalent serialized transaction: check period, check existing idempotency key, check same-service nonterminal grant, count reserved/charged grants, insert the new grant and desired revision. Retries with the same key and body return the same result, even after expiry; a changed body with that key returns conflict. Derive remaining quota from records rather than maintaining a second mutable counter. Concurrent tabs must never allocate a fourth pass. Do not persist countdown ticks.

**Portal/API.** No account system or login for this single-user loopback app. Validate Host/Origin, require JSON and a CSRF token for mutation, use SameSite session cookies, disable cross-origin API access and avoid state-changing GETs. Treat websites visited by the user as untrusted origins. Keep AdGuard credentials and database paths server-side. Restrict runtime tokens/config files to the local user; do not log secrets.

| Endpoint | Contract |
|---|---|
| `GET /api/status` | server UTC, setup state, current/next period, remaining quota, grants, sync state and last verified time |
| `POST /api/grants` | JSON `{service_id}` plus `Idempotency-Key`; 202 new, 200 replay/existing, 409 no period/exhausted/conflict, 503 unhealthy |
| `GET /api/grants/{id}` | state, fixed expiry, reason/error where applicable; 404 unknown |
| `POST /api/grants/{id}/close` | idempotent early closure; 202 while applying cleanup, 200 if already terminal |
| `GET /health/live` | process responsive |
| `GET /health/ready` | database accessible, configuration valid and enforcement recently verified |

Use stable machine-readable error codes as well as short human text. Invalid services/inputs return 400. Pass length is server-controlled. Browser polling every two seconds while visible is sufficient; countdown uses server time plus elapsed client time. Status must show a stale verification as uncertain, never claim access/blocking is confirmed from the timer alone.

The main page needs: work-period end/next start, passes remaining, one button per configured service (initially only YouTube), active countdown, and “End access”. Include separate states for setup required, outside work, enabling, active, restoring block, exhausted quota and enforcement unavailable. Keyboard accessible, mobile-width compatible, restrained visual design, no animation requirement. Store settings in validated local configuration for v1; a schedule editor UI is deferred.

**Failure contract — intentionally simpler than the router design.** There is no forwarding safety lease in this MVP. Do not carry over the previous brief’s fail-closed gateway promise.

| Event | Required behavior |
|---|---|
| Controller exits | Runtime restarts it; reload deadlines and reconcile before new grants. AdGuard temporarily retains its last policy. |
| Controller hangs or is deliberately stopped | Enforcement can remain stale, including an old exception. Health/CLI shows unavailable; restart restores current policy. No bounded fail-closed guarantee. |
| API write times out | Keep uncertain state; read back/reapply the same desired revision. Do not issue another grant or extend expiry. |
| AdGuard/Unbound/VM stops | Fresh DNS lookups fail; established connections may continue. No unfiltered automatic fallback. Host-side `disable` must restore prior DNS without needing the VM. |
| Laptop sleeps past expiry | Deadline remains unchanged; on wake immediately expire/reconcile before accepting grants. Explicitly measure the stale-policy interval. |
| Whole stack restarts | Read database, close expired intent, apply and verify current policy. Do not resurrect completed periods or refresh grants. |
| Database missing/corrupt on an existing install | Refuse grants and surface recovery instructions; never silently reset quota. Distinguish intentional first installation. |
| Clock unexpectedly changes | Recompute from UTC, preserve terminal records, record anomaly; no new quota from an already materialized occurrence. |

Use restart policies for processes that exit; health checks are observability and must not be mistaken for an automatic repair of a still-running hung process. The startup/recovery tests must expose this distinction. [Docker restart behavior](https://docs.docker.com/engine/containers/start-containers-automatically/)

**Build structure.** Implement under `vpn-filter/app/`. Suggested layout:

```text
app/
  cmd/focusd/
  internal/{policy,store,adguard,reconcile,httpapi}/
  web/
  migrations/
  deploy/{compose.yaml,adguard/,unbound/,colima/}
  scripts/focusctl
  tests/integration/
  config.example.yaml
  README.md
  LICENSE
```

Use Go’s HTTP server, embedded static assets and a maintained SQLite driver. Minimal dependencies; no frontend framework required. MIT-license original code and preserve dependency licenses. Pin Go, dependencies, images and API expectations; no `latest` in deployment. Support native CPU architecture. Start with a small dedicated VM allocation around one CPU and 1 GiB RAM, measure actual behavior and adjust rather than promise a footprint. Keep caches/logs bounded. Do not introduce Kubernetes, Redis, message queues or cloud CI as requirements.

**Implementation milestones.** Each milestone should produce reviewable code and the evidence listed, not only documentation.

1. **Connectivity spike.** Dedicated VM, AdGuard, Unbound. Host can resolve with explicit server selection over UDP and TCP. Block/unblock YouTube via API. Confirm portal TCP binding strategy. Record exact versions, VM address behavior, restart behavior and exclusion from the household LAN. No host DNS changes.
2. **Durable policy core.** Configuration, periods, grants, quotas, API adapter and reconciliation with an injectable clock. Unit/integration tests for concurrent requests, idempotency, expiry, schedule edits, daylight-saving transitions and failure recovery.
3. **Working portal.** Complete status/request/close flow with persistence. A real exception changes real DNS policy; no mocked enforcement in the delivered UI. Show uncertainty accurately.
4. **Host integration.** Reversible `focusctl`, health checks, backup and startup documentation. Exercise enable/disable first on an explicitly selected test network service or disposable setup. Prepare the live-laptop enable step without running it during unattended development.
5. **Local acceptance.** Test actual laptop resolver/browser behavior, sleep/wake, component failure and clean uninstall. Record which checks ran and which require the user’s live network switch. Leave a concise runbook.

**Acceptance checklist.** These are observable completion criteria, not permission to change host networking during tests.

- UDP and TCP DNS work from macOS; A/AAAA/HTTPS/SVCB and alias cases do not provide an untested path around the policy.
- YouTube and its tested playback domains are blocked during a period; unrelated sites still resolve. Outside the period they resolve normally.
- Grant enables only the requested configured service; a second configured test service stays blocked. New queries block after expiry/early closure once reconciliation completes.
- Three sequential YouTube grants, closed early between requests, exhaust the quota; the fourth is rejected. Concurrent same-service requests share one nonterminal grant. With multiple eligible services in a test fixture, concurrent requests cannot reserve more than the remaining slots. Duplicate request/replay never extends time or consumes another slot.
- Kill/restart around each API-write boundary; original deadlines and accounting survive, stale policy is corrected, no terminal record reopens.
- Sleep beyond expiry and reboot during a pass; no new ten-minute window. Record any stale DNS interval and cached-stream behavior honestly.
- Local portal origin checks reject cross-site mutations. No API credential or unexpected household-LAN listener is exposed.
- Enable is reversible; rollback handles partial failure; disable succeeds with Docker/VM offline and preserves newer user DNS changes.
- Restart does not require external image pulls or depend on the host resolving through a stopped VM. Recursion never loops back through the host.
- Data survives container replacement and VM restart. Backup/restore preserves consumed quotas and fixed deadlines.
- The UI and runbook state DNS-only limits, private-DNS/VPN bypasses and the controller-outage limitation.

**First deliverable for Sol.** Finish the connectivity spike, then a vertical slice: one scheduled period, YouTube block, one durable pass, expiry, and recovery after controller termination. Do not rebuild the abandoned multi-device network architecture. If platform behavior conflicts with the specified transport, show the evidence and a minimal correction before broadening scope.
