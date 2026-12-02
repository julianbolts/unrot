from mitmproxy.test import tflow
from mitmproxy import http
from focus import Focus
from policy import Policy
from test_policy import FakeClock
from config import GRANT_RULE_ID as GRANT
from urllib.parse import parse_qs, urlsplit


def flow(url, document=True):
    f=tflow.tflow()
    f.request=http.Request.make('GET',url)
    f.response=None
    if document:
        f.request.headers.update({'Sec-Fetch-Mode':'navigate','Sec-Fetch-Dest':'document'})
    return f


def test_redirect_is_local_and_carries_rule_and_blocked_url():
    addon=Focus(Policy(clock=FakeClock()))
    f=flow('https://www.youtube.com/watch?v=abc&t=10')
    addon.requestheaders(f)
    assert f.response.status_code==303
    location=urlsplit(f.response.headers['Location'])
    assert (location.scheme,location.netloc,location.path)==('http','127.0.0.1:10002','/')
    assert parse_qs(location.query)=={'rule':[GRANT],'url':['https://www.youtube.com/watch?v=abc&t=10']}
    assert f.response.headers['Cache-Control']=='no-store'
    bg=flow('https://youtube.com/',False);addon.requestheaders(bg)
    assert bg.response.status_code==403 and 'Location' not in bg.response.headers


def test_unrelated_hosts_stream_unchanged():
    addon=Focus(Policy(clock=FakeClock()))
    for url in ('https://other.example/','https://googlevideo.com/video','https://youtube.com.evil/watch'):
        f=flow(url);addon.requestheaders(f)
        assert f.response is None and f.request.stream
        f.response=http.Response.make(200,b'video')
        addon.responseheaders(f)
        assert f.response.stream


def test_host_mismatch_cannot_bypass_url_policy():
    addon=Focus(Policy(clock=FakeClock()))
    f=flow('https://youtube.com/');f.request.headers['Host']='www.youtube.com'
    addon.requestheaders(f)
    assert f.response.status_code==421


def test_shared_state_grant_allows_homepage():
    addon=Focus(Policy(clock=FakeClock()))
    addon.policy.grant(GRANT)
    for host in ('youtube.com', 'www.youtube.com', 'm.youtube.com', 'a.b.youtube.com'):
        for path in ('/', '/watch?v=x', '/shorts/1', '/youtubei/v1/browse'):
            f=flow(f'https://{host}{path}');addon.requestheaders(f)
            assert f.response is None
    assert addon.policy.used == 1


def test_all_youtube_paths_block_documents_and_background_requests():
    addon = Focus(Policy(clock=FakeClock()))
    for host in ('youtube.com', 'www.youtube.com', 'm.youtube.com'):
        for path in ('/', '/watch?v=x', '/shorts/1', '/results?q=x', '/youtubei/v1/browse'):
            document = flow(f'https://{host}{path}')
            addon.requestheaders(document)
            assert document.response.status_code == 303
            background = flow(f'https://{host}{path}', False)
            background.request.method = 'POST'
            addon.requestheaders(background)
            assert background.response.status_code == 403
            assert 'Location' not in background.response.headers
