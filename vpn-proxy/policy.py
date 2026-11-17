"""Pure schedule/matching policy. One instance, shared by all tabs and controls."""
from __future__ import annotations
import ctypes
from dataclasses import dataclass
from datetime import datetime, time as daytime, timedelta, timezone
import math
import os
import re
import sys
import time
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo
import config

WEEKDAYS = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")


class Clock:
    """Elapsed clock includes suspend on macOS (mach_continuous_time)."""
    def __init__(self):
        if sys.platform == "darwin":
            lib = ctypes.CDLL("/usr/lib/libSystem.B.dylib")
            class Timebase(ctypes.Structure):
                _fields_ = [("numer", ctypes.c_uint32), ("denom", ctypes.c_uint32)]
            base = Timebase()
            lib.mach_timebase_info(ctypes.byref(base))
            lib.mach_continuous_time.restype = ctypes.c_uint64
            self._elapsed = lambda: lib.mach_continuous_time() * base.numer / base.denom / 1e9
        elif hasattr(time, "CLOCK_BOOTTIME"):
            self._elapsed = lambda: time.clock_gettime(time.CLOCK_BOOTTIME)
        else:
            raise RuntimeError("A suspend-aware elapsed clock is required")
        self._zone_signature = None
        self._zone = None

    def elapsed(self):
        return self._elapsed()

    def now(self):
        return datetime.now(timezone.utc)

    def zone(self):
        if config.TIMEZONE != "local":
            return ZoneInfo(config.TIMEZONE)
        # macOS changes this symlink when its named timezone changes. Checking it
        # is constant work; no subprocess or network request occurs in hooks.
        try:
            signature = (os.environ.get("TZ"), os.readlink("/etc/localtime"))
        except OSError:
            signature = (os.environ.get("TZ"), None)
        if signature != self._zone_signature or self._zone is None:
            try:
                import tzlocal
                self._zone = tzlocal.reload_localzone()
                if not isinstance(self._zone, ZoneInfo):
                    raise ValueError("Local timezone must have a name")
            except Exception:
                self._zone = ZoneInfo(config.FALLBACK_TIMEZONE)
            self._zone_signature = signature
        return self._zone


@dataclass(frozen=True)
class Rule:
    id: str
    host: str
    path: str

    @property
    def base_host(self):
        return self.host.removeprefix("*.")

    @property
    def host_pattern(self):
        # A leading wildcard includes the apex and any depth of subdomains.
        prefix = r"(?:[a-z0-9-]+\.)*" if self.host.startswith("*.") else ""
        return prefix + re.escape(self.base_host)

    def matches_host(self, host):
        return bool(host and re.fullmatch(self.host_pattern, host.lower()))

    def matches_path(self, path):
        return self.path == "/*" or self.path == path

    @property
    def return_url(self):
        # Never redirect to a literal wildcard or a user-supplied destination.
        path = "/" if self.path == "/*" else self.path
        return f"https://{self.base_host}{path}"


@dataclass(frozen=True)
class Occurrence:
    key: tuple
    start: datetime
    end: datetime


def load_rules(entries):
    result = []
    for item in entries:
        rule = Rule(item["id"], item["host"].lower(), item["path"])
        if not re.fullmatch(r"[a-z0-9][a-z0-9-]*", rule.id):
            raise ValueError("Invalid rule id")
        if not re.fullmatch(r"[a-z0-9]+(?:[.-][a-z0-9]+)*", rule.base_host):
            raise ValueError("Rules require an ASCII hostname with an optional leading *.")
        if (not rule.path.startswith("/") or any(c in rule.path for c in "?#\r\n\\")
                or ("*" in rule.path and rule.path != "/*")):
            raise ValueError("Rules require an exact absolute path or /*, without query/fragment")
        if any(r.id == rule.id or (r.host, r.path) == (rule.host, rule.path) for r in result):
            raise ValueError("Duplicate rule")
        result.append(rule)
    if not result:
        raise ValueError("At least one rule is required")
    return result


def interception_patterns(rules):
    return [rf"^{pattern}:[0-9]+$" for pattern in sorted({r.host_pattern for r in rules})]


def match_url(url, rules):
    try:
        parsed = urlsplit(url)
        if parsed.scheme.lower() not in {"http", "https"}:
            return None
        host, path = parsed.hostname, parsed.path or "/"
        return next((r for r in rules if r.matches_host(host) and r.matches_path(path)), None)
    except ValueError:
        return None


