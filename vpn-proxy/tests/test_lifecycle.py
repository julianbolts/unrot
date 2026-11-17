"""Manual lifecycle identity safety and startup failure cleanup."""
import importlib.util
import json
from pathlib import Path
from types import SimpleNamespace
import pytest

ROOT=Path(__file__).resolve().parents[1]
spec=importlib.util.spec_from_file_location('manual_proxy',ROOT/'scripts/proxy.py')
cli=importlib.util.module_from_spec(spec);spec.loader.exec_module(cli)

@pytest.fixture(autouse=True)
def isolated_ports(monkeypatch):
    monkeypatch.setattr(cli.config,'PROXY_PORT',0)
    monkeypatch.setattr(cli.config,'CONTROL_PORT',0)


def test_identity_rejects_reused_pid_and_similar_commands(monkeypatch):
    state={'pid':12345,'started':'old-start','instance_id':'unique-token'}
    monkeypatch.setattr(cli,'process_start',lambda pid:'new-start')
    assert not cli.identity(state)
    monkeypatch.setattr(cli,'process_start',lambda pid:'old-start')
    monkeypatch.setattr(cli.subprocess,'run',lambda *a,**kw:SimpleNamespace(stdout=f'python {ROOT}/scripts/serve.py WRONG-TOKEN'))
    assert not cli.identity(state)
    monkeypatch.setattr(cli.subprocess,'run',lambda *a,**kw:SimpleNamespace(stdout=f'python {ROOT}/scripts/serve.py unique-token'))
    assert cli.identity(state)


def test_stop_never_signals_unverified_pid(monkeypatch,tmp_path):
    monkeypatch.setattr(cli,'STATE',tmp_path/'process.json')
    cli.STATE.write_text(json.dumps({'pid':1,'started':'anything','instance_id':'token'}))
    monkeypatch.setattr(cli.os,'kill',lambda *args:pytest.fail('Unverified PID was signaled'))
    assert cli.stop()==0


def test_start_failure_removes_stale_state_without_signaling_other_process(monkeypatch,tmp_path):
    monkeypatch.setattr(cli,'STATE',tmp_path/'process.json')
    monkeypatch.setattr(cli,'process_start',lambda pid:'start')
    monkeypatch.setattr(cli,'health',lambda state:False)
    monkeypatch.setattr(cli.time,'sleep',lambda n:None)
    monkeypatch.setattr(cli.subprocess,'Popen',lambda *a,**kw:SimpleNamespace(pid=98765,poll=lambda:1,wait=lambda **kw:1))
    with pytest.raises(RuntimeError,match='exited during startup'):
        cli.start()
    assert not cli.STATE.exists()


def test_occupied_port_refuses_start_without_launching_or_killing(monkeypatch,tmp_path):
    import socket
    monkeypatch.setattr(cli,'STATE',tmp_path/'process.json')
    with socket.socket() as listener:
        listener.bind(('127.0.0.1',0)); listener.listen()
        monkeypatch.setattr(cli.config,'PROXY_PORT',listener.getsockname()[1])
        monkeypatch.setattr(cli.subprocess,'Popen',lambda *a,**kw:pytest.fail('Started despite occupied port'))
        monkeypatch.setattr(cli.os,'kill',lambda *a,**kw:pytest.fail('Killed unrelated listener'))
        with pytest.raises(RuntimeError,match='occupied'):
            cli.start()


def test_state_write_failure_reaps_owned_child(monkeypatch,tmp_path):
    monkeypatch.setattr(cli,'STATE',tmp_path/'process.json')
    monkeypatch.setattr(cli,'process_start',lambda pid:'start')
    calls=[]
    child=SimpleNamespace(pid=98765,poll=lambda:None,terminate=lambda:calls.append('terminate'),wait=lambda **kw:calls.append('wait'))
    monkeypatch.setattr(cli.subprocess,'Popen',lambda *a,**kw:child)
    def fail_write(self,*a,**kw):
        raise OSError('injected state write failure')
    monkeypatch.setattr(Path,'write_text',fail_write)
    with pytest.raises(OSError,match='injected'):
        cli.start()
    assert calls==['terminate','wait']
    assert not cli.STATE.exists()


def test_port_release_is_retried_but_unrelated_listener_is_not_killed(monkeypatch):
    calls = []
    class Probe:
        def __enter__(self): return self
        def __exit__(self, *args): pass
        def setsockopt(self, *args): pass
        def bind(self, address):
            calls.append(address)
            if len(calls) == 1: raise OSError('still releasing')
    monkeypatch.setattr(cli.socket, 'socket', Probe)
    monkeypatch.setattr(cli.time, 'sleep', lambda seconds: None)
    monkeypatch.setattr(cli.os, 'kill', lambda *args: pytest.fail('Signaled port owner'))
    cli.wait_for_ports()
    assert len(calls) == 3


def test_force_stop_waits_for_exit_before_removing_record(monkeypatch, tmp_path):
    state = {'pid': 12345, 'started': 'old', 'instance_id': 'token'}
    monkeypatch.setattr(cli, 'STATE', tmp_path / 'process.json')
    cli.STATE.write_text(json.dumps(state))
    killed = []
    checks = []
    def identity(record):
        if cli.signal.SIGKILL not in killed: return True
        checks.append(True)
        assert cli.STATE.exists()
        return len(checks) < 3
    monkeypatch.setattr(cli, 'identity', identity)
    monkeypatch.setattr(cli.os, 'kill', lambda pid, sig: killed.append(sig))
    monkeypatch.setattr(cli.time, 'sleep', lambda seconds: None)
    cli.stop()
    assert killed == [cli.signal.SIGTERM, cli.signal.SIGKILL]
    assert len(checks) == 3
    assert not cli.STATE.exists()
