# Termómetro de asador v1 — ver el TP920 desde cualquier lugar

Estado: APROBADO (2026-12-16), Revisión 1 al final del documento prevalece sobre las fases originales.

## Qué resuelve
Ver en vivo la temperatura de las 2 sondas del ThermoPro TP920 desde cualquier lugar (no solo a ~30 m por Bluetooth), compartirla con la familia, recibir aviso cuando la carne llegue a su temperatura y ver la gráfica de la cocción.

## Hechos comprobados (2026-12-16)
- Modelo: ThermoPro TP920, servicio BLE `1086fff0-3343-4817-8bb2-b32206336ce8`.
- La Mac lee las 2 sondas y la batería con `tp920_test.py` (login fijo aceptado, unidad °C aceptada, checksums válidos).
- El TP920 acepta **una sola conexión**: la app oficial debe estar cerrada.
- El Bluetooth solo funciona desde Terminal.app (permiso de macOS), no desde el shell de Claude.
- Cuentas: Cloudflare activa (1 Worker existente). Supabase: el único proyecto está **INACTIVE** (pausado), lo que confirma que el plan gratis se pausa si no se usa.

## Arquitectura (recomendada)
```
TP920 --Bluetooth--> Mac (puente Python) --HTTPS + token--> Cloudflare Worker + D1 <--cada 3 s-- Página web (tú y familia)
                                                              |-- Cron cada minuto: "sin datos"
                                                              '-- Aviso (Telegram) al llegar a la temperatura objetivo
```
- **Puente (Mac):** Python + bleak. Lee el TP920, se reconecta solo, manda una lectura cada 5 s (o al cambiar) a `/api/ingest`. Corre en Terminal con `caffeinate` para que la Mac no se duerma. No decide alertas: solo manda datos.
- **Nube:** un solo Cloudflare Worker sirve la página y la API; los datos van en D1 (SQLite). Gratis y no se pausa.
- **Página:** HTML + JS sin framework + uPlot para la gráfica. Pregunta `/api/live` cada 3 s (no hace falta "tiempo real" para un asador). Muestra "última lectura hace X s" y se pone en alerta si pasan más de 30 s.
- **Alertas:** las decide el Worker al recibir cada lectura (cruce de temperatura objetivo, una sola vez por cocción) y un Cron cada minuto avisa si llevan más de 2 min sin llegar datos (Mac dormida, sin internet o termómetro fuera de alcance).

## Datos (D1)
| Tabla | Campos |
| --- | --- |
| `cooks` (cocciones) | id, name, started_at, ended_at, target1_c, target2_c, alerted1_at, alerted2_at, stale_alerted_at |
| `readings` (lecturas) | cook_id, ts, probe1_c (null = sin sonda), probe2_c, battery |

Volumen estimado: 1 lectura/5 s → ~2,900 por cocción de 4 h. Muy por debajo del límite gratis de D1.

## Pantallas
1. **En vivo:** 2 tarjetas grandes (sonda 1 y 2: temperatura, objetivo, flecha de tendencia), batería, estado de conexión.
2. **Gráfica** de la cocción actual (debajo, misma pantalla).
3. **Ajustes de cocción:** nombre, temperatura objetivo por sonda, iniciar/terminar cocción.
4. **Historial:** lista de cocciones pasadas → abrir su gráfica.

## Fases (riesgo primero)

### Fase 1: puente confiable en la Mac
Verificado cuando: 30 min seguidos de lecturas sin intervención y reconexión automática tras apagar/prender el termómetro.

#### Paso 1.1: lector como módulo con reconexión (S)
- Criterios: decodificador y armado de tramas en módulo propio con pruebas; reconecta solo tras desconexión; muestra estado en Terminal.
- Verificación: `pytest bridge/` + prueba real de 30 min (tú corres el comando).
- Archivos: `bridge/tp920.py`, `bridge/test_tp920.py`, `bridge/run.py`
- Seams: funciones puras `parse_telemetry`/`frame` (unitarias); conexión real (manual).
- Bloqueado por: ninguno

#### Paso 1.2: prueba de distancia al asador (XS, la haces tú)
- Criterios: lecturas estables con la Mac en el lugar donde estará durante la cocción.
- Verificación: correr el puente 10 min en esa posición.
- Bloqueado por: 1.1

