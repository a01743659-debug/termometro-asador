import { FRESH_MS, freshAlerts } from "./alerts";
import { Env, MIN } from "./env";
import { hasProbe, Sample } from "./samples";
import { notify } from "./telegram";

/** Ciclo de vida de una cocción: se abre con la primera sonda, guarda lecturas, se edita y se cierra. */
export interface Cook {
  id: number; name: string; started_at: number; ended_at: number | null; last_temp_at: number;
  target1: number | null; target2: number | null;
  pre1_sent: number | null; hit1_sent: number | null; pre2_sent: number | null; hit2_sent: number | null;
  stale_level: number; low_batt_sent: number | null; closed_by: "auto" | "manual" | null;
}

export const AUTO_CLOSE_MS = 30 * MIN;
const REARM_AFTER_MS = 2 * MIN; // un parpadeo de Bluetooth no cuenta como "quitaron las sondas"

export async function activeCook(env: Env): Promise<Cook | null> {
  return env.DB.prepare("SELECT * FROM cooks WHERE ended_at IS NULL").first<Cook>();
}

function cookName(ms: number): string {
  return "Cocción del " + new Date(ms).toLocaleDateString("es-MX", { timeZone: "America/Mazatlan", day: "numeric", month: "short" });
}

/**
 * "Armado": una cocción nueva solo se abre sola si antes se vio el termómetro sin sondas o desconectado
 * al menos 2 min seguidos, o si la anterior se cerró sola. Así, terminarla a mano no abre otra mientras
 * las sondas siguen puestas.
 */
export const rearm = (env: Env) => env.DB.prepare("UPDATE meta SET armed = 1, noprobe_since = NULL");

async function trackArming(env: Env, samples: Sample[]): Promise<boolean> {
  const meta = await env.DB.prepare("SELECT armed, noprobe_since FROM meta").first<{ armed: number; noprobe_since: number | null }>();
  let armed = meta?.armed === 1;
  let since = meta?.noprobe_since ?? null;
  for (const s of samples) {
    if (hasProbe(s)) { since = null; continue; }
    since ??= s.ts;
    if (s.ts - since >= REARM_AFTER_MS) armed = true;
  }
  await env.DB.prepare("UPDATE meta SET armed = ?, noprobe_since = ?").bind(armed ? 1 : 0, since).run();
  return armed;
}

/**
 * Sin cocción activa: si la última se cerró sola y estas muestras continúan donde se quedó (la cola
 * del puente llegó tarde porque se cayó el internet), se reabre con sus objetivos. Si no, se abre otra
 * solo cuando está armado.
 */
async function openCook(env: Env, samples: Sample[]): Promise<Cook | null> {
  const first = samples.find(hasProbe);
  const armed = await trackArming(env, samples);
  if (!first) return null;
  const last = await env.DB.prepare("SELECT * FROM cooks ORDER BY id DESC LIMIT 1").first<Cook>();
  if (last?.closed_by === "auto" && first.ts - last.last_temp_at < AUTO_CLOSE_MS) {
    await env.DB.batch([
      env.DB.prepare("UPDATE cooks SET ended_at = NULL, closed_by = NULL WHERE id = ? AND closed_by = 'auto'").bind(last.id),
      env.DB.prepare("UPDATE meta SET armed = 0, noprobe_since = NULL"),
    ]);
    return activeCook(env);
  }
  if (!armed) return null;
  await env.DB.batch([
    env.DB.prepare("INSERT INTO cooks (name, started_at, last_temp_at) VALUES (?, ?, ?)").bind(cookName(first.ts), first.ts, first.ts),
    env.DB.prepare("UPDATE meta SET armed = 0, noprobe_since = NULL"),
  ]);
  await notify(env, "Empezó una cocción nueva. Abre la app y ponle objetivos para recibir los avisos.");
  return activeCook(env);
}

