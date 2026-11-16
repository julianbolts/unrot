#!/usr/bin/env python3
"""Generate local AdGuard configuration; never prints credentials or edits DNS."""
import os
from pathlib import Path
import secrets
import subprocess
import sys

root = Path(__file__).resolve().parents[1]
runtime = root / ".runtime"
os.umask(0o077)
runtime.mkdir(mode=0o700, exist_ok=True)
conf = runtime / "adguard-conf"
conf.mkdir(mode=0o700, exist_ok=True)
password_path = runtime / "adguard-password"
config_path = conf / "AdGuardHome.yaml"
if password_path.exists() or config_path.exists():
    sys.exit("Configuration already exists. Stop AdGuard and explicitly remove or archive the existing files before rotating credentials.")
password = secrets.token_hex(32)
result = subprocess.run(["/usr/sbin/htpasswd", "-niB", "-C", "12", "focus"], input=password+"\n", text=True, capture_output=True, check=True)
hashed = result.stdout.strip().split(":", 1)[1]
config = """http:
  address: 0.0.0.0:10001
users:
  - name: focus
    password: HASH
schema_version: 32
dns:
  bind_hosts: [0.0.0.0]
  port: 53
  upstream_dns: [172.29.53.3:53]
  bootstrap_dns: []
  fallback_dns: []
  upstream_timeout: 5s
  use_private_ptr_resolvers: false
  local_ptr_upstreams: []
  ratelimit: 0
  cache_size: 4194304
  cache_ttl_max: 30
  cache_optimistic: false
  refuse_any: true
querylog:
  enabled: false
  file_enabled: false
statistics:
  enabled: false
filters: []
whitelist_filters: []
user_rules: []
filtering:
  protection_enabled: true
  filtering_enabled: true
  blocking_mode: nxdomain
  blocked_response_ttl: 5
  safebrowsing_enabled: false
  parental_enabled: false
  safe_search:
    enabled: false
  blocked_services:
    schedule:
      time_zone: UTC
    ids: []
clients:
  persistent: []
  runtime_sources:
    whois: false
    arp: false
    rdns: false
    dhcp: false
    hosts: false
""".replace("HASH", hashed)
# Publish config last; partial generation never enables a service.
password_path.write_text(password + "\n")
password_path.chmod(0o600)
config_path.write_text(config)
config_path.chmod(0o600)
print("Generated fresh private AdGuard configuration and password under .runtime/. Username: focus. No DNS settings changed.")
