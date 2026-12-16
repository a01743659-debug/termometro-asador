"""Puente Mac → nube para el ThermoPro TP920.

Uso (desde Terminal.app, que es la que tiene permiso de Bluetooth):
    ./iniciar.sh                       # con nube (lee bridge/config.json y el token del Llavero)
    ./iniciar.sh --sin-nube            # solo muestra las temperaturas, para probar
"""
import argparse
import asyncio
import json
import logging
import os
import sys
import time
from datetime import datetime

import uploader
from link import TP920Link
from outbox import Outbox, sample

HERE = os.path.dirname(os.path.abspath(__file__))
SAMPLE_EVERY_S = 5
STATUS_EVERY_S = 30

log = logging.getLogger("puente")


def _fmt(value, state):
    return f"{value:.1f} °C" if value is not None else state


async def sampler(link: TP920Link, box: Outbox) -> None:
    while True:
        now = int(time.time() * 1000)
        box.push(sample(now, link.up, link.last_reading))
        box.prune(now)
        await asyncio.sleep(SAMPLE_EVERY_S)


async def sender(box: Outbox, post) -> None:
    backoff = SAMPLE_EVERY_S
    while True:
        try:
            while await asyncio.to_thread(uploader.flush, box, post):
                pass
            backoff = SAMPLE_EVERY_S
        except uploader.AuthError as exc:
            log.error("%s. Revisa el token en el Llavero; reintento en 60 s.", exc)
            backoff = 60
        except Exception as exc:
            log.warning("Sin conexión con la nube (%s). %d muestras esperando.", exc, len(box))
            backoff = min(backoff * 2, 60)
        await asyncio.sleep(backoff)


async def status(link: TP920Link, box: Outbox) -> None:
    while True:
        await asyncio.sleep(STATUS_EVERY_S)
        r = link.last_reading
        state = "conectado" if link.up else "SIN TERMÓMETRO"
        temps = f"S1 {_fmt(r.probe1_c, r.probe1_state)} | S2 {_fmt(r.probe2_c, r.probe2_state)} | bat {r.battery}%" if r and link.up else "—"
        log.info("%s · %s · cola %d", state, temps, len(box))


def _print_reading(r) -> None:
    now = datetime.now().strftime("%H:%M:%S")
    print(f"{now}  Sonda 1: {_fmt(r.probe1_c, r.probe1_state)} | Sonda 2: {_fmt(r.probe2_c, r.probe2_state)} | Batería: {r.battery}%", flush=True)


async def main(args) -> None:
    link = TP920Link(on_reading=_print_reading)
    tasks = [link.run_forever()]
    if args.sin_nube:
        log.info("Modo sin nube: solo muestro lecturas.")
        tasks.append(status(link, Outbox(":memory:")))
    else:
        with open(os.path.join(HERE, "config.json")) as fh:
            cfg = json.load(fh)
        box = Outbox(os.path.join(HERE, "cola.sqlite"))
        post = uploader.make_post(cfg["ingest_url"], uploader.token_from_keychain())
        tasks += [sampler(link, box), sender(box, post), status(link, box)]
    await asyncio.gather(*tasks)


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s", datefmt="%H:%M:%S")
    parser = argparse.ArgumentParser()
    parser.add_argument("--sin-nube", action="store_true")
    try:
        asyncio.run(main(parser.parse_args()))
    except KeyboardInterrupt:
        print("\nPuente detenido.")
        sys.exit(0)
