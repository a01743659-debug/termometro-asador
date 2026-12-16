from outbox import MAX_AGE_MS, Outbox, sample
from tp920 import ABSENT, OK, Reading

R = Reading(59.7, OK, None, ABSENT, 90)


def test_sample_up_carries_last_reading():
    assert sample(1000, True, R) == {"ts": 1000, "ble": "up", "p1": 59.7, "s1": "ok",
                                     "p2": None, "s2": "ausente", "bat": 90}


def test_sample_down_never_repeats_stale_values():
    s = sample(1000, False, R)
    assert s["ble"] == "down" and s["p1"] is None and s["bat"] is None


def test_sample_up_without_reading_yet():
    assert sample(1000, True, None)["p1"] is None


def test_outbox_fifo_and_remove(tmp_path):
    box = Outbox(str(tmp_path / "q.sqlite"))
    for ts in (3000, 1000, 2000):
        box.push(sample(ts, True, R))
    assert [ts for ts, _ in box.oldest(2)] == [1000, 2000]
    box.remove([1000, 2000])
    assert len(box) == 1


def test_outbox_survives_restart(tmp_path):
    path = str(tmp_path / "q.sqlite")
    Outbox(path).push(sample(1000, True, R))
    assert len(Outbox(path)) == 1


def test_outbox_prunes_older_than_8h(tmp_path):
    box = Outbox(str(tmp_path / "q.sqlite"))
    now = 10 * MAX_AGE_MS
    box.push(sample(now - MAX_AGE_MS - 1, True, R))
    box.push(sample(now - 1000, True, R))
    assert box.prune(now) == 1
    assert len(box) == 1


def test_outbox_usable_from_worker_thread(tmp_path):
    import threading
    box = Outbox(str(tmp_path / "q.sqlite"))
    box.push(sample(1000, True, R))
    result = []
    t = threading.Thread(target=lambda: result.append(box.oldest(10)))
    t.start(); t.join()
    assert result and result[0][0][0] == 1000


def test_sample_connected_without_first_frame_has_empty_states():
    # La nube acepta esta forma ("conectado, aún sin lectura"); antes tiraba el lote entero.
    s = sample(1000, True, None)
    assert s == {"ts": 1000, "ble": "up", "p1": None, "s1": None, "p2": None, "s2": None, "bat": None}
