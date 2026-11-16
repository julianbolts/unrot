# Focus network — implementation brief

Superseded by [Focus Local — implementation handoff for Sol](focus-local-sol-handoff.md). Retained as historical context; the current scope is one laptop with local DNS filtering, without a separate Wi-Fi network or gateway.

Draft • November 16, 2026 • Proposed design; implementation and device testing have not started.

Build a dedicated Focus Wi-Fi network with scheduled DNS blocking and a local page for requesting temporary exceptions. OpenWrt handles networking, AdGuard Home applies DNS policy, and a small controller owns schedules, quotas, exceptions, and recovery. Everything runs on local hardware or a VM.

**Proposed first-release behavior.** Your laptop and phone join Focus Wi-Fi; your girlfriend’s devices use the existing network. Each work period permits three exceptions shared across your devices. One exception enables one service, such as YouTube, on the requesting device for up to ten minutes, capped at the end of the work period. It applies to all tabs and apps on that device. These quota and duration values are defaults to confirm, not existing requirements beyond the proposed three exceptions.

Blocked HTTPS navigation shows the browser’s connection error. You open a bookmarked local portal to request access. Seamless replacement of arbitrary HTTPS pages would require a different design; AdGuard documents the certificate limitation in its [FAQ](https://adguard-dns.io/kb/adguard-home/faq/).

**System diagram.** Solid arrows carry client traffic; dashed arrows configure or persist policy. The gateway is a single logical appliance; all components can initially live on one machine.

```mermaid
flowchart TB
    yours[Your laptop and phone] --> wifi[Focus Wi-Fi / isolated subnet]
    girlfriend[Girlfriend's devices] --> home[Existing home router]
    wifi --> fw
    home --> internet[Internet]
    subgraph box[Focus gateway: local hardware or VM]
        fw[OpenWrt routing, DHCP and firewall]
        dns[AdGuard Home: DNS filtering]
        recursive[Unbound: recursive DNS]
        portal[Local portal and controller]
        db[(SQLite: durable policy and grants)]
        fw -->|DNS, original client IP retained| dns
        dns -->|Allowed lookups| recursive
        fw -->|Local portal requests| portal
        portal -.->|Read and write| db
        portal -.->|Apply and verify policies| dns
        portal -.->|Refresh forwarding safety lease| fw
    end
    fw -->|Permitted application traffic| home
    recursive -->|DNS recursion through home router| home
```

AdGuard Home handles domain lookups; ordinary website/video traffic goes through the router directly. The portal is not a web proxy and is not involved in every DNS request.

Use local Unbound for recursion so the system does not require a hosted recursive-DNS or filtering service. It still contacts the public DNS hierarchy as part of ordinary Internet resolution. [Unbound documentation](https://unbound.docs.nlnetlabs.nl/en/latest/use-cases/home-resolver.html) Bind Unbound to loopback so clients cannot query it around the filter. Keep optional remote reputation/parental lookup features disabled and serve portal assets locally. Resolve `focus.home.arpa` locally to the gateway for the portal bookmark.

**Network and identity.** Use a distinct subnet, for example `192.168.50.0/24`, with the gateway at `.1`. Advertise AdGuard Home directly as the DNS server and redirect outbound TCP/UDP port 53 from this subnet to it. Preserve the requesting IP; placing a forwarding resolver in front of AdGuard would collapse client identity. [OpenWrt’s AdGuard Home guide](https://openwrt.org/docs/guide-user/services/dns/adguard-home)

For the MVP, disable IPv6 forwarding and advertisements on the Focus network, then add dual-stack support after testing equivalent policy and device identification. Block external TCP/UDP 853. Arbitrary DNS-over-HTTPS, VPNs, cellular data, and switching Wi-Fi remain bypasses; this is voluntary friction on your own devices. Where necessary, a one-time device network setting disables private DNS or relay features. Filtering configuration remains central.

Register each device with an owner and a reserved IPv4 address outside the dynamic DHCP pool. Match portal requests to the actual peer IP and the registered DHCP binding; reject a claimed device ID that does not match. Use a fixed private Wi-Fi address for this SSID where the OS supports it. An unfamiliar or rotated address receives the baseline restriction and cannot request an exception until enrolled. Remove stale overrides before reassigning addresses. IP/MAC identification is adequate for this cooperative home use, not protection against deliberate spoofing.

Run dnsmasq for DHCP, with AdGuard clients identified by reserved IP. AdGuard’s MAC-based identification requires AdGuard itself to provide DHCP, so this design does not depend on that feature. [Client documentation](https://adguard-dns.io/kb/adguard-home/clients/)

**Policy ownership.** The controller is the sole writer of work schedules and service-blocking policy. AdGuard’s independent pause schedules remain empty. One source of time policy prevents the portal and DNS server from disagreeing.

Use a dedicated AdGuard instance reachable only from Focus and local management. During work, its global baseline blocks the configured service set; unknown clients inherit that baseline. Registered devices receive explicit service lists with any valid exception removed. Outside work, both global and registered-device distraction lists are empty. Other protection, if added later, has separate rules and is unaffected by an exception.

The adapter uses `/control/blocked_services/update`, `/control/clients/update`, and read-back operations. `/control/filtering/check_host` with the client IP checks representative service domains. Pin a tested AdGuard release and validate its request schema before implementation; the upstream API is versioned and can change. [AdGuard API specification](https://github.com/AdguardTeam/AdGuardHome/blob/master/openapi/openapi.yaml)

The policy calculation is:

```text
if outside a work period:
    desired_distraction_blocks = empty
else:
    desired_distraction_blocks = configured_services - valid_grants_for_device

valid grant = matching owner, device and service
              + state APPLYING or ACTIVE
              + now < expires_at
              + its work period is still current
```

`APPLYING` is included because a timed-out API call may already have changed DNS policy. The UI reports success only after verification. A grant in `CLOSING` never authorizes access. If reconciliation cannot establish a consistent configuration, the forwarding safety lease described below expires.

**Normal request lifecycle.** This diagram assumes a fresh lookup. A browser or OS cache can skip DNS, and an existing connection can continue without another lookup.

```mermaid
sequenceDiagram
    participant B as Browser or app
    participant D as AdGuard Home
    participant U as Local Unbound
    participant W as Website
    B->>D: DNS query with original client IP
    D->>D: Evaluate installed service policy
    alt Domain blocked for this device
        D-->>B: NXDOMAIN
        Note over B: Browser shows connection error; user opens portal bookmark
    else Domain allowed
        D->>U: Resolve domain, if not cached
        U-->>D: DNS answer
        D-->>B: DNS answer
        B->>W: HTTPS through Focus gateway and home router
        W-->>B: Page or media
    end
```

Start with a blocked-response TTL around five seconds, and evaluate a short positive-answer TTL cap on this dedicated resolver. Check A, AAAA, HTTPS/SVCB and aliases in the integration spike. AdGuard exposes blocking modes and TTL controls in its [configuration](https://adguard-dns.io/kb/adguard-home/configuration/). Client caches may impose their own timing; server cache clearing does not clear a phone’s cache. Expiry means fresh DNS decisions are blocked again, not that playing media stops at an exact second.

**Exception request lifecycle.** The portal displays the current period, identified device, remaining quota, active exception countdown, and enforcement status. Initial actions: request a pass and end it early. No arbitrary URL or duration input is necessary for the first release.

```mermaid
sequenceDiagram
    participant B as Portal in browser
    participant C as Controller
    participant S as SQLite
    participant D as AdGuard Home
    B->>C: POST /api/grants with service and idempotency key
    C->>C: Validate session, peer IP, period and service
    C->>S: Transaction: reserve quota and create PENDING grant
    S-->>C: Commit grant and fixed deadline
    C-->>B: 202 Accepted with grant ID
    C->>S: Persist APPLYING before any external mutation
    C->>D: Apply desired client policy
    C->>D: Read back and check representative domains
    D-->>C: Policy confirmed
    C->>S: Mark ACTIVE and record verification
    B->>C: GET /api/status
    C-->>B: Access enabled until deadline
    Note over B,D: User retries YouTube; cached errors may take time to clear
    C->>S: At deadline: persist CLOSING
    C->>D: Remove exception and apply current baseline
    C->>D: Verify resulting policy
    D-->>C: Policy confirmed
    C->>S: Mark CLOSED
```

Persist `expires_at = min(accepted_at + 10 minutes, period.ends_at)`. Retries and restarts never extend it. A slow activation reduces usable time; this is an intentional initial simplification.

Quota allocation happens in a serialized SQLite transaction, shared by all devices belonging to the owner. A repeated idempotency key returns the same grant; reusing the key for different inputs is rejected. Permit at most one nonterminal grant per device/service. A second click returns that grant without extending it. Reject requests without an active period, sufficient quota, a registered device, or healthy enforcement.

**Persisted state machine: work period.** Store the period’s actual UTC boundaries and a snapshot of its schedule, quota and duration settings.

```mermaid
stateDiagram-v2
    [*] --> SCHEDULED
    SCHEDULED --> ACTIVE: start reached
    SCHEDULED --> ENDED: entire period missed during downtime
    SCHEDULED --> CANCELLED: future schedule changed
    ACTIVE --> ENDED: end reached
    ENDED --> [*]
    CANCELLED --> [*]
```

Calculate eligibility from `starts_at <= now < ends_at`; a stale persisted `ACTIVE` label is not sufficient. Store the schedule timezone, initially `America/New_York`, and materialize unique occurrences so rebooting does not reset quotas. Reject overlapping periods in the MVP. Schedule edits affect future periods. Define daylight-saving behavior explicitly: shift a nonexistent boundary forward to a valid time; for an ambiguous boundary use the earlier start and later end. One local occurrence gets one quota, including during a repeated clock hour.

**Persisted state machine: exception grant.** This distinguishes an approved request from a verified network change.

```mermaid
stateDiagram-v2
    [*] --> PENDING: reserve one slot
    PENDING --> APPLYING: persist attempt before API write
    PENDING --> VOID: cancelled or expired before attempt
    APPLYING --> ACTIVE: policy verified before deadline
    APPLYING --> APPLYING: uncertain result; reconcile same grant
    APPLYING --> CLOSING: deadline, cancellation or abort
    ACTIVE --> CLOSING: deadline, cancellation or period ends
    CLOSING --> CLOSING: removal unconfirmed; retry
    CLOSING --> CLOSED: current baseline verified
    VOID --> [*]
    CLOSED --> [*]
```

`PENDING` reserves quota. `APPLYING` consumes it conservatively because a crash may occur after a successful write but before its acknowledgment is recorded. `ACTIVE`, `CLOSING`, and `CLOSED` remain consumed; `VOID` releases a reservation only when no attempt began. Automatic refunds after an attempted mutation are deferred: a timeout alone cannot prove that no access was granted.

At the end of a work period, closing a grant restores the *current* baseline, which normally permits access outside work. It must not blindly re-enable the previous work block. Terminal grants never reopen.

**Persisted state machine: policy synchronization.** Keep this separate from grants so the portal can show a failure to apply an otherwise valid decision.

```mermaid
stateDiagram-v2
    [*] --> DIRTY
    DIRTY --> APPLYING: controller takes latest desired revision
    APPLYING --> SYNCED: read back and probes match
    APPLYING --> DEGRADED: timeout, mismatch or failure
    DEGRADED --> APPLYING: bounded retry
    SYNCED --> DIRTY: time boundary, grant, config or drift
    SYNCED --> DIRTY: controller restart
```

Store desired revision/hash, last verified revision/hash, last successful verification time and last error. On restart, invalidate any prior verification. One reconciler serializes policy writes, coalesces changes, and refuses to mark an old revision synced if newer work arrived. SQLite transactions and AdGuard API writes are not atomic together; persistent intent, idempotent writes, and read-back are the recovery mechanism. A periodic reconciliation loop catches missed timers and configuration drift.

**Durable records.** SQLite on persistent storage is the source of truth. AdGuard configuration is an applied projection that can be rebuilt.

| Record | Essential fields |
|---|---|
| Owner | ID; local authentication credentials/session references |
| Device | ID; owner ID; label; reserved IPv4; Wi-Fi MAC/binding; enrollment status |
| Policy | Version; timezone; weekly intervals; service IDs; grant duration; period quota |
| Work period | ID; schedule occurrence key; settings snapshot; start/end UTC; state |
| Grant | ID; period/owner/device/service; idempotency key and input hash; state; accepted/applied/expiry/closed times; close reason |
| Policy sync | Desired and verified revisions/hashes; state; verification time; error |
| Audit event | Timestamp; actor/device; grant or policy ID; transition/reason |

Derive remaining quota from grant states in the transaction; do not maintain a separate mutable counter. Do not persist a ticking countdown or a second device-level allowed/blocked state. Those are derived from records, deadlines and sync status. Store essential records on actual persistent storage, not OpenWrt’s temporary `/var` filesystem. Limit DNS query logs to short diagnostic retention.

**Recovery and failure behavior.** A database deadline alone cannot undo an AdGuard override while the controller is down. Include a small gateway safety mechanism before enabling real exceptions: forwarding from Focus requires a short-lived nftables lease, refreshed only after a successful reconciliation. As an initial target, refresh every ten seconds with a maximum thirty-second lifetime, shortened to the next policy boundary. Never let client traffic refresh the lease. [nftables timed-set mechanism](https://wiki.nftables.org/wiki-nftables/index.php/Element_timeouts)

The firewall starts with the lease absent. The controller verifies the clock, loads durable state, closes expired grants, applies current policy, verifies it, then opens forwarding. Unknown API results or failed verification stop renewals. A local privileged helper can own only the lease operation; the portal process need not have broad firewall privileges.

If that lease expires, Focus Internet forwarding pauses while DHCP, local DNS and the portal remain reachable where their services are healthy. The normal home network is unaffected. This is a proposed reliability tradeoff: an outage causes temporary loss of Focus Internet rather than an indefinite exception. Apply the gate in both forwarding directions before established-connection accepts, and disable flow offloading for affected traffic so existing flows cannot bypass it. Validate firewall reload and reboot behavior. Buffered media may still play.

Healthy expiry still uses DNS policy and does not promise a hard video cutoff. The safety gate addresses lost control of policy; it is not a per-site packet filter. Any later attempt to terminate only YouTube connections would require separate work on IP sharing, QUIC and active connection tracking.

On unreliable time after reboot, keep the gate closed until time is established. Use UTC deadlines, timezone-aware schedule expansion and monotonic runtime timers; recompute on clock changes. Recovery must never create a fresh ten-minute window from an old grant.

**Implementation shape.** Use a small Go daemon with embedded HTML/CSS/JavaScript, SQLite migrations, an AdGuard adapter and a gateway lease helper. One binary can serve the portal and run the scheduler/reconciler. All assets are local. Use an explicit open-source license for the custom code. Run under procd on OpenWrt or systemd in the VM; keep the database and configuration on a persistent volume.

Suggested modules: `policy` for pure schedule/grant evaluation; `store` for transactions and migrations; `adguard` for the pinned API adapter; `reconcile` for applying and verifying desired state; `gateway` for the safety lease; and `portal` for the local interface and endpoints.

| Endpoint | Responsibility |
|---|---|
| `GET /api/status` | Identified device, current period, quota, grants and enforcement health |
| `POST /api/grants` | Request a configured service with an idempotency key |
| `GET /api/grants/{id}` | Observe pending, active or closing status |
| `POST /api/grants/{id}/close` | End a grant early without refunding consumed quota |
| Local administration | Enroll devices and edit future policy; initially CLI/configuration |

Authenticate portal sessions locally; derive grant ownership on the server. Require CSRF protection and same-origin requests for mutations, validate the Host header against DNS rebinding, and keep AdGuard credentials off the browser. Prefer a stable local HTTPS origin if existing home TLS is available. An HTTP-only prototype must remain on the trusted Focus network and carries a local confidentiality tradeoff; choose the final local TLS/enrollment arrangement before household deployment.

**Implementation sequence and acceptance gates.** Start on an existing VM with two test clients or network namespaces. A VM needs a routed Focus interface or VLAN; putting it on the main LAN alone does not route phone traffic through it. An access point is still needed for real Wi-Fi clients. Choose the final router and storage after verifying available hardware; the delivered bill of materials, including power and any access point, must remain at or below $150.

1. **Prove DNS and network behavior.** Pin AdGuard; verify service definitions, global/client override precedence, source-IP preservation, query types and cache behavior. One test client blocks YouTube, another receives an exception, and a client on the normal network resolves normally. Record effects on browser playback and the phone app. This gate precedes portal polish.
2. **Build policy and persistence.** Implement period materialization, the grant state machine, transactional quota allocation and idempotency. Test concurrent requests from laptop and phone, duplicate retries, daylight-saving transitions and restart recovery. At most three charged/reserved grants can exist per period at the proposed default.
3. **Integrate application and recovery.** Add serialized API writes, read-back, representative policy checks, drift detection and the forwarding lease. Kill the process before and after each external write; test timeouts, stale overrides, power loss and firewall reload. Recovery retains the original deadlines and never resurrects terminal grants.
4. **Build the portal.** Show a single service action, remaining passes, actual activation/closing status, and a countdown after verification. Cover exhausted quota, unknown device, out-of-period and unavailable enforcement states. Check the interface on the actual phone and laptop.
5. **Package and pilot.** Install boot services, persistent storage, local authentication and backup/restore. Test an entire work period, including existing streams at the boundaries, DNS bypass settings and household network isolation. Confirm observed limits match the portal copy before daily use.

The first implementation target is a vertical slice: one period, two registered clients, YouTube blocking, one durable timed exception, and verified recovery after killing the controller. Router model, phone OS, laptop OS and available VM/access-point hardware determine the deployment details; they do not block implementing the policy engine and adapter spike.
