> Copia condensada por el moderador de la revisión del asiento A (Opus; lente: correctitud y confiabilidad en una cocción de 6 h). Conserva cada hallazgo y su recomendación.

# Revisión A

## Por paso
- 1.1: el TP920 calla si nada cambia → un watchdog ingenuo reconecta en bucle, y uno ausente nunca nota el enlace muerto. Tras apagar/prender hay que re-escanear (UUID CoreBluetooth), no reutilizar el BleakClient. Conservar el ack 0x30 (no se sabe si es obligatorio). `create_task` sin referencia pierde errores. `bcd_tenths` mezcla "sin sonda" con error/sobretemperatura → `probe_state` ok/ausente/error. Fijar venv + versión de bleak (python3 del sistema no lo importa); Python 3.9 ya sin soporte.
- 1.2: 10 min no representan 6 h; Apple especifica 10–35 °C de operación (VERIFIED, apple.com MacBook Air specs); hora local 40 °C → Mac adentro, conectada; probar 60 min en el lugar real.
- 2.1: sin índice (cook_id, ts), `ORDER BY ts DESC LIMIT 1` escanea todas las filas y D1 cobra filas leídas → con 3 visores se pasan los 5 M/día y D1 se cae hasta las 17:00 hora local. Ingest por lotes, ts UTC ms, `INSERT OR IGNORE`. **Falta el paso del ciclo de vida de `cooks`.**
- 2.2: cola en memoria se pierde al cerrar Terminal → cola en disco con tope. `live` debe tomar el ts mayor, no la última recibida. Diálogo del Llavero puede bloquear en silencio. **Heartbeat cada 5 s con `ble: up/down`**, o el "sin datos" se dispara en falso con la carne estable y no se distingue Mac viva/termómetro fuera de Mac muerta.
- 3.1: Safari suspende timers; antigüedad calculada por el servidor (`age_s`). Puede ir en paralelo con datos falsos. **Error de orden grave:** desde 3.1 la URL es pública y en 4.1 se pueden editar objetivos/terminar cocciones sin auth; el repo público revela el nombre del Worker → mover 5.1 antes y proteger escrituras desde 2.1.
- 3.2: re-pedir el historial completo cada 3 s ≈ 55 M filas en 8 h (11× el límite) → historial incremental `?since=` y ≤1,500 puntos. Criterios y volumen usan 4 h; la cocción es de 6–8 h.
- 4.1: reinserción caliente/ruido; editar objetivo tras avisar nunca vuelve a avisar; Telegram falla después de marcar `alerted_at` → aviso perdido. → 2 lecturas seguidas ≥ objetivo, reinicio al editar, marcar enviado solo si Telegram responde OK y reintentar en el Cron. **Falta paso de configuración del bot** (BotFather, chat_id, secretos).
- 4.2: olvidar "terminar" → falsa alerta al apagar la Mac; si D1 se agota el Cron tampoco avisa. → auto-cierre a 30 min, avisos a 2 y 15 min. No depende de 4.1.
- 5.1: bloqueo global = DoS; por IP falla con CGNAT de Telcel → retraso creciente por IP sin bloqueo global. La app en pantalla de inicio de iOS tiene cookies propias (pide contraseña otra vez). Criterio "entra con su correo" contradice la decisión.

## Programa
- Mac: `caffeinate -i` solo inactividad; `-s` solo con corriente (VERIFIED man caffeinate); tapa cerrada duerme (GUESS); `lowpowermode 1` en esta Mac (VERIFIED pmset) → `caffeinate -dis`, corriente, tapa abierta.
- App oficial en el iPhone puede robar la conexión al reconectar (GUESS) → decirle a la familia.
- Cloudflare (VERIFIED): 100k req/día, 10 ms CPU, 5 crons/cuenta, D1 5 M leídas/100k escritas, índices cuentan escrituras, reinicio 00:00 UTC. ~55k req con 5 visores; pestaña olvidada 24 h ≈ 29k → pausar en visibilitychange y sin cocción activa.
- Telegram (VERIFIED core.telegram.org/bots/faq): ~1 msg/s por chat, 20/min por grupo.
- Repo público: `.dev.vars` en .gitignore, token en tiempo constante, rotar si se filtra, secret scanning. Decodificador propio debe serlo de verdad (riesgo bajo).
- UTC en ms, mostrar con Intl (America/Mazatlan). El reloj del PoC usa UTC+8 (hora de China en el aparato; sin impacto).
- Sin respaldo de D1 → `wrangler d1 export` LATER. Aviso de batería del termómetro <15 %.

## Preguntas (recomendación primero)
1 BLOQ Mac adentro, corriente, tapa abierta · 2 BLOQ heartbeat 5 s con estado BLE · 3 BLOQ cocción la abre el puente, auto-cierre 30 min · 4 BLOQ auth antes de exponer escrituras · 5 BLOQ ingest por lotes idempotente + cola en disco · 6 BLOQ(3.2) historial incremental + pausa en segundo plano · 7 BLOQ(4.1) reglas del aviso · 8 BLOQ(F4) grupo familiar + paso del bot · 9 BLOQ probe_state · 10 LATER retraso por IP · 11 LATER segunda clave para editar · 12 BLOQ venv fijado · 13 LATER batería <15 %, "sin datos" 2 y 15 min, preaviso · 14 LATER corregir criterios 8 h y 5.1.
