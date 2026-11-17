"""Loopback portal in the proxy event loop. No access logs or traffic storage."""
from __future__ import annotations
import json
from pathlib import Path
import secrets
from aiohttp import web
import config

ORIGIN = f"http://{config.PROXY_HOST}:{config.CONTROL_PORT}"
HOST = f"{config.PROXY_HOST}:{config.CONTROL_PORT}"
WEB = Path(__file__).resolve().parent / "web"
SECURITY_HEADERS = {
    "Cache-Control": "no-store", "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY",
    "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
}


def create_app(policy, instance_id=""):
    csrf = secrets.token_urlsafe(32)
    rules = {r.id: r for r in policy.rules}

    @web.middleware
    async def protection(request, handler):
        # Reject DNS rebinding/Host ambiguity before any static/API response.
        if request.headers.getall("Host", []) != [HOST]:
            return web.Response(status=403, text="Invalid host", headers=SECURITY_HEADERS)
        if request.headers.get("Sec-Fetch-Site") == "cross-site" and request.path.startswith("/api/"):
            return web.Response(status=403, text="Cross-site API request", headers=SECURITY_HEADERS)
        try:
            response = await handler(request)
        except web.HTTPException as exc:
            exc.headers.update(SECURITY_HEADERS)
            raise
        response.headers.update(SECURITY_HEADERS)
        return response

    app = web.Application(middlewares=[protection], client_max_size=1024)

    def payload(target):
        return {**policy.snapshot(), "csrf_token": csrf, "target": target, "return_url": rules[target].return_url}

    async def state(request):
        target = request.query.get("target", config.GRANT_RULE_ID)
        if target not in rules:
            raise web.HTTPBadRequest(text="Unknown target")
        return web.json_response(payload(target))

    async def grant(request):
        if request.headers.getall("Origin", []) != [ORIGIN]:
            raise web.HTTPForbidden(text="Invalid origin")
        tokens = request.headers.getall("X-CSRF-Token", [])
        if len(tokens) != 1 or not secrets.compare_digest(tokens[0], csrf):
            raise web.HTTPForbidden(text="Invalid token")
        if request.content_type != "application/json":
            raise web.HTTPUnsupportedMediaType()
        try:
            data = await request.json()
        except (json.JSONDecodeError, UnicodeDecodeError):
            raise web.HTTPBadRequest(text="Invalid JSON")
        if not isinstance(data, dict) or set(data) != {"target"} or not isinstance(data["target"], str) or data["target"] not in rules:
            raise web.HTTPBadRequest(text="Unknown target")
        target = data["target"]
        success, error, _ = policy.grant(target)
        result = payload(target)
        if error:
            result["error"] = error
        return web.json_response(result, status=200 if success else 409)

    async def health(request):
        return web.json_response({"service": "unrot-vpn-proxy", "instance_id": instance_id})

    # Assets are loaded once at startup: no request-time disk reads or directory
    # traversal, and no accidental private files exposed by a static directory.
    assets = {}
    for name in ("index.html", "styles.css", "app.js", "todos.mjs", "assets/focus-poster.png"):
        path = WEB / name
        if path.is_file():
            mime = "text/html" if name.endswith("html") else "text/css" if name.endswith("css") else "image/png" if name.endswith("png") else "application/javascript"
            assets["/" if name == "index.html" else "/" + name] = (path.read_bytes(), mime)

    async def asset(request):
        if request.path not in assets:
            raise web.HTTPNotFound()
        body, mime = assets[request.path]
        return web.Response(body=body, content_type=mime)

    app.router.add_get("/api/state", state)
    app.router.add_post("/api/grant", grant)
    app.router.add_get("/health", health)
    app.router.add_get("/{path:.*}", asset)
    return app