### Fase 2: nube que recibe y entrega datos
Verificado cuando: una lectura del puente aparece en `/api/live` en menos de 10 s.

#### Paso 2.1: Worker + D1 con `/api/ingest` y `/api/live` (S)
- Criterios: ingest exige token secreto (401 sin él); live devuelve la última lectura y su antigüedad; datos inválidos → 400.
- Verificación: `npm test` (vitest + entorno de Workers).
- Archivos: `cloud/src/index.ts`, `cloud/schema.sql`, `cloud/wrangler.toml`, `cloud/test/`
- Bloqueado por: ninguno (puede ir en paralelo con 1.x)

#### Paso 2.2: el puente manda a la nube (S)
- Criterios: cola local si no hay internet (reintenta sin perder la última lectura); token en el Llavero de macOS, nunca en el código.
- Verificación: puente real → `curl /api/live` muestra la lectura.
- Bloqueado por: 1.1, 2.1

### Fase 3: página en vivo
Verificado cuando: abres la URL en el iPhone con datos móviles y ves las 2 sondas actualizándose.

#### Paso 3.1: pantalla en vivo + estado de conexión (S)
- Criterios: 2 sondas, batería, "hace X s"; estados cargando / sin cocción / sin datos.
- Bloqueado por: 2.2
#### Paso 3.2: gráfica + historial (S)
- Criterios: `/api/history?cook=` y lista de cocciones; gráfica de 4 h fluida en iPhone.
- Bloqueado por: 3.1

### Fase 4: alertas
Verificado cuando: recibes el aviso en el teléfono al cruzar la temperatura objetivo y al apagar la Mac a mitad de cocción.

#### Paso 4.1: objetivo por sonda + aviso al cruzarlo (S)
- Criterios: aviso una sola vez por sonda y cocción; editar el objetivo desde la página.
- Bloqueado por: 3.1
#### Paso 4.2: aviso de "sin datos" por Cron (XS)
- Criterios: si pasan >2 min sin lecturas en una cocción activa, un aviso (no uno por minuto).
- Bloqueado por: 4.1

### Fase 5: acceso para la familia
Verificado cuando: un familiar entra con su correo y alguien fuera de la lista no puede ver nada.

#### Paso 5.1: contraseña de familia (S)
- Criterios: sin contraseña no se ve nada (página ni API); la contraseña vive como secreto del Worker (nunca en el código); al entrar queda una cookie firmada de 30 días; tras 5 intentos fallidos se bloquea 15 min; cambiar la contraseña saca a todos.
- Verificación: `npm test` (login correcto/incorrecto, cookie alterada, bloqueo) + prueba en el iPhone.
- Bloqueado por: 3.1

## Decisiones
| Decisión | Opción | Por qué |
| --- | --- | --- |
| Lector BLE | Código propio, no copiado del repo GPL | Tu app queda libre de la obligación GPL-3 |
| Puente | Tu Mac (elegido por ti) | Costo $0; ver riesgos |
| Nube | Cloudflare Workers + D1 (recomendado) | Gratis, no se pausa; ya tienes cuenta |
| Tiempo real | Consulta cada 3 s | Más simple que WebSockets y suficiente para un asador |
| Alertas | En el servidor, no en la Mac | Si la Mac muere, el servidor aún puede avisar "sin datos" |
| Canal de avisos | Telegram (bot → tú o grupo familiar) | Elegido por ti; confiable y simple |
| Acceso | Contraseña compartida de familia | Elegido por ti; más simple que códigos por correo |
| Código | Repo **público** `termometro-asador` en GitHub; copia local en `~/Documents/termometro-asador` | Elegido por ti. Consecuencia: cero secretos en el repo (tokens y contraseña solo como secretos de Cloudflare / Llavero), `.gitignore` estricto, y commits con tu correo "noreply" de GitHub para no publicar tu correo personal |

## Riesgos conocidos
- La Mac tiene que estar prendida, despierta y cerca. Si la tapas o se queda sin batería, no hay datos (el aviso "sin datos" lo detecta).
- Mientras el puente corre no puedes usar la app oficial.
- El puente se arranca a mano desde Terminal (macOS solo le da Bluetooth a Terminal); arrancarlo solo al prender la Mac queda para v2.

