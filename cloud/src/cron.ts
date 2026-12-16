import { clock } from "./alerts";
import { activeCook, AUTO_CLOSE_MS, rearm } from "./cook";
import { Env, MIN } from "./env";
import { notify } from "./telegram";

const STALE_LEVELS = [{ level: 1, after: 2 * MIN }, { level: 2, after: 15 * MIN }];
const STUCK_CLAIM_MS = 2 * MIN;
const LOGIN_MEMORY_MS = 24 * 60 * MIN;

/** Cron de cada minuto: libera avisos atorados, avisa si no hay datos y cierra cocciones abandonadas. */
export async function tick(env: Env, now: number): Promise<void> {
  await env.DB.batch([
    // Un aviso que quedó "enviando" por una caída del Worker se libera para reintentarse.
    env.DB.prepare(
      `UPDATE cooks SET
         pre1_sent = CASE WHEN pre1_sent < 0 AND -pre1_sent < ?1 THEN NULL ELSE pre1_sent END,
         hit1_sent = CASE WHEN hit1_sent < 0 AND -hit1_sent < ?1 THEN NULL ELSE hit1_sent END,
         pre2_sent = CASE WHEN pre2_sent < 0 AND -pre2_sent < ?1 THEN NULL ELSE pre2_sent END,
         hit2_sent = CASE WHEN hit2_sent < 0 AND -hit2_sent < ?1 THEN NULL ELSE hit2_sent END,
         low_batt_sent = CASE WHEN low_batt_sent < 0 AND -low_batt_sent < ?1 THEN NULL ELSE low_batt_sent END
       WHERE ended_at IS NULL`,
    ).bind(now - STUCK_CLAIM_MS),
    env.DB.prepare("DELETE FROM login_attempts WHERE last_at < ?").bind(now - LOGIN_MEMORY_MS),
  ]);

  const cook = await activeCook(env);
  if (!cook) return;
  const silent = now - cook.last_temp_at;

  if (silent >= AUTO_CLOSE_MS) {
    // Se cerró sola: la próxima sonda conectada abre una cocción nueva aunque nunca se hayan quitado.
    // Solo si nadie la cerró ni llegaron datos entre la lectura y esta escritura.
    const [closed] = await env.DB.batch([
      env.DB.prepare("UPDATE cooks SET ended_at = ?, closed_by = 'auto' WHERE id = ? AND ended_at IS NULL AND last_temp_at = ?")
        .bind(cook.last_temp_at, cook.id, cook.last_temp_at),
      rearm(env),
    ]);
    if (closed.meta.changes === 1) {
      await notify(env, `Cocción «${cook.name}» cerrada: 30 min sin temperaturas (última a las ${clock(cook.last_temp_at)}). Si eran datos atorados por el internet, se reabre sola con sus objetivos al llegar.`);
    }
    return;
  }

  const level = STALE_LEVELS.filter((l) => silent >= l.after).reduce((m, l) => Math.max(m, l.level), 0);
  if (level <= cook.stale_level) return;
  const claim = await env.DB.prepare("UPDATE cooks SET stale_level = ? WHERE id = ? AND stale_level < ?").bind(level, cook.id, level).run();
  if (claim.meta.changes !== 1) return;

  const live = await env.DB.prepare("SELECT received_at, ble FROM live_state").first<{ received_at: number; ble: string }>();
  const macAlive = live !== null && now - live.received_at < MIN;
  const cause = !macAlive
    ? "La Mac no manda datos: revisa que esté prendida, conectada a la corriente y con internet."
    : live.ble === "up"
      ? "El termómetro está conectado pero sin sondas. Si ya terminaste, termina la cocción en la app."
      : "La Mac está conectada pero no ve el termómetro: acércala, revisa que esté prendido y que la app oficial esté cerrada.";
  const sent = await notify(env, `Sin temperaturas desde hace ${Math.floor(silent / MIN)} min (última a las ${clock(cook.last_temp_at)}). ${cause} — ${cook.name}`);
  if (!sent) {
    // Telegram falló: se regresa el nivel para que el siguiente minuto lo reintente.
    await env.DB.prepare("UPDATE cooks SET stale_level = ? WHERE id = ? AND stale_level = ?").bind(cook.stale_level, cook.id, level).run();
  }
}
