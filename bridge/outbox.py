"""Cola local en disco: las muestras sobreviven a cortes de internet y a cerrar Terminal."""
import json
import sqlite3
import threading
from typing import List, Tuple

MAX_AGE_MS = 8 * 60 * 60 * 1000  # se guardan hasta 8 h sin internet


def sample(ts_ms: int, ble_up: bool, reading) -> dict:
    """Muestra que se manda cada 5 s, cambie o no la temperatura (heartbeat)."""
    if not ble_up or reading is None:
        return {"ts": ts_ms, "ble": "down" if not ble_up else "up",
                "p1": None, "s1": None, "p2": None, "s2": None, "bat": None}
    return {"ts": ts_ms, "ble": "up",
            "p1": reading.probe1_c, "s1": reading.probe1_state,
            "p2": reading.probe2_c, "s2": reading.probe2_state,
            "bat": reading.battery}


class Outbox:
    def __init__(self, path: str):
        # El envío corre en otro hilo (asyncio.to_thread); un candado serializa el acceso.
        self._db = sqlite3.connect(path, check_same_thread=False)
        self._lock = threading.Lock()
        self._db.execute("CREATE TABLE IF NOT EXISTS outbox (ts INTEGER PRIMARY KEY, body TEXT NOT NULL)")
        self._db.commit()

    def push(self, item: dict) -> None:
        with self._lock:
            self._db.execute("INSERT OR REPLACE INTO outbox (ts, body) VALUES (?, ?)", (item["ts"], json.dumps(item)))
            self._db.commit()

    def oldest(self, limit: int) -> List[Tuple[int, dict]]:
        with self._lock:
            rows = self._db.execute("SELECT ts, body FROM outbox ORDER BY ts LIMIT ?", (limit,)).fetchall()
        return [(ts, json.loads(body)) for ts, body in rows]

    def remove(self, timestamps: List[int]) -> None:
        with self._lock:
            self._db.executemany("DELETE FROM outbox WHERE ts = ?", [(t,) for t in timestamps])
            self._db.commit()

    def prune(self, now_ms: int) -> int:
        with self._lock:
            cur = self._db.execute("DELETE FROM outbox WHERE ts < ?", (now_ms - MAX_AGE_MS,))
            self._db.commit()
            return cur.rowcount

    def __len__(self) -> int:
        with self._lock:
            return self._db.execute("SELECT COUNT(*) FROM outbox").fetchone()[0]
