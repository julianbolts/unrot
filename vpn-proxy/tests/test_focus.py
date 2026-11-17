from mitmproxy.test import tflow
from mitmproxy import http
from focus import Focus
from policy import Policy
from test_policy import FakeClock


def flow(url, document=True):
    f=tflow.tflow()
    f.request=http.Request.make('GET',url)
    f.response=None
    if document:
        f.request.headers.update({'Sec-Fetch-Mode':'navigate','Sec-Fetch-Dest':'document'})
    return f


def test_redirect_is_local_and_contains_no_private_query():
    addon=Focus(Policy(clock=FakeClock()))
    f=flow('https://youtube.com/?secret=not-for-portal')
    addon.requestheaders(f)
    assert f.response.status_code==303
    assert f.response.headers['Location']=='http://127.0.0.1:10002/?target=youtube-home'
    assert f.response.headers['Cache-Control']=='no-store'
    bg=flow('https://youtube.com/',False);addon.requestheaders(bg)
    assert bg.response.status_code==403 and 'Location' not in bg.response.headers


def test_nonroot_www_and_media_stream_unchanged():
    addon=Focus(Policy(clock=FakeClock()))
    for url in ('https://www.youtube.com/','https://youtube.com/watch?v=x','https://other.example/'):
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
    addon.policy.grant('youtube-home')
    f=flow('https://youtube.com/');addon.requestheaders(f)
    assert f.response is None
