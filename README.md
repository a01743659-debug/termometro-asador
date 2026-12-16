# Termómetro de asador

Ve en vivo, desde cualquier lugar, la temperatura de un **ThermoPro TP920** (2 sondas, solo Bluetooth).

```
TP920 ──Bluetooth──▶ Mac (bridge/, Python) ──HTTPS──▶ Cloudflare Worker + D1 (cloud/) ──▶ página web en el iPhone
                                                          └── Cron cada minuto ──▶ avisos por Telegram
```

- **En vivo:** la página se actualiza cada 3 s. Si dejan de llegar datos lo dice claro y con la hora de la última lectura; nunca muestra un número viejo como si fuera actual.
- **Avisos (Telegram):** 5 °C antes del objetivo, al llegar, batería baja (< 15 %), sin datos a los 2 y a los 15 min, y cuando vuelven los datos.
- **Cocciones:** se abren solas con la primera sonda conectada y se cierran tras 30 min sin datos.
- **Acceso:** una contraseña de la familia para ver. Editar objetivos o terminar una cocción pide además la clave de administrador.

## Límites reales (léelos)

- **La Mac debe quedarse abierta.** Con la tapa cerrada macOS la duerme (aunque esté en la corriente, salvo con monitor externo) y el puente se detiene; `caffeinate` solo evita que se duerma sola con la tapa abierta. Comprobado en la prueba real del 16 de diciembre: al cerrar la tapa se cortaron los datos.

- El TP920 acepta **un solo** dispositivo Bluetooth: cierra la app oficial (TempPro BBQ) mientras corre el puente.
- Bluetooth llega a unos metros. La Mac tiene que estar cerca del asador, **a la sombra o adentro** (Apple la especifica para 10–35 °C), conectada a la corriente y con la tapa abierta.
- Sin la Mac encendida no hay datos. La página y Telegram lo avisan, pero no hay forma de leer el termómetro sin el puente.
- El protocolo del TP920 no es oficial. Se tomó de una descripción pública ([paleflyer/thermopro_tp920w](https://github.com/paleflyer/thermopro_tp920w), solo como referencia del protocolo) y de pruebas con el aparato real. Una actualización del firmware podría romperlo.
- Plan gratuito de Cloudflare: 100 000 peticiones al día (se reinicia a las 17:00 hora de Sinaloa). El puente usa unas 17 000 al día. Un teléfono mirando la página usa unas 1 400 por hora; si nadie la toca, baja sola a unas 600 y luego a unas 360 por hora. Una familia normal no se acerca al límite; varias pantallas abiertas todo el día sí podrían.

## 1. Nube (una vez)

Requisitos: Node 20+ y una cuenta de Cloudflare.

```bash
cd cloud
npm ci
npx wrangler login
npx wrangler d1 create termometro-asador        # copia el database_id en wrangler.jsonc
npx wrangler d1 migrations apply termometro-asador --remote   # repítelo al actualizar: hay 3 migraciones
# Cada secreto debe tener 12 caracteres o más; si falta uno, la app responde 503 y no abre.
npx wrangler secret put INGEST_TOKEN            # token largo al azar: openssl rand -hex 32
npx wrangler secret put FAMILY_PASSWORD         # frase de 4+ palabras
npx wrangler secret put ADMIN_KEY               # distinta de la anterior
npx wrangler secret put TELEGRAM_TOKEN          # del bot creado con @BotFather
npx wrangler secret put TELEGRAM_CHAT_ID        # tu chat_id
npx wrangler deploy
```

Para sacar a todos los teléfonos (por ejemplo, si cambias la contraseña), sube `SESSION_VERSION` en `wrangler.jsonc` y vuelve a desplegar.

## 2. Puente en la Mac

Requisitos: Python 3.9+. Corre **desde Terminal.app** (macOS pide ahí el permiso de Bluetooth la primera vez).

```bash
cd bridge
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
cp config.example.json config.json              # pon la URL de tu Worker
security add-generic-password -s termometro-asador-ingest -a puente -w   # pega el INGEST_TOKEN
./iniciar.sh                                    # o ./iniciar.sh --sin-nube para solo ver lecturas
```

`iniciar.sh` usa `caffeinate` para que la Mac no se duerma. Si se corta internet, las lecturas se guardan en `cola.sqlite` (hasta 8 h) y se mandan al volver.

## Pruebas

```bash
cd bridge && .venv/bin/pip install -r requirements-dev.txt && .venv/bin/python -m pytest -q
cd cloud && npm test && npx tsc --noEmit
```

## Seguridad

Ningún secreto vive en el repositorio: los de la nube están en Cloudflare (`wrangler secret`), el token del puente en el Llavero de macOS, y los de desarrollo en `cloud/.dev.vars` (ignorado por git).

## Auditoría

La v1 pasó una auditoría de calidad, seguridad y dos revisores adversariales: 22 problemas corregidos, cada uno con su prueba. El registro y los pendientes están en `plans/pending/audit-v1.md`.
