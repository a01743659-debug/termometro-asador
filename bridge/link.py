"""Conexión Bluetooth con el TP920 que se repara sola.

- Re-escanea en cada intento (en macOS el aparato cambia de identidad al apagarlo y prenderlo).
- Tras conectar: notificaciones, login, info, reloj y °C.
- El TP920 solo manda tramas cuando cambia un valor, así que el silencio es normal.
  Para saber si el enlace sigue vivo se manda un keepalive (ack 0x30) con confirmación
  cada KEEPALIVE_S; si falla o tarda más de WRITE_TIMEOUT_S, se reconecta.
"""
import asyncio
import logging
import time
from typing import Callable, Optional

import tp920

log = logging.getLogger("puente.ble")

SCAN_TIMEOUT_S = 15
KEEPALIVE_S = 5
WRITE_TIMEOUT_S = 20  # plan L1: reconectar tras 20 s sin respuesta
RETRY_S = 3


class TP920Link:
    def __init__(self, on_reading: Callable[[tp920.Reading], None]):
        self._on_reading = on_reading
        self.up = False
        self.last_reading: Optional[tp920.Reading] = None
        self._device = None  # el último TP920 encontrado; sirve aunque deje de anunciarse

    async def run_forever(self) -> None:
        while True:
            try:
                await self._session()
            except asyncio.CancelledError:
                raise
            except Exception as exc:  # cualquier falla de Bluetooth: reintentar
                log.warning("Conexión perdida: %s", exc)
            self.up = False
            self.last_reading = None  # al reconectar no se reporta una lectura vieja como actual
            await asyncio.sleep(RETRY_S)

    async def _session(self) -> None:
        from bleak import BleakClient, BleakScanner

        device = await BleakScanner.find_device_by_filter(_is_tp920, timeout=SCAN_TIMEOUT_S)
        if device is not None:
            self._device = device
        elif self._device is not None:
            # macOS a veces deja el enlace abierto tras un corte: el TP920 ya no se anuncia y la búsqueda
            # nunca lo ve. Conectarse directo al aparato conocido reusa ese enlace (o espera a que vuelva).
            log.info("No lo veo anunciarse; me conecto directo al TP920 conocido")
            device = self._device
        else:
            log.info("No veo el TP920 (¿apagado, lejos o conectado a la app oficial?)")
            return

        lost = asyncio.Event()
        loop = asyncio.get_running_loop()

        def on_disconnect(_client) -> None:
            loop.call_soon_threadsafe(lost.set)

        def on_notify(_char, data: bytearray) -> None:
            reading = tp920.parse_telemetry(bytes(data))
            if reading is not None:
                self.last_reading = reading
                self._on_reading(reading)

        async with BleakClient(device, disconnected_callback=on_disconnect, timeout=20) as client:
            await client.start_notify(tp920.NOTIFY_UUID, on_notify)
            for packet in (tp920.login(), tp920.info(), tp920.clock(int(time.time())), tp920.unit_celsius()):
                await self._write(client, packet)
                await asyncio.sleep(0.3)
            self.up = True
            log.info("Conectado al TP920")
            while not lost.is_set():
                try:
                    await asyncio.wait_for(lost.wait(), timeout=KEEPALIVE_S)
                except asyncio.TimeoutError:
                    await self._write(client, tp920.ack())
            raise ConnectionError("el termómetro se desconectó")

    @staticmethod
    async def _write(client, packet: bytes) -> None:
        await asyncio.wait_for(
            client.write_gatt_char(tp920.COMMAND_UUID, packet, response=True), timeout=WRITE_TIMEOUT_S
        )


def _is_tp920(device, adv) -> bool:
    name = adv.local_name or device.name or ""
    return name.startswith("TP920") or tp920.SERVICE_UUID in [u.lower() for u in adv.service_uuids]
