import pytest

from outbox import Outbox, sample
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