export async function ingest(env: Env, samples: Sample[], now: number): Promise<{ accepted: number; cook: number | null }> {
  if (samples.length === 0) return { accepted: 0, cook: null };
  const latest = samples[samples.length - 1];
  // received_at es el latido de la Mac: se actualiza siempre; la lectura solo si es más nueva.
  await env.DB.prepare(
    `INSERT INTO live_state (id, ts, received_at, ble, p1, s1, p2, s2, bat) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET received_at = excluded.received_at,
       ts  = CASE WHEN excluded.ts >= live_state.ts THEN excluded.ts  ELSE live_state.ts  END,
       ble = CASE WHEN excluded.ts >= live_state.ts THEN excluded.ble ELSE live_state.ble END,
       p1  = CASE WHEN excluded.ts >= live_state.ts THEN excluded.p1  ELSE live_state.p1  END,
       s1  = CASE WHEN excluded.ts >= live_state.ts THEN excluded.s1  ELSE live_state.s1  END,
       p2  = CASE WHEN excluded.ts >= live_state.ts THEN excluded.p2  ELSE live_state.p2  END,
       s2  = CASE WHEN excluded.ts >= live_state.ts THEN excluded.s2  ELSE live_state.s2  END,
       bat = CASE WHEN excluded.ts >= live_state.ts THEN excluded.bat ELSE live_state.bat END`,
  ).bind(latest.ts, now, latest.ble, latest.p1, latest.s1, latest.p2, latest.s2, latest.bat).run();

  const cook = (await activeCook(env)) ?? (await openCook(env, samples));
  if (!cook) return { accepted: 0, cook: null };

  const rows = samples.filter((s) => s.ts >= cook.started_at);
  if (rows.length) {
    await env.DB.batch(rows.map((s) =>
      env.DB.prepare("INSERT OR IGNORE INTO readings (cook_id, ts, ble, p1, s1, p2, s2, bat) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
        .bind(cook.id, s.ts, s.ble, s.p1, s.s1, s.p2, s.s2, s.bat)));
  }
  const lastTemp = rows.filter(hasProbe).reduce((m, s) => Math.max(m, s.ts), 0);
  if (lastTemp > cook.last_temp_at) {
    await env.DB.prepare("UPDATE cooks SET last_temp_at = ? WHERE id = ? AND last_temp_at < ?").bind(lastTemp, cook.id, lastTemp).run();
  }
  if (lastTemp > now - FRESH_MS) await freshAlerts(env, cook, latest, now);
  return { accepted: rows.length, cook: cook.id };
}

// ---------- edición (clave de administrador) ----------

export async function editCook(env: Env, body: Record<string, unknown>): Promise<Cook | null> {
  const cook = await activeCook(env);
  if (!cook) return null;
  const sets: string[] = [];
  const binds: unknown[] = [];
  if (typeof body.name === "string" && body.name.trim()) {
    sets.push("name = ?"); binds.push(body.name.trim().slice(0, 60));
  }
  for (const probe of [1, 2] as const) {
    const key = `target${probe}` as const;
    if (!Object.hasOwn(body, key)) continue;
    const v = body[key];
    if (v !== null && !(typeof v === "number" && v >= 0 && v <= 300)) throw new RangeError(key);
    if (v === cook[key]) continue; // mismo objetivo: no se reinician avisos ya enviados
    sets.push(`${key} = ?`, `pre${probe}_sent = NULL`, `hit${probe}_sent = NULL`); binds.push(v);
  }
  if (sets.length) await env.DB.prepare(`UPDATE cooks SET ${sets.join(", ")} WHERE id = ?`).bind(...binds, cook.id).run();
  return activeCook(env);
}

export async function endCook(env: Env, now: number): Promise<boolean> {
  const [res] = await env.DB.batch([
    env.DB.prepare("UPDATE cooks SET ended_at = ?, closed_by = 'manual' WHERE ended_at IS NULL").bind(now),
    env.DB.prepare("UPDATE meta SET armed = 0, noprobe_since = NULL"),
  ]);
  return res.meta.changes === 1;
}
