# Auditoría adversarial — app terminada (v1)
Fecha: 2026-12-16. Repo local: ~/Documents/termometro-asador (sin commits aún). Eres revisor de SOLO LECTURA: no edites ningún archivo.

## Qué es
Ver en vivo un termómetro ThermoPro TP920 (2 sondas, BLE) desde el iPhone. Mac = puente BLE (Python, bridge/) → HTTPS con token Bearer → un Cloudflare Worker + D1 (cloud/) que sirve la página y la API. Cron cada minuto. Avisos por Telegram a un solo chat. Acceso de la familia con contraseña compartida (cookie HMAC 30 días); editar objetivos/terminar cocción exige además una clave de administrador. Repo será PÚBLICO.

## Archivos
- bridge/: tp920.py (protocolo), link.py (BLE con reconexión), outbox.py (cola SQLite 8 h), uploader.py (lotes ≤60, 401/400), run.py (bucles), iniciar.sh.
- cloud/src/: index.ts (rutas, CSP), auth.ts (secretos, cookie, límite de intentos atómico), samples.ts (validación), cook.ts (ciclo de cocción, armado), alerts.ts (avisos con reclamo atómico), cron.ts (sin datos, cierre a 30 min), telegram.ts.
- cloud/migrations/*.sql, cloud/public/*.html|js|css, cloud/test/*.ts, README.md.
- Plan y decisiones: plans/pending/termometro-asador-v1.md (la "Revisión 1" y las L1–L12 mandan).
- Hallazgos ya encontrados y corregidos por el moderador: /private/tmp/claude-501/s/589660548861/scratchpad/hallazgos.md (no los repitas; sí ataca si la corrección es mala).

## Tu trabajo
Intenta romper la app como lo haría (a) un familiar descuidado en el iPhone, (b) un atacante de internet que conoce el repo público, (c) el mundo real: Mac dormida, wifi que se cae, termómetro que se apaga, reloj de la Mac desfasado, dos teléfonos abiertos, Cron que corre a la vez que un ingest.
Para cada hallazgo da: severidad (Crítico/Requerido/Opcional), archivo:línea, la secuencia concreta que lo provoca (pasos, tiempos, estado), y la corrección mínima. Marca cuáles verificaste leyendo el código exacto y cuáles son hipótesis.
Puedes correr pruebas sin modificar archivos: `cd cloud && npx vitest run`, `cd bridge && .venv/bin/python -m pytest -q`. No uses red ni Bluetooth. No leas cloud/.dev.vars.
Máximo 12 hallazgos, ordenados por severidad. Termina con 3 líneas: lo que te parece sólido.
