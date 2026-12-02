"""Real loopback CONNECT/TLS; no Mac proxy changes or external traffic."""
import asyncio
from contextlib import contextmanager
import http.client
import json
from pathlib import Path
import socket
import ssl
import subprocess
import sys
import threading
import time
import urllib.request
import pytest
from config import GRANT_RULE_ID as GRANT
from urllib.parse import parse_qs, urlsplit

ROOT=Path(__file__).resolve().parents[1]


def free_port():
    with socket.socket() as s:
        s.bind(('127.0.0.1',0))
        return s.getsockname()[1]


@pytest.fixture(scope='module')
def upstream(tmp_path_factory):
    directory=tmp_path_factory.mktemp('tls-upstream')
    cert,key=directory/'cert.pem',directory/'key.pem'
    subprocess.run(['/usr/bin/openssl','req','-x509','-newkey','rsa:2048','-nodes','-subj','/CN=upstream.invalid','-days','1','-keyout',str(key),'-out',str(cert)],check=True,capture_output=True)
    context=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER);context.load_cert_chain(cert,key)
    listener=socket.socket();listener.bind(('127.0.0.1',0));listener.listen();listener.settimeout(.2)
    stopping=threading.Event()
    def run():
        while not stopping.is_set():
            try: conn,_=listener.accept()
            except socket.timeout: continue
            except OSError: break
            try:
                conn.settimeout(2)
                with context.wrap_socket(conn,server_side=True) as tls:
                    tls.recv(8192)
                    tls.sendall(b'HTTP/1.1 200 OK\r\nContent-Length: 8\r\nConnection: close\r\n\r\nupstream')
            except (OSError,ssl.SSLError):
                conn.close()
    thread=threading.Thread(target=run,daemon=True);thread.start()
    yield listener.getsockname()[1], ssl.PEM_cert_to_DER_cert(cert.read_text())
    stopping.set();listener.close();thread.join(timeout=3)


@pytest.fixture(scope='module')
def proxy(upstream):
    proxy_port,control_port=free_port(),free_port()
    # Test-only launcher redirects upstream destinations to a loopback TLS server.
    # Production runner never changes destination addresses or trust behavior.
    program=f'''
import asyncio,sys
sys.path[:0]=[{str(ROOT)!r},{str(ROOT/'tests')!r}]
import config
config.PROXY_PORT={proxy_port}
config.CONTROL_PORT={control_port}
from mitmproxy.options import Options
from mitmproxy.tools.dump import DumpMaster
from focus import Focus
from policy import Policy,interception_patterns
from test_policy import FakeClock
class Redirect:
    def server_connect(self,data):
        data.server.address=("127.0.0.1",{upstream[0]})
async def main():
    policy=Policy(clock=FakeClock())
    opts=Options(listen_host="127.0.0.1",listen_port={proxy_port},confdir={str(ROOT/'.runtime/mitmproxy')!r},allow_hosts=interception_patterns(policy.rules))
    master=DumpMaster(opts,with_termlog=False,with_dumper=False)
    master.options.update(connection_strategy="lazy",upstream_cert=False,onboarding=False)
    master.addons.add(Focus(policy),Redirect())
    await master.run()
asyncio.run(main())
'''
    child=subprocess.Popen([sys.executable,'-c',program],cwd=ROOT,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    opener=urllib.request.build_opener(urllib.request.ProxyHandler({}))
    origin=f'http://127.0.0.1:{control_port}'
    try:
        for _ in range(100):
            if child.poll() is not None: pytest.fail('Loopback test proxy exited before readiness')
            try:
                with opener.open(origin+'/health',timeout=.2) as r:
                    if r.status==200: break
            except OSError: time.sleep(.05)
        else: pytest.fail('Loopback proxy did not become ready')
        yield proxy_port,origin,opener
    finally:
        child.terminate()
        try: child.wait(timeout=5)
        except subprocess.TimeoutExpired: child.kill();child.wait()


@contextmanager
def tunnel(proxy_port, connect_host, sni, upstream_port=443, verified=False):
    raw=socket.create_connection(('127.0.0.1',proxy_port),timeout=3)
    try:
        raw.sendall(f'CONNECT {connect_host}:{upstream_port} HTTP/1.1\r\nHost: {connect_host}:{upstream_port}\r\n\r\n'.encode())
        data=b''
        while not data.endswith(b'\r\n\r\n'):
            data+=raw.recv(1)
        assert b'200' in data.splitlines()[0]
        context=ssl.create_default_context(cafile=str(ROOT/'.runtime/mitmproxy/mitmproxy-ca-cert.pem')) if verified else ssl._create_unverified_context()
        with context.wrap_socket(raw,server_hostname=sni) as tls:
            yield tls
    finally:
        raw.close()


@pytest.mark.parametrize("host", ["youtube.com", "www.youtube.com", "m.youtube.com", "a.b.youtube.com"])
@pytest.mark.parametrize("path", ["/?private=query", "/watch?v=test", "/shorts/test", "/results?search_query=test"])
def test_https_document_blocks_with_project_ca_and_portal_redirect(proxy, host, path):
    port,_,_=proxy
    with tunnel(port,host,host,verified=True) as tls:
        tls.sendall(f'GET {path} HTTP/1.1\r\nHost: {host}\r\nSec-Fetch-Mode: navigate\r\nSec-Fetch-Dest: document\r\nConnection: close\r\n\r\n'.encode())
        response=http.client.HTTPResponse(tls);response.begin()
        assert response.status==303
        query=parse_qs(urlsplit(response.headers['Location']).query)
        assert query=={'rule':[GRANT],'url':[f'https://{host}{path}']}


@pytest.mark.parametrize('connect_host,sni',[('unlisted.invalid','unlisted.invalid'),('unlisted.invalid','youtube.com'),('youtube.com','unlisted.invalid'),('unlisted.invalid','www.youtube.com'),('www.youtube.com','unlisted.invalid'),('www.youtube.com','m.youtube.com'),('youtube.com.evil','youtube.com.evil')])
def test_unlisted_or_mismatched_connect_sni_keeps_upstream_certificate(proxy,upstream,connect_host,sni):
    with tunnel(proxy[0],connect_host,sni) as tls:
        assert tls.getpeercert(binary_form=True)==upstream[1]
        tls.sendall(b'GET / HTTP/1.1\r\nHost: unlisted.invalid\r\nConnection: close\r\n\r\n')
        response=http.client.HTTPResponse(tls);response.begin()
        assert response.status==200 and response.read()==b'upstream'


def test_intercepted_host_header_mismatch_rejected(proxy):
    with tunnel(proxy[0],'youtube.com','youtube.com',verified=True) as tls:
        tls.sendall(b'GET / HTTP/1.1\r\nHost: www.youtube.com\r\nConnection: close\r\n\r\n')
        response=http.client.HTTPResponse(tls);response.begin()
        assert response.status==421


def test_stateful_controls_shared_over_real_socket(proxy):
    _,origin,opener=proxy
    with opener.open(origin+'/api/state') as r: status=json.load(r)
    req=urllib.request.Request(origin+'/api/grant',data=json.dumps({'target':GRANT}).encode(),headers={'Origin':origin,'X-CSRF-Token':status['csrf_token'],'Content-Type':'application/json'},method='POST')
    with opener.open(req) as r: granted=json.load(r)
    assert granted['state']=='access' and granted['remaining']==2
    with opener.open(origin+'/api/state') as r: again=json.load(r)
    assert again['remaining']==2 and again['access_ends_at']==granted['access_ends_at']
