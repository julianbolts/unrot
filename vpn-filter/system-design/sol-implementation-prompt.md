Implement the single-laptop Focus Local MVP described in:

vpn-filter/system-design/focus-local-sol-handoff.md

That file is the canonical spec and supersedes the older network-wide brief. Build in `vpn-filter/app/`. Start with the Docker Desktop DNS connectivity spike, then implement a working vertical slice: scheduled YouTube blocking, a durable ten-minute exception, three-pass quota, expiry and restart recovery.

Keep the scope local and small: Go portal/controller, SQLite, AdGuard Home, local Unbound, existing Docker Desktop context `desktop-linux`. No separate Wi-Fi, router work, device registry, VPN, browser extension, paid service or cloud runtime.

Prove host-to-localhost UDP and TCP DNS before relying on port publishing. Use Docker Desktop only; do not recreate Colima/Lima. Publish DNS on 127.0.0.1:53, TCP and UDP. Preserve unrelated containers and network settings. Normal development and tests must not change host DNS; provide a tested, reversible `focusctl enable/disable` and leave the live-laptop switch explicit. Do not claim unsupported browser redirects, per-tab exceptions, precise playback cutoff or fail-closed enforcement during a controller outage.

Follow the spec's state machines, failure contract and acceptance checklist. Pin dependencies, use meaningful tests, and report the evidence for completed checks and anything that still needs a live host-network test. Continue through implementation without repeatedly asking about routine choices already settled in the spec.
