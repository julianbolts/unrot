"""Edit configuration here; restart manually to apply and reset memory state."""
# Path /* matches all paths. Leading *. matches the base domain and all subdomains as one shared rule.
RULES = [
    {"id": "youtube-main", "host": "*.youtube.com", "path": "/*"},
    # Synthetic playback URL example: https://rr4---sn-7fed56d3.googlevideo.com/videoplayback?expire=1705238390&...

    # TODO: need to support multiple id's for grants OR allow a rule to have many host/path pairs...
    # {"id": "youtube-playback", "host": "*.googlevideo.com", "path": "/videoplayback"}
]
SCHEDULE = {
    "mon": [("00:00", "04:00"), ("08:00", "17:00"), ("22:15", "23:59")], 
    "tue": [("00:00", "04:00"), ("08:00", "17:00"), ("22:15", "23:59")],
    "wed": [("00:00", "04:00"), ("08:00", "17:00"), ("22:15", "23:59")], 
    "thu": [("00:00", "04:00"), ("08:00", "17:00"), ("22:15", "23:59")],
    "fri": [("00:00", "04:00"), ("08:00", "17:00"), ("22:15", "23:59")], 
    "sat": [("00:00", "04:00"), ("22:15", "23:59")], 
    "sun": [("00:00", "04:00"), ("22:15", "23:59")],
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
GRANT_RULE_ID = "youtube-main"
