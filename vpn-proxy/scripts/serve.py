#!/usr/bin/env python3
"""Private foreground entry point started only by manual lifecycle command."""
import asyncio
import logging
import os
import signal
from pathlib import Path
import sys
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import config
from policy import load_rules, interception_patterns
from mitmproxy.options import Options
from mitmproxy.tools.dump import DumpMaster
from focus import Focus


async def main():
    os.umask(0o077)
    # No global or confdir YAML is loaded, no flow dumper or log output enabled.
    logging.disable(logging.CRITICAL)
    opts = Options(listen_host=config.PROXY_HOST, listen_port=config.PROXY_PORT,
                   confdir=str(ROOT / ".runtime/mitmproxy"),
                   allow_hosts=interception_patterns(load_rules(config.RULES)))
    master = DumpMaster(opts, with_termlog=False, with_dumper=False)
    master.options.update(connection_strategy="lazy", ssl_insecure=False, onboarding=False,
                          stream_large_bodies="1")
    focus = Focus()
    master.addons.add(focus)
    loop = asyncio.get_running_loop()
    for sig in (signal.SIGTERM, signal.SIGINT):
        loop.add_signal_handler(sig, master.shutdown)
    try:
        await master.run()
    finally:
        # Close listeners before the event loop exits. Existing client tasks are
        # cancelled by asyncio.run; do not wait indefinitely for browser tunnels.
        await master.addons.get("proxyserver").servers.update([])
        if focus.runner:
            await focus.runner.cleanup()
        for sig in (signal.SIGTERM, signal.SIGINT):
            loop.remove_signal_handler(sig)


if __name__ == "__main__":
    asyncio.run(main())
