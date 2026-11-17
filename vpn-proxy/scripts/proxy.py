#!/usr/bin/env python3
"""Manual lifecycle only. Never modifies network settings, trust or launchd."""
from __future__ import annotations
import argparse
import fcntl
import http.client
import json
import os
from pathlib import Path
import secrets
import signal
import socket
import subprocess
import sys
import time
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import config
from policy import Policy
RUNTIME = ROOT / ".runtime"
STATE = RUNTIME / "process.json"
ORIGIN = f"http://{config.PROXY_HOST}:{config.CONTROL_PORT}"


def process_start(pid):
    result = subprocess.run(["/bin/ps", "-p", str(pid), "-o", "lstart="], capture_output=True, text=True)
    return result.stdout.strip() if result.returncode == 0 else None


def read_state():
    try:
        return json.loads(STATE.read_text())
    except (FileNotFoundError, ValueError):
        return None


def identity(state):
    if not state or not isinstance(state.get("pid"), int) or state["pid"] <= 1:
        return False
    if not state.get("started") or process_start(state["pid"]) != state["started"]:
        return False
    command = subprocess.run(["/bin/ps", "-p", str(state["pid"]), "-o", "command="], capture_output=True, text=True).stdout
    return str(ROOT / "scripts" / "serve.py") in command and state.get("instance_id", "not-a-token") in command


def health(state):
    try:
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        with opener.open(ORIGIN + "/health", timeout=0.5) as response:
            data = json.load(response)
        if data != {"service": "unrot-vpn-proxy", "instance_id": state["instance_id"]}:
            return False
        # A bound port alone is not proof that the policy hook is live. Ask the
        # addon itself through a genuine forward-proxy HTTP request.
        with socket.create_connection((config.PROXY_HOST, config.PROXY_PORT), timeout=0.5) as stream:
            stream.sendall(f"GET http://{config.PROXY_HOST}:{config.PROXY_PORT}/__unrot_health HTTP/1.1\r\nHost: {config.PROXY_HOST}:{config.PROXY_PORT}\r\nConnection: close\r\n\r\n".encode())
            response = http.client.HTTPResponse(stream)
            response.begin()
            return response.status == 200 and json.load(response) == data
    except (OSError, ValueError, http.client.HTTPException):
        return False


def status():
    state = read_state()
    if not identity(state):
        print("Stopped (or stale process record). Mac proxy settings are unchanged.")
        return 1
    ready = health(state)
    print(f"{'Ready' if ready else 'Running, not ready'}: PID {state['pid']}; proxy 127.0.0.1:10001; controls {ORIGIN}/")
    return 0 if ready else 2


def wait_for_ports(timeout=3):
    """Allow a bounded socket-release interval; never signal a port's owner."""
    deadline = time.monotonic() + timeout
    while True:
        occupied = None
        for port in (config.PROXY_PORT, config.CONTROL_PORT):
            with socket.socket() as probe:
                probe.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
                try:
                    probe.bind((config.PROXY_HOST, port))
                except OSError:
                    occupied = port
                    break
        if occupied is None:
            return
        if time.monotonic() >= deadline:
            raise RuntimeError(f"Port {occupied} is occupied; no process was stopped")
        time.sleep(0.05)


def start():
    state = read_state()
    if identity(state):
        return status()
    if not (ROOT / ".venv/bin/python").is_file():
        raise RuntimeError("Install project requirements in .venv first")
    if not (RUNTIME / "mitmproxy/mitmproxy-ca.pem").is_file():
        raise RuntimeError("Generate the project CA first; see README")
    wait_for_ports()
    Policy()  # Actionable config validation before the detached child starts.
    instance_id = secrets.token_hex(16)
    env = os.environ.copy()
    env["UNROT_INSTANCE_ID"] = instance_id
    env["PYTHONDONTWRITEBYTECODE"] = "1"
    # No traffic diagnostics persisted. Explicit settings prevent inherited
    # ~/.mitmproxy/config.yaml and network capture modes from being loaded.
    child = subprocess.Popen([str(ROOT / ".venv/bin/python"), str(ROOT / "scripts/serve.py"), instance_id], cwd=ROOT, env=env, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
    state = {"pid": child.pid, "started": None, "instance_id": instance_id}
    pending = STATE.with_name(f"process.{instance_id}.pending")
    committed = False
    try:
        for _ in range(30):
            state["started"] = process_start(child.pid)
            if state["started"]:
                break
            time.sleep(0.02)
        pending.write_text(json.dumps(state))
        pending.chmod(0o600)
        pending.replace(STATE)
        for _ in range(100):
            if child.poll() is not None:
                raise RuntimeError("Proxy exited during startup; check configuration, dependencies and ports")
            if health(state):
                result = status()
                if result == 0:
                    committed = True
                    return result
            time.sleep(0.1)
        raise RuntimeError("Proxy did not become ready; started process was stopped")
    finally:
        if not committed:
            # This Popen handle owns precisely the process we just launched;
            # cleanup must work even when state-file creation or ps failed.
            if child.poll() is None:
                child.terminate()
            try:
                child.wait(timeout=5)
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait()
            pending.unlink(missing_ok=True)
            try:
                recorded = read_state()
                if recorded and recorded.get("instance_id") == instance_id:
                    STATE.unlink(missing_ok=True)
            except OSError:
                pass


def stop():
    state = read_state()
    if not identity(state):
        print("No verified project process to stop. Mac proxy settings are unchanged.")
        return 0
    os.kill(state["pid"], signal.SIGTERM)
    for _ in range(100):
        if not identity(state):
            STATE.unlink(missing_ok=True)
            print("Stopped. Restore manual Mac proxy settings before browsing directly.")
            return 0
        time.sleep(0.05)
    # Recheck exact process identity immediately before forceful termination.
    if identity(state):
        os.kill(state["pid"], signal.SIGKILL)
    # SIGKILL delivery is asynchronous too: do not start a replacement until
    # this verified process has actually disappeared.
    for _ in range(100):
        if not identity(state):
            break
        time.sleep(0.05)
    else:
        raise RuntimeError("Old proxy has not exited; restart aborted")
    STATE.unlink(missing_ok=True)
    print("Stopped unresponsive project process. Mac proxy settings are unchanged.")
    return 0


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("start", "stop", "status", "restart"))
    args = parser.parse_args()
    if args.command == "status":
        return status()
    os.umask(0o077)
    RUNTIME.mkdir(mode=0o700, exist_ok=True)
    RUNTIME.chmod(0o700)
    with (RUNTIME / "lifecycle.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        if args.command == "restart":
            stop()
            return start()
        return {"start": start, "stop": stop, "status": status}[args.command]()


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (RuntimeError, ValueError, OSError) as exc:
        print(f"Proxy: {exc}", file=sys.stderr)
        raise SystemExit(2)
