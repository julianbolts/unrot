#!/usr/bin/env python3
"""Create a project-local mitmproxy-compatible CA. Never installs trust."""
import os
from pathlib import Path
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]
CA_DIR = ROOT / ".runtime" / "mitmproxy"
os.umask(0o077)
CA_DIR.mkdir(parents=True, mode=0o700, exist_ok=True)
CA_DIR.parent.chmod(0o700)
CA_DIR.chmod(0o700)
bundle = CA_DIR / "mitmproxy-ca.pem"
cert = CA_DIR / "mitmproxy-ca-cert.pem"
cer = CA_DIR / "mitmproxy-ca-cert.cer"
if any(p.exists() for p in (bundle, cert, cer)):
    raise SystemExit("CA files already exist. Reuse them; remove old trust explicitly before an intentional rotation.")
def run(*args):
    return subprocess.run(args, check=True, capture_output=True).stdout
with tempfile.TemporaryDirectory(prefix="generate-", dir=CA_DIR) as temp:
    temp = Path(temp)
    config, key, public = temp / "openssl.cnf", temp / "key.pem", temp / "cert.pem"
    config.write_text("""[req]
prompt = no
distinguished_name = dn
x509_extensions = ca_extensions
[dn]
CN = Unrot VPN Proxy Local CA
O = Unrot Local Development
[ca_extensions]
basicConstraints = critical, CA:true, pathlen:0
keyUsage = critical, digitalSignature, keyCertSign, cRLSign
subjectKeyIdentifier = hash
authorityKeyIdentifier = keyid:always
""")
    run("/usr/bin/openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-sha256", "-days", "1095", "-config", str(config), "-keyout", str(key), "-out", str(public))
    run("/usr/bin/openssl", "verify", "-CAfile", str(public), str(public))
    cert_key = run("/usr/bin/openssl", "x509", "-in", str(public), "-pubkey", "-noout")
    private_key = run("/usr/bin/openssl", "pkey", "-in", str(key), "-pubout")
    if cert_key != private_key:
        raise SystemExit("Generated key does not match certificate")
    bundle.write_bytes(key.read_bytes() + public.read_bytes())
    cert.write_bytes(public.read_bytes())
    cer.write_bytes(public.read_bytes())
for p in (bundle, cert, cer):
    p.chmod(0o600)
print("Created project-local CA. Nothing added to macOS trust; no proxy or DNS settings changed.")
print("Public certificate:", cert)
print(run("/usr/bin/openssl", "x509", "-in", str(cert), "-noout", "-subject", "-dates", "-fingerprint", "-sha256").decode().strip())
