"""Manda la cola a la nube en lotes. Si algo falla, las muestras se quedan en la cola."""
import json
import logging
import subprocess
import time
import urllib.error
import urllib.request
from typing import Callable

log = logging.getLogger("puente.nube")

BATCH = 60
USER_AGENT = "termometro-asador-puente/1"
KEYCHAIN_SERVICE = "termometro-asador-ingest"


class AuthError(Exception):
    """La nube rechazó el token: no tiene caso reintentar hasta arreglarlo."""


class RejectedBatch(Exception):
    """La nube dijo que el lote es inválido (400): reenviarlo nunca va a funcionar."""


def flush(outbox, post: Callable[[list], None]) -> int:
    """Envía hasta BATCH muestras; devuelve cuántas salieron. `post` lanza si falla."""
    batch = outbox.oldest(BATCH)
    if not batch:
        return 0
    try:
        post([item for _, item in batch])
    except RejectedBatch:
        # Sin esto, un lote malo (p. ej. el reloj de la Mac adelantado) taparía la cola para siempre.
        log.error("La nube rechazó %d muestras (%s…); se descartan. Revisa la hora de la Mac.",
                  len(batch), batch[0][1].get("ts"))
    outbox.remove([ts for ts, _ in batch])
    return len(batch)


def make_post(url: str, token: str, timeout: float = 10) -> Callable[[list], None]:
    def post(samples: list) -> None:
        req = urllib.request.Request(
            url,
            # sent_at: la hora de la Mac al enviar; la nube corrige con ella un reloj desfasado.
            data=json.dumps({"sent_at": int(time.time() * 1000), "samples": samples}).encode(),
            headers={
                "Authorization": f"Bearer {token}",
                "Content-Type": "application/json",
                # Cloudflare bloquea "Python-urllib/x" con 403 (error 1010) antes de llegar al Worker.
                "User-Agent": USER_AGENT,
            },
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                resp.read()
        except urllib.error.HTTPError as exc:
            if exc.code == 401:
                raise AuthError("token de ingest rechazado (401)") from exc
            if exc.code == 400:
                raise RejectedBatch(exc.read()[:200].decode(errors="replace")) from exc
            raise
    return post


def token_from_keychain() -> str:
    out = subprocess.run(
        ["security", "find-generic-password", "-s", KEYCHAIN_SERVICE, "-w"],
        capture_output=True, text=True,
    )
    if out.returncode != 0 or not out.stdout.strip():
        raise SystemExit(
            "No encontré el token en el Llavero. Guárdalo una vez con:\n"
            f"  security add-generic-password -s {KEYCHAIN_SERVICE} -a puente -w"
        )
    return out.stdout.strip()
