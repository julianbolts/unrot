# Project instructions

This effort lives in `vpn-proxy/`.

Read `system-design/spec.md` and `system-design/decisions.md` before implementation. User answers override proposed defaults. Do not silently settle unanswered product questions.

Use native mitmproxy with a long-lived Python addon. Keep the small service list/schedule inline, exception state in memory, one running process. No database, container runtime, separate DNS filter, or policy microservice. Do not recreate earlier infrastructure or archives.

Use localhost ports 10001 for the proxy and 10002 for the local controls if needed; use the same values throughout documentation/configuration. Leave macOS DNS and Chrome Secure DNS settings unchanged. Proxy settings and certificate trust need explicit installation steps with exact restore/removal instructions; do not modify them as a side effect of normal tests.

No automatic commits. Keep certificate private keys/tokens/runtime files gitignored. Do not print them in chat or logs. Set your working directory to this project before running commands.
