# Auditoría fase 5 — v1 (2026-12-16)
Copia condensada; los informes originales de los asientos A (Opus, correctitud/concurrencia) y B (Sonnet, atacante + familiar en iPhone) se resumieron aquí. Brief: audit-brief.md.
Cada hallazgo se verificó contra el código antes de aceptarlo; cada arreglo tiene prueba y se comprobó rompiéndolo a propósito (la prueba se pone roja).

## Corregido
| # | Fuente | Hallazgo | Arreglo | Prueba |
|---|---|---|---|---|
| 1 | propia | Lote con 400 tapaba la cola del puente para siempre | el servidor descarta solo la muestra mala; el puente descarta lotes 400 | test_flush_drops…, "una muestra mala se descarta sola" |
| 2 | propia | Cierre automático no rearmaba | rearm en cierre | "tras cerrarse sola…" |
| 3 | propia | Validación aceptaba ok+null | probeOk | "rechaza datos…" |
| 4 | propia | Aviso "sin datos" no se reintentaba | revertir nivel si Telegram falla | "si Telegram falla, el aviso de sin datos…" |
| 5 | propia | Límite de intentos burlable con ráfaga en paralelo | reserva atómica con RETURNING | "una ráfaga…" |
| 6 | A1, B4 | Wifi caído >30 min partía la cocción y perdía objetivos | closed_by='auto' + reabrir si la cola continúa | "wifi caído más de 30 min…" |
| 7 | A2, B11 | Cron cerraba cocción con datos recién llegados / aviso falso | `AND last_temp_at = ?`, avisa solo si cerró | (lectura de código; ventana de carrera) |
| 8 | A3 | Parpadeo BLE tras terminar a mano abría otra cocción | rearmar tras 2 min sin sondas; WRITE_TIMEOUT 20 s (L1) | "un parpadeo…", "2 min sin sondas…" |
| 9 | A4, B1 | Puente mandaba up+estado vacío → 400 del lote | servidor acepta "conectado sin lectura"; >400 °C = error | test_sample_connected…, test_impossible… |
| 10 | A5, B10 | Reloj de la Mac desfasado apagaba avisos | `sent_at` + corrección redondeada al minuto | "corrige el reloj atrasado…" |
| 11 | A6 | received_at se congelaba con lotes viejos | received_at siempre; lectura solo si más nueva | (SQL) |
| 12 | A7 | "Dos lecturas seguidas" podían estar separadas por horas | exigir ≤30 s entre ellas | "las 'dos lecturas seguidas'…" |
| 13 | A8 | Causa equivocada al quitar sondas | mensaje "conectado pero sin sondas" | "sin sondas pero termómetro conectado…" |
| 14 | A9, B12 | notify sin timeout | AbortSignal.timeout(5000) | — |
| 15 | B2 | Página podía mostrar "En vivo" con red del teléfono colgada | timeout 6 s + vigilante con reloj del teléfono | revisado en navegador apagando el servidor |
| 16 | B3 | Guardar repetía avisos ya enviados / pisaba otro teléfono | reinicia solo si cambia; el cliente manda solo cambios | "guardar con el mismo objetivo…" |
| 17 | B5 | Login correcto reiniciaba intentos de la clave de admin | contador por ámbito (login/admin) | "entrar bien con la contraseña no reinicia…" |
| 18 | B6 | Secreto faltante = app abierta | 503 si falta o mide <12 | "si falta un secreto…" |
| 19 | B7 | Agotar escrituras de D1 con /api/login | lectura antes de escribir; IPv6 agrupado por /64 | "ya bloqueado, otro intento no escribe" |
| 20 | B8 | Presupuesto de peticiones corto con pantallas abiertas | 3 s → 10 s tras 5 min sin tocar → 30 s tras 30 min; estáticos fuera del Worker | — |
| 21 | B9 | iOS podía autocompletar/guardar la clave de admin | campo de texto oculto con CSS, autocomplete off | — |
| 22 | B12 | POST desde otro sitio (logout) | rechazar Origin distinto | "un POST desde otro sitio…" |

## Pendiente (no bloquea la v1)
- Regla de rate limiting de Cloudflare (WAF) para /api/login y /api/cook: la defensa por IP no frena a quien rota muchas IP. No verificado si el plan gratis la incluye.
- Firmar la cookie con un SESSION_SECRET propio en vez de derivarlo de la contraseña (hoy: una cookie robada permite fuerza bruta sin conexión contra la frase; requiere robar una cookie HttpOnly).
- readJson lee el cuerpo completo si no trae content-length (límite de Cloudflare: 100 MB).
- Borrar lecturas viejas (D1 gratis: 5 GB; años de uso).
- Fuentes de Google: el teléfono de cada familiar contacta a Google. Se pueden servir desde el propio Worker.
- En iOS, la app añadida a la pantalla de inicio guarda su propia sesión: pide la contraseña una vez más.
- Mutación no hecha sobre #7 y #11 (carreras de SQL difíciles de reproducir en prueba).