def validate_schedule(schedule):
    if set(schedule) != set(WEEKDAYS):
        raise ValueError("Schedule must specify all seven weekdays")
    result = {}
    for day, blocks in schedule.items():
        parsed = []
        for start, end in blocks:
            if not all(re.fullmatch(r"(?:[01][0-9]|2[0-3]):[0-5][0-9]", t) for t in (start, end)):
                raise ValueError("Schedule requires HH:MM times")
            a, b = daytime.fromisoformat(start), daytime.fromisoformat(end)
            if a >= b:
                raise ValueError("Blocks must end after they start on the same day")
            parsed.append((a, b))
        parsed.sort()
        if any(left[1] > right[0] for left, right in zip(parsed, parsed[1:])):
            raise ValueError("Schedule blocks overlap")
        result[day] = parsed
    return result


class Policy:
    def __init__(self, *, clock=None, rules=None, schedule=None, quota=None, access_minutes=None, recharge_minutes=None):
        self.clock = clock or Clock()
        self.rules = load_rules(config.RULES if rules is None else rules)
        self.schedule = validate_schedule(config.SCHEDULE if schedule is None else schedule)
        self.quota = config.EXCEPTIONS_PER_BLOCK if quota is None else quota
        self.access_minutes = config.ACCESS_MINUTES if access_minutes is None else access_minutes
        self.recharge_minutes = config.RECHARGE_MINUTES if recharge_minutes is None else recharge_minutes
        if isinstance(self.quota, bool) or not isinstance(self.quota, int) or self.quota <= 0:
            raise ValueError("Quota must be a positive integer")
        if any(isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v) or v <= 0 for v in (self.access_minutes, self.recharge_minutes)):
            raise ValueError("Durations must be positive finite minutes")
        ZoneInfo(config.FALLBACK_TIMEZONE)
        self.clock.zone()  # Validate timezone before listeners start.
        self.occurrence = None
        self.used = 0
        self.access_deadline = self.recharge_deadline = None
        self.access_ends_at = self.next_eligible_at = None

    def _refresh(self):
        now, elapsed, zone = self.clock.now(), self.clock.elapsed(), self.clock.zone()
        local = now.astimezone(zone)
        occurrence = None
        for index, (start, end) in enumerate(self.schedule[WEEKDAYS[local.weekday()]]):
            a = datetime.combine(local.date(), start, zone).astimezone(timezone.utc)
            b = datetime.combine(local.date(), end, zone).astimezone(timezone.utc)
            if a <= now < b:
                occurrence = Occurrence((zone.key, local.date(), index), a, b)
                break
        if (occurrence.key if occurrence else None) != (self.occurrence.key if self.occurrence else None):
            self.used = 0
            self.access_deadline = self.recharge_deadline = None
            self.access_ends_at = self.next_eligible_at = None
        self.occurrence = occurrence
        return now, elapsed, zone

    def snapshot(self):
        now, elapsed, zone = self._refresh()
        access = max(0, (self.access_deadline or elapsed) - elapsed) if self.occurrence else 0
        recharge = max(0, (self.recharge_deadline or elapsed) - elapsed) if self.occurrence else 0
        if self.occurrence:
            access = min(access, (self.occurrence.end - now).total_seconds())
        state = "outside_focus" if not self.occurrence else "access" if access > 0 else "recharging" if recharge > 0 else "exhausted" if self.used >= self.quota else "ready"
        return {"state": state, "remaining": self.quota - self.used, "quota": self.quota,
                "access_seconds": math.ceil(access), "recharge_seconds": math.ceil(recharge),
                "access_minutes": self.access_minutes, "recharge_minutes": self.recharge_minutes,
                "block_ends_at": self.occurrence.end.isoformat() if self.occurrence else None,
                "access_ends_at": self.access_ends_at.isoformat() if self.access_ends_at else None,
                "next_eligible_at": self.next_eligible_at.isoformat() if self.next_eligible_at else None,
                "server_time": now.isoformat(), "timezone": zone.key}

    def blocked(self, rule):
        state = self.snapshot()["state"]
        return state != "outside_focus" and (state != "access" or rule.id != config.GRANT_RULE_ID)

    def grant(self, target):
        # All callers run on the single event loop and this method never awaits;
        # allocation is atomic, including concurrent POSTs/double clicks.
        status = self.snapshot()
        if target != config.GRANT_RULE_ID or not any(r.id == target for r in self.rules):
            return False, "invalid_target", status
        if status["state"] == "access":
            return True, None, status
        if status["state"] != "ready":
            return False, status["state"], status
        now, elapsed = self.clock.now(), self.clock.elapsed()
        duration = min(self.access_minutes * 60, (self.occurrence.end - now).total_seconds())
        self.used += 1
        self.access_deadline = elapsed + duration
        self.recharge_deadline = self.access_deadline + self.recharge_minutes * 60
        self.access_ends_at = now + timedelta(seconds=duration)
        self.next_eligible_at = self.access_ends_at + timedelta(minutes=self.recharge_minutes)
        return True, None, self.snapshot()
