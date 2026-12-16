"""Protocolo Bluetooth (BLE) del ThermoPro TP920: armar comandos y leer tramas.

Código propio, escrito a partir de la descripción pública del protocolo
(docs/PROTOCOL.md de paleflyer/thermopro_tp920w) y de capturas reales.
Solo funciones puras: no toca Bluetooth.
"""
from typing import NamedTuple, Optional

SERVICE_UUID = "1086fff0-3343-4817-8bb2-b32206336ce8"
COMMAND_UUID = "1086fff1-3343-4817-8bb2-b32206336ce8"  # escribir comandos
NOTIFY_UUID = "1086fff2-3343-4817-8bb2-b32206336ce8"  # recibir tramas

_LOGIN_PAYLOAD = bytes.fromhex("8a7a13b73ed68b67c2")
_EPOCH_2020_UTC8 = 1577808000  # 2020-01-01 00:00 en UTC+8, base del reloj del aparato
_TELEMETRY = 0x30
_MAX_C = 400.0  # más que esto no es una temperatura real: se reporta como error de sonda

OK = "ok"
ABSENT = "ausente"
ERROR = "error"


class Reading(NamedTuple):
    probe1_c: Optional[float]
    probe1_state: str
    probe2_c: Optional[float]
    probe2_state: str
    battery: int


def frame(cmd: int, payload: bytes = b"") -> bytes:
    body = bytes([cmd, len(payload)]) + payload
    return body + bytes([sum(body) & 0xFF])


def login() -> bytes:
    return frame(0x01, _LOGIN_PAYLOAD)


def info() -> bytes:
    return frame(0x41)


def clock(unix_seconds: int) -> bytes:
    return frame(0x28, (unix_seconds - _EPOCH_2020_UTC8).to_bytes(4, "big"))


def unit_celsius() -> bytes:
    return frame(0x20, bytes([0x0C]))


def ack() -> bytes:
    """Confirmación tras cada trama; también sirve de keepalive."""
    return frame(_TELEMETRY)


def _probe(hi: int, lo: int):
    if hi == 0xFF and lo == 0xFF:
        return None, ABSENT
    digits = (hi >> 4, hi & 0xF, lo >> 4, lo & 0xF)
    if any(d > 9 for d in digits):
        return None, ERROR
    value = (digits[0] * 1000 + digits[1] * 100 + digits[2] * 10 + digits[3]) / 10
    if value > _MAX_C:
        return None, ERROR
    return value, OK


def parse_telemetry(data: bytes) -> Optional[Reading]:
    """Trama de temperaturas (tipo 0x30) -> Reading; cualquier otra cosa -> None."""
    if len(data) < 18 or data[0] != _TELEMETRY or data[1] < 11:
        return None
    if sum(data[:17]) & 0xFF != data[17]:
        return None
    p1, s1 = _probe(data[7], data[8])
    p2, s2 = _probe(data[11], data[12])
    return Reading(p1, s1, p2, s2, data[2])
