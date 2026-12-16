import pytest

from outbox import Outbox, sample
import uploader
from uploader import BATCH, RejectedBatch, flush


def _box(tmp_path, n):
    box = Outbox(str(tmp_path / "q.sqlite"))
    for i in range(n):
        box.push(sample(1000 + i, False, None))
    return box


def test_flush_sends_oldest_batch_and_removes_it(tmp_path):
    box = _box(tmp_path, BATCH + 5)
    sent = []
    assert flush(box, sent.append) == BATCH
    assert sent[0][0]["ts"] == 1000 and len(sent[0]) == BATCH
    assert len(box) == 5


def test_flush_keeps_samples_when_post_fails(tmp_path):
    box = _box(tmp_path, 3)

    def boom(_):
        raise OSError("sin internet")

    with pytest.raises(OSError):
        flush(box, boom)
    assert len(box) == 3


def test_flush_empty_is_noop(tmp_path):
    assert flush(_box(tmp_path, 0), lambda _: pytest.fail("no debió enviar")) == 0


def test_flush_drops_a_rejected_batch_so_the_queue_keeps_moving(tmp_path):
    box = _box(tmp_path, 3)

    def reject(_):
        raise RejectedBatch("datos inválidos")

    assert flush(box, reject) == 3
    assert len(box) == 0


def test_post_does_not_use_pythons_default_user_agent(monkeypatch):
    # Cloudflare responde 403 (error 1010) a "Python-urllib/x": el puente debe presentarse con su propio nombre.
    import urllib.request
    seen = {}

    class Resp:
        status = 200
        def __enter__(self): return self
        def __exit__(self, *a): return False
        def read(self): return b'{"ok":true}'

    def fake_urlopen(req, timeout=None):
        seen["ua"] = req.get_header("User-agent")
        return Resp()

    monkeypatch.setattr(urllib.request, "urlopen", fake_urlopen)
    uploader.make_post("https://x.example/api/ingest", "t")([{"ts": 1}])
    assert seen["ua"] and not seen["ua"].startswith("Python-urllib")
