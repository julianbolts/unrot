# Decisions to settle

Approved manual development startup, URL matching, extensible rule hosts, certificate setup, schedule and access/recharge behavior are in [spec.md](spec.md).

1. **Future multi-domain exceptions:** not a blocker for the single YouTube rule. YouTube apex/subdomains already share one rule and allowance. Before activating unrelated additional domains, decide whether a grant unlocks only the requested rule or every rule, and whether quota/recharge is shared. Until then, retain the single YouTube rule with all hosts/paths sharing a grant; an extensible rules list is required now, a generalized exception system is not.

Record answers directly in the spec and remove resolved questions here. No historical alternatives or archives.

2. **Routing refinement (optional):** current spec uses manual HTTP/HTTPS proxy settings, routing all proxied web traffic through mitmproxy without direct fallback. Hostname-selective PAC and fail-open routing are not selected. Decide separately if a narrower outage scope is wanted; do not infer consent from choosing launchd startup.
