from tp920 import (
    ABSENT, ERROR, OK, Reading, ack, clock, frame, login, parse_telemetry, unit_celsius,
)

# Trama real capturada del TP920 de José Ángel (2026-12-16): sonda 1 59.7 °C, sonda 2 61.2 °C, batería 90 %.
REAL = bytes.fromhex("300f5a0c00ffff0597ffff0612ffffffff510140")


def _telemetry(p1: bytes, p2: bytes, battery: int = 85) -> bytes:
    data = bytearray(20)
    data[0:4] = bytes([0x30, 0x0F, battery, 0x0C])
    data[7:9] = p1
    data[11:13] = p2
    data[17] = sum(data[:17]) & 0xFF
    data[18:20] = bytes([0x01, 0x40])
    return bytes(data)


def test_frame_checksum():
    assert frame(0x41) == bytes.fromhex("410041")
    assert ack() == bytes.fromhex("300030")
    assert unit_celsius() == bytes.fromhex("20010c2d")


def test_login_matches_capture():
    assert login() == bytes.fromhex("01098a7a13b73ed68b67c2a0")


def test_clock_uses_2020_utc8_epoch():
    # 2026-12-16 16:16:38 UTC, el valor que mandó la prueba real.
    assert clock(1797437798) == bytes.fromhex("28040d1748e67e")


def test_parse_real_frame():
    assert parse_telemetry(REAL) == Reading(59.7, OK, 61.2, OK, 90)


def test_absent_probe():
    r = parse_telemetry(_telemetry(bytes([0x02, 0x27]), bytes([0xFF, 0xFF])))
    assert r == Reading(22.7, OK, None, ABSENT, 85)


def test_non_bcd_is_error_not_absent():
    r = parse_telemetry(_telemetry(bytes([0x0A, 0x00]), bytes([0x03, 0x73])))
    assert r == Reading(None, ERROR, 37.3, OK, 85)


def test_bad_checksum_rejected():
    bad = bytearray(REAL)
    bad[17] ^= 1
    assert parse_telemetry(bytes(bad)) is None


def test_non_telemetry_ignored():
    assert parse_telemetry(bytes.fromhex("410334110228")) is None
    assert parse_telemetry(b"") is None


def test_impossible_temperature_is_an_error():
    r = parse_telemetry(_telemetry(bytes([0x99, 0x99]), bytes([0x02, 0x27])))
    assert r == Reading(None, ERROR, 22.7, OK, 85)
