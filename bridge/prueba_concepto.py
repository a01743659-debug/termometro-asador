"""Prueba de lectura del ThermoPro TP920 por Bluetooth (BLE).

Uso:  python tp920_test.py            -> se conecta y muestra temperaturas
      python tp920_test.py --selftest -> solo prueba la decodificación
"""
import asyncio
import sys
import time
from datetime import datetime

SERVICE = "1086fff0-3343-4817-8bb2-b32206336ce8"
CMD = "1086fff1-3343-4817-8bb2-b32206336ce8"     # escribir comandos
NOTIFY = "1086fff2-3343-4817-8bb2-b32206336ce8"  # recibir datos

LOGIN = bytes.fromhex("8a7a13b73ed68b67c2")
EPOCH_2020_UTC8 = 1577808000  # 2020-01-01 00:00 en UTC+8
UNIT_C = 0x0C
RUN_SECONDS = 90


def frame(cmd: int, payload: bytes = b"") -> bytes:
    body = bytes([cmd, len(payload)]) + payload
    return body + bytes([sum(body) & 0xFF])


def bcd_tenths(hi: int, lo: int):
    """Dos bytes BCD en décimas de °C -> float, o None si no hay sonda."""
    if hi == 0xFF and lo == 0xFF:
        return None
    digits = [hi >> 4, hi & 0xF, lo >> 4, lo & 0xF]
    if any(d > 9 for d in digits):
        return None
    return (digits[0] * 1000 + digits[1] * 100 + digits[2] * 10 + digits[3]) / 10


def parse_telemetry(data: bytes):
    if len(data) < 18 or data[0] != 0x30:
        return None
    if sum(data[:17]) & 0xFF != data[17]:
        return {"error": "checksum incorrecto"}
    return {
        "battery": data[2],
        "probe1": bcd_tenths(data[7], data[8]),
        "probe2": bcd_tenths(data[11], data[12]),
    }


def selftest():
    assert bcd_tenths(0x02, 0x27) == 22.7
    assert bcd_tenths(0x03, 0x73) == 37.3
    assert bcd_tenths(0xFF, 0xFF) is None
    assert bcd_tenths(0x0A, 0x00) is None
    assert frame(0x41) == bytes.fromhex("410041")
    assert frame(0x30) == bytes.fromhex("300030")
    sample = bytearray(20)
    sample[0:3] = bytes([0x30, 0x0F, 85])
    sample[7:9] = bytes([0x02, 0x27])
    sample[11:13] = bytes([0xFF, 0xFF])
    sample[17] = sum(sample[:17]) & 0xFF
    assert parse_telemetry(bytes(sample)) == {"battery": 85, "probe1": 22.7, "probe2": None}
    sample[17] ^= 1
    assert parse_telemetry(bytes(sample)) == {"error": "checksum incorrecto"}
    print("selftest OK")


def fmt(t):
    return "sin sonda" if t is None else f"{t:.1f} °C"


async def run():
    from bleak import BleakClient, BleakScanner

    print("Buscando el TP920 (hasta 20 s)...")
    dev = await BleakScanner.find_device_by_filter(
        lambda d, adv: (adv.local_name or d.name or "").startswith("TP920")
        or SERVICE in [u.lower() for u in adv.service_uuids],
        timeout=20,
    )
    if dev is None:
        print("No lo encontré. ¿Está prendido, cerca y con la app oficial cerrada (Mac y iPhone)?")
        return 1
    print(f"Encontrado: {dev.name} — conectando...")

    got = {"n": 0}

    async with BleakClient(dev, timeout=20) as client:
        loop = asyncio.get_running_loop()

        def on_data(_char, data: bytearray):
            raw = bytes(data)
            print(f"  [raw] {raw.hex(' ')}")
            t = parse_telemetry(raw)
            if t is None:
                return
            if "error" in t:
                print(f"  ! {t['error']}")
                return
            got["n"] += 1
            now = datetime.now().strftime("%H:%M:%S")
            print(f"{now}  Sonda 1: {fmt(t['probe1'])} | Sonda 2: {fmt(t['probe2'])} | Batería: {t['battery']}%")
            loop.create_task(client.write_gatt_char(CMD, frame(0x30), response=True))

        await client.start_notify(NOTIFY, on_data)
        clock = int(time.time()) - EPOCH_2020_UTC8
        for name, pkt in [
            ("login", frame(0x01, LOGIN)),
            ("info", frame(0x41)),
            ("reloj", frame(0x28, clock.to_bytes(4, "big"))),
            ("unidad °C", frame(0x20, bytes([UNIT_C]))),
        ]:
            print(f"-> {name}: {pkt.hex(' ')}")
            await client.write_gatt_char(CMD, pkt, response=True)
            await asyncio.sleep(0.3)

        print(f"Escuchando {RUN_SECONDS} s. Calienta o toca una sonda para que cambie el valor. Ctrl+C para salir.")
        await asyncio.sleep(RUN_SECONDS)

    print(f"\nListo: {got['n']} lecturas recibidas.")
    return 0 if got["n"] else 2


if __name__ == "__main__":
    if "--selftest" in sys.argv:
        selftest()
    else:
        try:
            sys.exit(asyncio.run(run()))
        except KeyboardInterrupt:
            print("\nCancelado.")
