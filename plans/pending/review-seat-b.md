> Copia condensada por el moderador de la revisión del asiento B (Sonnet; lente: seguridad, simplicidad, uso real). Conserva cada hallazgo y su recomendación.

# Revisión B

Límites VERIFIED (developers.cloudflare.com/workers/platform/limits, /d1/platform/pricing): Workers Free 100k req/día (reinicio 00:00 UTC = 17:00 hora local), 10 ms CPU, 5 Cron Triggers/cuenta, 50 subrequests; D1 Free 5M filas leídas/día, 100k escritas/día. GUESS: assets estáticos no cuentan; Safari suspende setInterval con pantalla bloqueada.

## Por paso
- 1.1: CoreBluetooth puede quedar "conectado" sin notificaciones; el ack 0x30 solo en el callback hace que el ciclo muera si se pierde una trama. → watchdog (20 s sin trama → reconexión forzada), keepalive 0x30 por temporizador cada 5 s, re-login y reloj en cada reconexión. Ojo: silencio es normal si la temperatura no cambia.
- 1.2: probar en la posición real (sombra, junto al asador, paredes), no en la sala; "~30 m" es cifra de fabricante (GUESS). Debe hacerse antes de dar 1.1 por final.
- 2.1: ingest con token estático sin límite ni validación → lecturas falsas si el token se filtra. → secretos separados (ingest / contraseña / versión de sesión), rango -20..400 °C, comparación en tiempo constante. **La API y la página quedarían abiertas al mundo de 2.1 a 5.1** → no desplegar público sin auth.
- 2.2: cola sin tamaño ni forma de vaciado; ts de la Mac. → lotes de ≤60, ts epoch UTC, dedupe por (cook_id, ts), rechazar ts muy desfasados. Llavero puede pedir permiso la primera vez.
- 3.1: Safari suspende el polling; "hace X s" calculado en el cliente miente. → hora absoluta del servidor + refresco en visibilitychange.
- 3.2: submuestrear historial (~1 punto/15 s).
- 4.1: ruido alrededor del objetivo y doble envío por ingests concurrentes → marca atómica (UPDATE ... WHERE alerted IS NULL). Aviso previo a −5 °C. Grupo familiar como destino. Ignorar cruces con ts >2 min. Reset al editar el objetivo.
- 4.2: cron 24 h debe salir rápido sin cocción; falta aviso "datos de vuelta". Revisar que el Worker existente no use crons.
- 5.1: bloqueo global = DoS a la familia; contar por IP. Frase de 4+ palabras. Cookie HttpOnly/Secure/SameSite=Lax con HMAC y SESSION_VERSION. **El criterio "entra con su correo" es un residuo: corregir.**

## Programa
- Repo público: el riesgo es el historial de git → correo noreply y revisión de secretos ANTES del primer commit; escaneo de secretos de GitHub. El login fijo del TP920 ya es público (aceptable).
- Mac: tapa cerrada duerme aunque haya caffeinate; 6–8 h en batería no alcanza (GUESS) → cargador, tapa abierta, sombra (calor 40 °C). Reinicio por actualización mata el puente.
- Día de cocción: no se puede arrancar desde el iPhone. Si nadie pulsa "iniciar cocción", ¿qué pasa con las lecturas? → cocción automática con la primera lectura, auto-cierre a 30 min sin datos. Si abres la app oficial, roba la conexión.
- Sobra para v1: pantalla de historial y edición de objetivo; no puede faltar "sin datos".
- Polling: 5 personas × 8 h × 1/3 s ≈ 48k + 5.8k ingest + 1.4k cron; una pestaña olvidada 24 h o 10 espectadores pasan los 100k → polling adaptativo (pausa oculto, 15 s si no cambia).
- Horario: guardar UTC, mostrar America/Mazatlan.
- Datos perdidos si cae el puente (la cola solo cubre fallas de internet).

## Preguntas (recomendación primero)
1 BLOCKING auth antes de desplegar · 2 BLOCKING tres secretos · 3 BLOCKING cocción automática + auto-cierre · 4 BLOCKING watchdog+keepalive · 5 BLOCKING Mac con cargador/sombra/tapa abierta · 6 BLOCKING lotes+UTC+dedupe · 7 LATER grupo familiar · 8 LATER aviso previo y "datos de vuelta" · 9 LATER ignorar cruces viejos · 10 BLOCKING frase + bloqueo por IP + cookie · 11 LATER polling adaptativo · 12 LATER historial y edición de objetivo a v1.1 · 13 LATER corregir criterio de fase 5 · 14 BLOCKING noreply + escaneo antes del primer commit · 15 LATER textos de avisos.
