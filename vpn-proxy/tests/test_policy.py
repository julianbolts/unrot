from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo
import pytest
from policy import Policy, Clock, match_url, load_rules, interception_patterns


class FakeClock:
    def __init__(self, value="2026-11-16T14:00:00+00:00", zone="America/New_York"):
        self.wall = datetime.fromisoformat(value)
        self.tick = 1000
        self.tz = ZoneInfo(zone)
    def now(self): return self.wall
    def elapsed(self): return self.tick
    def zone(self): return self.tz
    def advance(self, seconds):
        self.wall += timedelta(seconds=seconds)
        self.tick += seconds


def test_exact_match_and_rule_derived_interception():
    rules = load_rules([{"id":"youtube-home","host":"youtube.com","path":"/"}, {"id":"other","host":"example.com","path":"/feed"}])
    for url in ("https://youtube.com", "https://YOUTUBE.com/", "http://youtube.com/?a=secret"):
        assert match_url(url, rules).id == "youtube-home"
    for url in ("https://www.youtube.com/", "https://youtube.com/watch?v=x", "https://youtube.com/shorts/1", "https://youtube.com/results?q=x", "https://youtube.com.evil/", "https://evil/?youtube.com/"):
        assert match_url(url, rules) is None
    assert match_url("https://example.com/feed?x=1", rules).id == "other"
    assert interception_patterns(rules) == [r"^example\.com:[0-9]+$", r"^youtube\.com:[0-9]+$"]


def test_schedule_exact_boundaries_weekends_and_new_block():
    c = FakeClock("2026-11-16T12:59:59+00:00")
    p = Policy(clock=c)
    assert p.snapshot()["state"] == "outside_focus"
    c.advance(1)
    assert p.snapshot()["state"] == "ready"
    p.grant("youtube-home")
    c.advance(9*3600)
    assert p.snapshot()["state"] == "outside_focus"
    c.advance(15*3600)
    assert p.snapshot()["remaining"] == 3
    assert p.snapshot()["state"] == "ready"
    c.wall = datetime.fromisoformat("2026-11-21T14:00:00+00:00")
    assert p.snapshot()["state"] == "outside_focus"


def test_three_passes_duplicate_sleep_and_exact_recharge():
    c = FakeClock(); p = Policy(clock=c)
    for remaining in (2, 1, 0):
        ok, _, state = p.grant("youtube-home")
        assert ok and state["remaining"] == remaining
        deadline = p.access_deadline
        c.advance(10)
        assert p.grant("youtube-home")[0]
        assert p.access_deadline == deadline and p.used == 3-remaining
        c.advance(890)
        assert p.snapshot()["state"] == "recharging"
        assert not p.grant("youtube-home")[0]
        c.advance(1499)
        assert not p.grant("youtube-home")[0]
        c.advance(1)
    assert p.snapshot()["state"] == "exhausted"
    assert not p.grant("youtube-home")[0]
    # Restart explicitly resets memory.
    assert Policy(clock=c).snapshot()["remaining"] == 3


def test_elapsed_ignores_wall_adjustments_and_named_zone_change_resets():
    c=FakeClock(); p=Policy(clock=c); p.grant("youtube-home")
    c.wall -= timedelta(minutes=30)
    c.tick += 900
    assert p.snapshot()["state"] == "recharging"
    c.tz=ZoneInfo("America/Puerto_Rico")
    assert p.snapshot()["state"] == "ready"
    assert p.snapshot()["remaining"] == 3


def test_end_truncates_grant_and_new_block_discards_recharge():
    c=FakeClock("2026-11-16T21:59:00+00:00"); p=Policy(clock=c)
    assert p.grant("youtube-home")[2]["access_seconds"] == 60
    c.advance(60)
    assert p.snapshot()["state"] == "outside_focus"
    c.advance(15*3600)
    assert p.snapshot()["state"] == "ready"
    assert p.grant("youtube-home")[0]


def test_multiple_blocks_same_day():
    schedule={day:[] for day in ("mon","tue","wed","thu","fri","sat","sun")}
    schedule["mon"]=[("08:00","09:00"),("09:00","10:00")]
    c=FakeClock("2026-11-16T13:59:59+00:00"); p=Policy(clock=c,schedule=schedule)
    p.grant("youtube-home"); c.advance(1)
    assert p.snapshot()["state"] == "ready" and p.used == 0