## Sin especificar todavía
- Fase 4: textos exactos de los avisos.

## Siempre / Nunca
- Siempre: 1 termómetro TP920, 2 sondas, °C, gratis.
- Nunca en v1: app nativa de iPhone, varios termómetros, control del termómetro desde la web (alarmas del aparato), arranque automático del puente, recetas o perfiles de carne.

## Progreso
| Fase | Estado |
| --- | --- |
| 0. Prueba de viabilidad | Hecho (2026-12-16) |
| 1. Puente confiable | Pendiente |
| 2. Nube | Pendiente |
| 3. Página en vivo | Pendiente |
| 4. Alertas | Pendiente |
| 5. Acceso familia | Pendiente |

## Revisión 1 (2026-12-16)
Revisiones: [review-seat-a.md](review-seat-a.md) (confiabilidad), [review-seat-b.md](review-seat-b.md) (seguridad y uso real). Brief: [review-brief.md](review-brief.md).

### Fallas que encontraron en el plan original
1. **La API y la página quedaban abiertas al mundo** de la Fase 2 a la 5, con edición de objetivos sin contraseña. El repo público revela la URL.
2. **El "sin datos" se dispararía en falso**: el TP920 solo manda tramas cuando cambia un valor, así que con la carne estable hay silencio normal.
3. **Faltaba el ciclo de vida de la cocción**: nadie la iniciaba ni la cerraba; olvidar "terminar" = avisos falsos para siempre.
4. **D1 se podía caer a mitad de cocción**: sin índices y recargando el historial cada 3 s se leen ~55 M filas en 8 h (límite: 5 M/día, se reinicia a las 17:00 de hora local).
5. **Avisos que se pierden o se repiten**: marcar "enviado" antes de que Telegram confirme, ruido alrededor del objetivo, editar el objetivo después de avisar.
6. **La Mac**: Apple la especifica para 10–35 °C; tapa cerrada la duerme; esta Mac tiene modo de bajo consumo activo.
7. Criterios desactualizados: volumen y gráfica calculados a 4 h (la cocción es de 6–8 h); la Fase 5 hablaba de "correo".
8. Faltaban pasos: configuración del bot de Telegram y entorno de Python fijado.

### Decisiones tuyas (gate cerrado)
| # | Decisión |
| --- | --- |
| D1 | Ver: cualquiera con la contraseña de familia. **Editar** (objetivos, terminar cocción): solo con una segunda clave (clave de administrador). |
| D2 | Avisos de Telegram: **solo a ti** (chat privado con el bot). |
| D3 | Avisos extra en v1: preaviso a 5 °C del objetivo, batería del termómetro < 15 %, "ya hay datos de nuevo". |
| D4 | Pantalla de historial de cocciones pasadas → **v1.1**. Los datos se guardan desde la v1. |

