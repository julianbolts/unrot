import asyncio
from aiohttp.test_utils import TestClient, TestServer
import pytest
from controls import create_app, HOST, ORIGIN
from policy import Policy
from test_policy import FakeClock
from config import GRANT_RULE_ID as GRANT


@pytest.fixture
async def client():
    async with TestClient(TestServer(create_app(Policy(clock=FakeClock()), "test-instance"))) as client:
        yield client


async def token(client):
    res=await client.get('/api/state',headers={'Host':HOST})
    assert res.status==200 and res.headers['Cache-Control']=='no-store'
    return (await res.json())['csrf_token']


async def test_state_host_and_csrf_guards(client):
    csrf=await token(client)
    assert (await client.get('/api/state',headers={'Host':'evil.example'})).status==403
    for headers in ({'Host':HOST}, {'Host':HOST,'Origin':'https://youtube.com','X-CSRF-Token':csrf}, {'Host':HOST,'Origin':ORIGIN,'X-CSRF-Token':'bad'}, {'Host':HOST,'Origin':ORIGIN,'X-CSRF-Token':csrf,'Sec-Fetch-Site':'cross-site'}):
        assert (await client.post('/api/grant',json={'target':GRANT},headers=headers)).status==403
    dup=[('Host',HOST),('Origin',ORIGIN),('Origin',ORIGIN),('X-CSRF-Token',csrf)]
    assert (await client.post('/api/grant',json={'target':GRANT},headers=dup)).status==403


async def test_atomic_concurrent_grants_and_safe_target(client):
    csrf=await token(client); headers={'Host':HOST,'Origin':ORIGIN,'X-CSRF-Token':csrf}
    responses=await asyncio.gather(*(client.post('/api/grant',json={'target':GRANT},headers=headers) for _ in range(12)))
    bodies=[await r.json() for r in responses]
    assert all(r.status==200 for r in responses)
    assert all(b['remaining']==2 and b['return_url']=='https://youtube.com/' for b in bodies)
    assert len({b['access_ends_at'] for b in bodies})==1
    for payload in ({'target':'https://evil.com'}, {'target':GRANT,'return_url':'https://evil.com'}, {'target':[]}):
        assert (await client.post('/api/grant',json=payload,headers=headers)).status==400
    assert (await client.get('/api/state?target=evil',headers={'Host':HOST})).status==400
    assert (await client.get('/../config.py',headers={'Host':HOST})).status==404
