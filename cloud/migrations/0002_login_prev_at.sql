-- Para reservar el intento de forma atómica: guarda la hora del intento anterior.
ALTER TABLE login_attempts ADD COLUMN prev_at INTEGER;