### Decisiones técnicas fijadas (ambos revisores coinciden o se verificó)
| # | Fijado |
| --- | --- |
| L1 | Puente: `disconnected_callback` + re-escaneo en cada reconexión (nunca reutilizar el cliente viejo) + re-login y reloj; keepalive `0x30` cada 5 s por temporizador; si 20 s sin respuesta → reconexión forzada. Errores de tareas siempre registrados. |
| L2 | Heartbeat del puente a la nube cada 5 s aunque nada cambie, con `ble: up/down`. Así la nube distingue "Mac viva, termómetro fuera de alcance" de "Mac muerta". |
| L3 | `probe_state` por sonda: `ok` / `ausente` / `error`. |
| L4 | Ingest por lotes (≤60), `ts` en UTC ms puesto por el puente, `INSERT OR IGNORE` sobre `(cook_id, ts)`, rechazo de `ts` desfasado > 5 min, rango −20…400 °C. Cola local en SQLite con tope de 8 h. |
| L5 | D1: índice `(cook_id, ts)` y tabla `live_state` de una fila para `/api/live` (lee 1 fila). Gráfica incremental `?since=` y máximo ~1,500 puntos. |
| L6 | Seguridad desde el primer despliegue: tres secretos separados (token de ingest, contraseña de familia, clave de administrador) + `SESSION_VERSION`. Comparación en tiempo constante. Cookie `HttpOnly; Secure; SameSite=Lax` firmada (HMAC), 30 días. Retraso creciente por IP tras fallos, **sin** bloqueo global. Contraseña de familia: frase de 4+ palabras. |
| L7 | Página: antigüedad calculada por el servidor (`age_s`) + hora absoluta; refresco en `visibilitychange`; pausa con la pestaña oculta o sin cocción activa; 3 s en primer plano. Horas guardadas en UTC, mostradas en America/Mazatlan. |
| L8 | Cocción: la abre sola la primera lectura con una sonda conectada; se cierra sola tras 30 min sin datos (con mensaje). Nombre y objetivos se editan con la clave de administrador. |
| L9 | Avisos: objetivo y preaviso con 2 lecturas seguidas ≥ umbral; se reinician al editar el objetivo; "enviado" se marca solo si Telegram responde OK (reclamo atómico + reintento en el Cron); lecturas con `ts` > 2 min de antigüedad no disparan avisos. "Sin datos" a los 2 y a los 15 min; "datos de vuelta" al recuperarse. |
| L10 | Mac: conectada a la corriente, tapa abierta, adentro o a la sombra (≤35 °C), puente lanzado con `caffeinate -dis`. |
| L11 | Python: venv propio con `bleak` fijado y un comando de arranque documentado. |
| L12 | Repo público: correo noreply de GitHub, `.gitignore` con `.dev.vars`, `.env` y la cola local, revisión de secretos antes del primer push y secret scanning de GitHub activado. |

### Orden revisado
| Paso | Qué | Bloqueado por |
| --- | --- | --- |
| 1.1 | Puente: módulo TP920 con L1, L3, L11 y pruebas | — |
| 1.2 | Prueba de 60 min en el lugar real con L10 (la haces tú) | 1.1 |
| 2.1 | Worker + D1: esquema L5, `/api/ingest` L4, `/api/live`, auth L6 completa | — |
| 2.2 | Ciclo de vida de la cocción L8 + endpoints de edición con clave de administrador | 2.1 |
| 2.3 | Puente → nube: lotes, heartbeat L2, cola en SQLite | 1.1, 2.1 |
| 3.1 | Página en vivo con L7 + pantalla de entrar | 2.2 |
| 3.2 | Gráfica de la cocción actual (incremental) | 3.1 |
| 4.0 | Bot de Telegram: BotFather, `chat_id`, secretos (tú + yo) | — |
| 4.1 | Avisos de objetivo y preaviso con L9 | 2.2, 4.0 |
| 4.2 | Cron: "sin datos" 2/15 min, "datos de vuelta", batería < 15 %, auto-cierre | 4.1 |
| — | La antigua Fase 5 queda absorbida en 2.1 (auth desde el primer despliegue) | — |

Fuera de la v1 (v1.1): pantalla de historial, respaldo con `wrangler d1 export`, Python más nuevo.

## Progreso (2026-12-16)
| Paso | Estado | Evidencia |
| --- | --- | --- |
| 1.1 Puente (protocolo, BLE, cola, envío) | Hecho; BLE real pendiente | 18 pruebas pytest; lote real 130 muestras → servidor local |
| 1.2 Prueba de 60 min en el lugar real | Hecha 2026-12-16 | ~65 min de lecturas; reconexión sola en 6 s tras apagar el termómetro; Ctrl+C detiene; tapa cerrada = Mac dormida (límite documentado) |
| 2.1–2.2 Worker + D1 + sesión + edición | Hecho | 20 pruebas vitest; tsc limpio |
| 2.3 Puente → nube | Hecho en local | token malo conserva la cola |
| 3.1–3.2 Página en vivo y gráfica | Hecho en local | revisada en navegador 390×844: en vivo, sin datos, editar |
| 4.1–4.2 Avisos y Cron | Hecho (código + pruebas) | Telegram real pendiente del bot |
| Desvío | /entrar.html redirigía en bucle; ahora se sirve /entrar directo | encontrado al probar contra wrangler dev |
