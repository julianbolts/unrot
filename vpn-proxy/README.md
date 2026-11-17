# VPN Proxy

Local distraction filtering for Chrome on macOS, implemented as a native mitmproxy Python addon. The folder name is `vpn-proxy`; the initial transport is an explicit web proxy.

One process, inline service rules, in-memory exception counts/deadlines, and a custom block page. Native execution; no container, database, separate DNS resolver or policy microservice. Certificate-authority material survives restarts; exception state does not.

Canonical requirements: [system-design/spec.md](system-design/spec.md). Outstanding product decisions: [system-design/decisions.md](system-design/decisions.md). Implementation has not started. Do not treat example launch commands as installed functionality.
