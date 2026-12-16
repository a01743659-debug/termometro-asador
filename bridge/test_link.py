import asyncio

import bleak

import link


class FakeClient:
    """Cliente BLE falso: registra a qué aparato se intentó conectar y falla al entrar."""
    used = []

    def __init__(self, device, **_kwargs):
        FakeClient.used.append(device)

    async def __aenter__(self):
        raise OSError("sin conexión en la prueba")

    async def __aexit__(self, *_):
        return False


def _session(monkeypatch, scan_result, cached):
    async def find(*_a, **_k):
        return scan_result

    FakeClient.used = []
    monkeypatch.setattr(bleak.BleakScanner, "find_device_by_filter", staticmethod(find))
    monkeypatch.setattr(bleak, "BleakClient", FakeClient)
    lk = link.TP920Link(on_reading=lambda r: None)
    lk._device = cached
    try:
        asyncio.run(lk._session())
    except OSError:
        pass
    return lk


def test_connects_directly_to_known_device_when_scan_finds_nothing(monkeypatch):
    # macOS puede dejar el enlace abierto: el TP920 deja de anunciarse y la búsqueda no lo ve.
    _session(monkeypatch, scan_result=None, cached="tp920-conocido")
    assert FakeClient.used == ["tp920-conocido"]


def test_remembers_device_found_by_scan(monkeypatch):
    lk = _session(monkeypatch, scan_result="tp920-nuevo", cached=None)
    assert FakeClient.used == ["tp920-nuevo"]
    assert lk._device == "tp920-nuevo"


def test_without_scan_or_memory_does_not_connect(monkeypatch):
    _session(monkeypatch, scan_result=None, cached=None)
    assert FakeClient.used == []
