# VPN filter workspace

Work for this effort belongs in `vpn-filter/`.

- Design and handoff documents: `system-design/`.
- Canonical spec: `system-design/focus-local-sol-handoff.md`.
- Implementation: `app/`.
- The older network-wide brief is superseded; the MVP uses local DNS filtering on one laptop.

Keep deliverables in this project and set your working directory accordingly.

## Runtime correction — November 16, 2026

The user explicitly chose their existing Docker Desktop for personal use. Use Docker context `desktop-linux`. Do not install, start or recreate Colima/Lima or a dedicated VM. Publish DNS on `127.0.0.1:53` (TCP and UDP) and portal on loopback. Never stop Docker Desktop as part of project shutdown; stop only this Compose project. No host DNS changes until the explicit enable step.

Host service port convention: use ports 10000 and above for local web services. AdGuard dashboard/API: `127.0.0.1:10001` → container TCP 10001. Reserve 10002 for the future Focus portal. DNS is the protocol-required exception on TCP/UDP 53.
