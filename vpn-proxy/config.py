"""Edit configuration here; restart manually to apply and reset memory state."""
RULES = [{"id": "youtube-home", "host": "youtube.com", "path": "/"}]
SCHEDULE = {
    "mon": [("08:00", "17:00")], "tue": [("08:00", "17:00")],
    "wed": [("08:00", "17:00")], "thu": [("08:00", "17:00")],
    "fri": [("08:00", "17:00")], "sat": [], "sun": [],
}
EXCEPTIONS_PER_BLOCK = 3
ACCESS_MINUTES = 15
RECHARGE_MINUTES = 25
TIMEZONE = "local"
FALLBACK_TIMEZONE = "America/New_York"
PROXY_HOST = "127.0.0.1"
PROXY_PORT = 10001
CONTROL_PORT = 10002
# Additional rules are matched/intercepted but exception semantics for additional
# domains remain a product decision. Only this initial rule accepts grants.
GRANT_RULE_ID = "youtube-home"
