# Focus Local development status

Use existing Docker Desktop with explicit context `desktop-linux`. The controller/portal and `scripts/focusctl` are not implemented. Tasks referencing those missing scripts remain future interfaces.

Fresh AdGuard files are generated with `python3 scripts/bootstrap-adguard.py`. The generator refuses to overwrite existing credentials. It uses the macOS htpasswd utility with bcrypt, passing the password through stdin. Username: `focus`. Password: `.runtime/adguard-password`. Configuration: `.runtime/adguard-conf/AdGuardHome.yaml`. These files are private and gitignored; do not commit or print credentials into chat/logs.

Compose mounts the generated configuration directory. AdGuard DNS is published only on `127.0.0.1:53` for TCP/UDP; the AdGuard dashboard/API is available at `http://127.0.0.1:10001` (host TCP 10001 → container 10001). There are initially no blocked services. Ordinary startup: `docker --context desktop-linux compose -f deploy/compose.yaml up -d --build`. First validate explicit-server DNS before enabling any system DNS setting. Do not change system DNS yet.

No Colima source-IP allowlist is retained. Localhost-only publication limits host access, and the internal Docker network is project-owned. Do not add LAN port bindings. Unbound accepts only the project subnet and recurses directly; it does not forward to the host resolver.

See `../system-design/focus-local-sol-handoff.md` for the current specification. Stop only this Compose project, never Docker Desktop itself.
