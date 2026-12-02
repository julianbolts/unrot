"""One long-lived addon; callbacks share Policy without threads or RPC."""
import asyncio
import os
import json
from urllib.parse import urlencode
from aiohttp import web
from mitmproxy import ctx, http
from mitmproxy.proxy.layers.tcp import TCPLayer
from urllib.parse import urlsplit
import config
from controls import create_app, ORIGIN, SECURITY_HEADERS
from policy import Policy, interception_patterns, match_url


class Focus:
    def __init__(self, policy=None):
        self.policy = policy or Policy()
        self.runner = None
        self.connects = {}

    def configure(self, updated):
        patterns = interception_patterns(self.policy.rules)
        if list(ctx.options.allow_hosts) != patterns:
            ctx.options.update(allow_hosts=patterns)

    async def running(self):
        self.runner = web.AppRunner(create_app(self.policy, os.environ.get("UNROT_INSTANCE_ID", "")), access_log=None, shutdown_timeout=1)
        try:
            await self.runner.setup()
            await web.TCPSite(self.runner, config.PROXY_HOST, config.CONTROL_PORT).start()
        except Exception:
            # Occupied controls port is fatal; never leave a silently half-ready
            # proxy running. Do not log exception text containing request data.
            ctx.master.shutdown()
            raise RuntimeError("Local controls failed to start") from None

    def http_connect(self, flow):
        self.connects[flow.client_conn.id] = (flow.request.host.lower(), flow.request.port)

    def client_disconnected(self, client):
        self.connects.pop(client.id, None)

    def next_layer(self, data):
        target = self.connects.get(data.context.client.id)
        if target and not any(rule.matches_host(target[0]) for rule in self.policy.rules):
            # mitmproxy allow_hosts also considers SNI and Host. Explicitly force
            # unmatched CONNECT destinations into opaque tunnels even if a client
            # supplies a misleading listed SNI/Host.
            data.layer = TCPLayer(data.context, ignore=True)

    def tls_clienthello(self, data):
        target = self.connects.get(data.context.client.id)
        if target and data.client_hello.sni and data.client_hello.sni.lower() != target[0]:
            data.ignore_connection = True

    def requestheaders(self, flow: http.HTTPFlow):
        if (flow.request.method == "GET" and flow.request.host == config.PROXY_HOST
                and flow.request.port == config.PROXY_PORT and flow.request.path == "/__unrot_health"):
            flow.response = http.Response.make(200, json.dumps({"service": "unrot-vpn-proxy", "instance_id": os.environ.get("UNROT_INSTANCE_ID", "")}).encode(), {**SECURITY_HEADERS, "Content-Type": "application/json"})
            return
        target = self.connects.get(flow.client_conn.id)
        try:
            host_header = flow.request.host_header
            header_host = urlsplit("//" + host_header).hostname if host_header else None
        except ValueError:
            header_host = None
        if (header_host and header_host != flow.request.host.lower()) or (target and target != (flow.request.host.lower(), flow.request.port)):
            flow.response = http.Response.make(421, b"Request authority mismatch", SECURITY_HEADERS)
            return
        rule = match_url(flow.request.url, self.policy.rules)
        if not rule or not self.policy.blocked(rule):
            # Proxy large uploads without buffering too.
            flow.request.stream = True
            return
        headers = {**SECURITY_HEADERS}
        document = flow.request.method == "GET" and flow.request.headers.get("Sec-Fetch-Mode") == "navigate" and flow.request.headers.get("Sec-Fetch-Dest") == "document"
        if document:
            # The blocked URL rides in the redirect so the portal can offer a retry;
            # the proxy keeps no record of it.
            headers["Location"] = ORIGIN + "/?" + urlencode({"rule": rule.id, "url": flow.request.url})
            flow.response = http.Response.make(303, b"", headers)
        else:
            headers["Content-Type"] = "text/plain; charset=utf-8"
            flow.response = http.Response.make(403, b"YouTube unavailable during focus time. Open http://127.0.0.1:10002/ for controls.\n", headers)

    def responseheaders(self, flow: http.HTTPFlow):
        if flow.response:
            flow.response.stream = True

    def done(self):
        # mitmproxy calls done after loop shutdown; socket teardown is completed
        # by process exit. On live addon reload schedule cleanup on the live loop.
        if self.runner:
            try:
                asyncio.get_running_loop().create_task(self.runner.cleanup())
            except RuntimeError:
                pass

