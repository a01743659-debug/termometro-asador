-- 'auto' = cerrada por 30 min sin datos (se puede reabrir si la cola demuestra continuidad); 'manual' = terminada por el administrador.
ALTER TABLE cooks ADD COLUMN closed_by TEXT;
-- Desde cuándo el termómetro está sin sondas o desconectado, para no rearmar por un parpadeo de Bluetooth.
ALTER TABLE meta ADD COLUMN noprobe_since INTEGER;