def test_dst_named_zone_boundaries():
    schedule={day:[("08:00","17:00")] for day in ("mon","tue","wed","thu","fri","sat","sun")}
    for date in ("2026-03-08T11:59:59+00:00", "2026-11-01T12:59:59+00:00"):
        c=FakeClock(date); p=Policy(clock=c,schedule=schedule)
        assert p.snapshot()["state"] == "outside_focus"
        c.advance(1)
        assert p.snapshot()["state"] == "ready"


@pytest.mark.parametrize("kwargs", [{"quota":0},{"quota":1.1},{"access_minutes":0},{"recharge_minutes":-1},{"access_minutes":float("nan")},{"schedule":{"mon":[]}}])
def test_invalid_config(kwargs):
    with pytest.raises(ValueError): Policy(clock=FakeClock(), **kwargs)


def test_native_suspend_aware_clock_advances():
    c=Clock()
    assert c.elapsed() > 0
    assert c.elapsed() >= c.elapsed()-0.1


def test_wildcard_matches_apex_and_subdomains_with_safe_boundaries():
    import re
    rules = load_rules([{"id": "youtube-home", "host": "*.youtube.com", "path": "/"}])
    pattern = interception_patterns(rules)[0]
    for host in ("youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "a.b.youtube.com"):
        assert match_url(f"https://{host}/?x=1", rules) is rules[0]
        assert rules[0].matches_host(host.upper())
        assert re.fullmatch(pattern, host + ":443")
        for path in ("/watch?v=x", "/shorts/1", "/results?q=x", "/youtubei/v1/browse"):
            assert match_url(f"https://{host}{path}", rules) is None
    for host in ("notyoutube.com", "youtube.com.evil", "www.youtube.com.evil", "youtube-nocookie.com", "googlevideo.com"):
        assert match_url(f"https://{host}/", rules) is None
        assert not re.fullmatch(pattern, host + ":443")
    assert rules[0].return_url == "https://youtube.com/"


@pytest.mark.parametrize("host", ["*", "*youtube.com", "foo.*.youtube.com", "*.*.youtube.com", "*."])
def test_rejects_unsupported_wildcard_syntax(host):
    with pytest.raises(ValueError):
        load_rules([{"id": "bad", "host": host, "path": "/"}])


def test_all_host_and_path_variants_share_access_and_recharge():
    clock = FakeClock()
    policy = Policy(clock=clock)
    variants = [match_url(f"https://{host}{path}", policy.rules) for host in
                ("youtube.com", "www.youtube.com", "m.youtube.com", "a.b.youtube.com")
                for path in ("/", "/watch?v=x", "/shorts/1", "/results?q=x", "/youtubei/v1/browse")]
    assert all(rule and policy.blocked(rule) for rule in variants)
    assert policy.grant("youtube-home")[0]
    assert all(not policy.blocked(rule) for rule in variants)
    assert policy.used == 1
    clock.advance(900)
    assert all(policy.blocked(rule) for rule in variants)
    assert policy.snapshot()["state"] == "recharging"


def test_all_paths_rule_has_safe_canonical_return_url():
    rules = load_rules([{"id": "youtube-home", "host": "*.youtube.com", "path": "/*"}])
    assert rules[0].return_url == "https://youtube.com/"
    for path in ("", "/", "/watch?v=x", "/shorts/1", "/a/b/c", "/%2Ffoo", "/youtubei/v1/browse"):
        assert match_url(f"https://www.youtube.com{path}", rules) is rules[0]
    assert match_url("https://youtube.com.evil/watch", rules) is None
    assert match_url("https://example.com/?url=youtube.com/watch", rules) is None
    assert match_url("ftp://youtube.com/watch", rules) is None


@pytest.mark.parametrize("path", ["*", "/watch*", "/foo/*", "/**", "/*?q=1"])
def test_rejects_unsupported_path_patterns(path):
    with pytest.raises(ValueError):
        load_rules([{"id": "bad", "host": "youtube.com", "path": path}])
