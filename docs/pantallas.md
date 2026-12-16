# Arquitectura de pantallas — Termómetro de asador v1

**Audiencia:** José Ángel (dueño, cocina) y su familia, en iPhone, casi siempre lejos del asador y con prisa. No saben de tecnología: solo quieren saber "¿ya está la carne?" y "¿todo bien?".

**Tesis:** De un vistazo, ¿cómo va la carne y falta mucho?

**Palabras fijas** (se usan igual en todas las pantallas): *Sonda 1*, *Sonda 2*, *Objetivo*, *Cocción*, *En vivo*, *Sin datos*, *Clave de administrador*.

## Inventario
| Pantalla | Su único trabajo | Secciones (en orden) | Siguiente paso |
| --- | --- | --- | --- |
| **Entrar** | Dejar pasar solo a la familia | Nombre de la app · campo de contraseña · botón Entrar · error en lenguaje simple ("Contraseña incorrecta, espera unos segundos") | → En vivo |
| **En vivo** (inicio) | Responder "¿cómo va?" en 2 segundos | 1. Barra de estado (En vivo / Sin datos hace X / Termómetro fuera de alcance) con hora de la última lectura · 2. Tarjeta Sonda 1 · 3. Tarjeta Sonda 2 · 4. Gráfica de la cocción · 5. Pie: batería del termómetro, inicio de la cocción, botón "Editar cocción" | → Editar cocción |
| **Editar cocción** | Cambiar objetivos o terminar, solo con clave de administrador | Nombre de la cocción · Objetivo Sonda 1 · Objetivo Sonda 2 (con atajos de temperatura mínima segura: res 63 °C, cerdo 63 °C, pollo 74 °C) · Clave de administrador · Guardar · zona separada: Terminar cocción | → En vivo |

## Cada tarjeta de sonda (lo más importante va arriba y grande)
1. Temperatura actual (número gigante).
2. Objetivo y cuánto falta ("Objetivo 63 °C · faltan 4.2 °C").
3. Tendencia ("▲ 1.1 °C / 10 min") — cuando haya datos suficientes.
4. Estado especial que reemplaza al número: *Sin sonda*, *Error de sonda*, *¡Lista!* (al llegar al objetivo).

## Estados de En vivo
- **Cargando** (primera vez).
- **Sin cocción activa**: "Conecta una sonda al termómetro para empezar" — no se muestran tarjetas vacías.
- **En vivo** normal.
- **Termómetro fuera de alcance** (la Mac está viva pero no lo ve): barra amarilla.
- **Sin datos** (la Mac no manda nada): barra roja con la hora de la última lectura; los números se muestran atenuados.

## Decisiones
- Una sola pantalla principal; nada de menús. La gráfica va debajo de las tarjetas porque responde "¿falta mucho?" después del "¿cómo va?".
- "Editar cocción" está al final, pequeño: casi nadie lo usa y no debe competir con las temperaturas.
- Historial de cocciones pasadas: v1.1 (D4). Cuando llegue, entra desde el pie de En vivo.
- Los atajos usan las temperaturas mínimas seguras del USDA (res y cerdo 63 °C con reposo, aves 74 °C). Preferencias como "término medio" se escriben a mano.
