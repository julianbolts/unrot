# Docker Desktop runtime migration — 2026-11-16

User explicitly approved existing Docker Desktop for personal use. It is the only project runtime; use `--context desktop-linux`.

Completed: retired Focus Colima containers/VM/data disk/context; uninstalled Colima and Lima (no other installed dependents); removed their Focus-specific provisioning file and leftover Colima metadata/cache. Copied all three Focus images into Docker Desktop. Archived both AdGuard volume contents and generated runtime credentials privately in `app/backups/colima-retirement-2026-11-16/` (gitignored). There was no controller database. Unrelated Docker Desktop containers/volumes were preserved.

Updated Compose to publish only localhost TCP/UDP 53, tasks to use desktop-linux, and canonical spec/prompt/agent instructions. `docker compose config --quiet` passes. Host DNS remained the normal home-router resolver; no DNS or startup setting needed undoing. No Focus login agent was found.

The application is still an incomplete skeleton. No filter was started on Docker Desktop and no system DNS was changed. Regenerate/validate AdGuard bootstrap configuration and source allowlisting for Docker Desktop; do not reuse the archived Colima source-IP setting. Next test: explicit-server UDP/TCP DNS before any live enable operation. Do not treat the tasks referencing unimplemented scripts as usable commands.
