-- Cocciones: se abren solas con la primera lectura con sonda y se cierran tras 30 min sin temperaturas.
CREATE TABLE cooks (
  id            INTEGER PRIMARY KEY,
  name          TEXT    NOT NULL,
  started_at    INTEGER NOT NULL,          -- ms UTC
  ended_at      INTEGER,                   -- NULL = activa
  last_temp_at  INTEGER NOT NULL,          -- última muestra con el termómetro conectado
  target1       REAL,
  target2       REAL,
  pre1_sent     INTEGER, hit1_sent INTEGER, -- avisos ya enviados (ms); <0 = enviando
  pre2_sent     INTEGER, hit2_sent INTEGER,
  stale_level   INTEGER NOT NULL DEFAULT 0, -- 0 nada, 1 aviso a 2 min, 2 aviso a 15 min
  low_batt_sent INTEGER
);
CREATE UNIQUE INDEX one_active_cook ON cooks ((1)) WHERE ended_at IS NULL;

-- Lecturas: la clave primaria (cook_id, ts) hace idempotente el reenvío de la cola y sirve de índice.
CREATE TABLE readings (
  cook_id INTEGER NOT NULL,
  ts      INTEGER NOT NULL,
  ble     TEXT    NOT NULL,
  p1 REAL, s1 TEXT, p2 REAL, s2 TEXT, bat INTEGER,
  PRIMARY KEY (cook_id, ts)
) WITHOUT ROWID;

-- Estado en vivo: una sola fila, para que /api/live lea 1 fila.
CREATE TABLE live_state (
  id          INTEGER PRIMARY KEY CHECK (id = 1),
  ts          INTEGER NOT NULL,
  received_at INTEGER NOT NULL,
  ble TEXT NOT NULL, p1 REAL, s1 TEXT, p2 REAL, s2 TEXT, bat INTEGER
);

-- Intentos fallidos por IP (retraso creciente, sin bloqueo global).
CREATE TABLE login_attempts (
  ip      TEXT PRIMARY KEY,
  fails   INTEGER NOT NULL,
  last_at INTEGER NOT NULL
);

-- "Armado": una cocción nueva solo se abre sola si antes se vio el termómetro sin sondas o desconectado.
-- Así, terminar una cocción a mano no abre otra de inmediato mientras las sondas siguen puestas.
CREATE TABLE meta (
  id    INTEGER PRIMARY KEY CHECK (id = 1),
  armed INTEGER NOT NULL
);
INSERT INTO meta (id, armed) VALUES (1, 1);
