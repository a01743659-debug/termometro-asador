import type { Cook } from "./cook";
import { Env, MIN } from "./env";
import type { Sample } from "./samples";
import { notify } from "./telegram";

export const PRE_ALERT_C = 5;
export const LOW_BATTERY = 15;
export const FRESH_MS = 2 * MIN; // lecturas más viejas (cola atrasada) no disparan avisos

const PAIR_GAP_MS = 30_000;

const fmt = (c: number) => `${c.toFixed(1)} °C`;

export function clock(ms: number): string {
  return new Date(ms).toLocaleTimeString("es-MX", { timeZone: "America/Mazatlan", hour: "2-digit", minute: "2-digit" });
}

/**
 * Reclama un aviso (columna NULL → -now), lo manda y lo marca enviado solo si Telegram confirma.
 * Si falla, la columna vuelve a NULL y la siguiente muestra lo reintenta.
 */
async function sendOnce(env: Env, cookId: number, column: string, text: string, now: number): Promise<boolean> {
  const claim = await env.DB.prepare(`UPDATE cooks SET ${column} = ? WHERE id = ? AND ${column} IS NULL`).bind(-now, cookId).run();
  if (claim.meta.changes !== 1) return false;
  const ok = await notify(env, text);
  await env.DB.prepare(`UPDATE cooks SET ${column} = ? WHERE id = ? AND ${column} = ?`).bind(ok ? now : null, cookId, -now).run();
  return ok;
}

/** Avisos que dependen de una muestra reciente: datos de vuelta, batería y objetivos. */
export async function freshAlerts(env: Env, cook: Cook, latest: Sample, now: number): Promise<void> {
  await dataBack(env, cook);
  await batteryAlert(env, cook, latest, now);
  for (const probe of [1, 2] as const) await probeAlerts(env, cook, probe, now);
}

async function dataBack(env: Env, cook: Cook): Promise<void> {
  if (cook.stale_level === 0) return;
  const reset = await env.DB.prepare("UPDATE cooks SET stale_level = 0 WHERE id = ? AND stale_level > 0").bind(cook.id).run();
  if (reset.meta.changes !== 1) return;
  const live = await env.DB.prepare("SELECT p1, s1, p2, s2 FROM live_state").first<Sample>();
  const part = (n: number, v: number | null, s: string | null) => `Sonda ${n}: ${s === "ok" && v !== null ? fmt(v) : s ?? "—"}`;
  await notify(env, `Ya hay temperaturas de nuevo. ${part(1, live?.p1 ?? null, live?.s1 ?? null)} · ${part(2, live?.p2 ?? null, live?.s2 ?? null)}. — ${cook.name}`);
}

async function batteryAlert(env: Env, cook: Cook, latest: Sample, now: number): Promise<void> {
  if (latest.bat === null || latest.bat >= LOW_BATTERY || cook.low_batt_sent !== null) return;
  await sendOnce(env, cook.id, "low_batt_sent", `Batería del termómetro al ${latest.bat} %. Cámbiale las pilas pronto. — ${cook.name}`, now);
}

async function probeAlerts(env: Env, cook: Cook, probe: 1 | 2, now: number): Promise<void> {
  const target = probe === 1 ? cook.target1 : cook.target2;
  if (target === null) return;
  const hitCol = `hit${probe}_sent`, preCol = `pre${probe}_sent`;
  const current = await env.DB.prepare(`SELECT ${hitCol} AS hit, ${preCol} AS pre FROM cooks WHERE id = ?`).bind(cook.id).first<{ hit: number | null; pre: number | null }>();
  if (!current || current.hit !== null) return;

  // Dos lecturas seguidas (con la sonda bien) por encima del umbral: evita avisos por ruido.
  const last2 = await env.DB.prepare(
    `SELECT ts, p${probe} AS v FROM readings WHERE cook_id = ? AND ble = 'up' AND s${probe} = 'ok' ORDER BY ts DESC LIMIT 2`,
  ).bind(cook.id).all<{ ts: number; v: number }>();
  const [a, b] = last2.results;
  // Las dos lecturas deben ser recientes y seguidas (cada 5 s), no una de antes de un corte.
  if (!a || !b || a.ts < now - FRESH_MS || a.ts - b.ts > PAIR_GAP_MS) return;
  const low = Math.min(a.v, b.v);
  const label = `Sonda ${probe}`;

  if (low >= target) {
    if (await sendOnce(env, cook.id, hitCol, `¡${label} llegó a ${fmt(a.v)}! Objetivo ${fmt(target)}. — ${cook.name}`, now)) {
      await env.DB.prepare(`UPDATE cooks SET ${preCol} = ? WHERE id = ? AND ${preCol} IS NULL`).bind(now, cook.id).run();
    }
  } else if (low >= target - PRE_ALERT_C && current.pre === null) {
    await sendOnce(env, cook.id, preCol, `${label} va en ${fmt(a.v)}: faltan ${(target - a.v).toFixed(1)} °C para el objetivo (${fmt(target)}). — ${cook.name}`, now);
  }
}
