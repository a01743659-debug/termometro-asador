import { Env } from "./env";

const COOKIE = "sesion";
const SESSION_DAYS = 30;
const FREE_FAILS = 3; // después de 3 fallos seguidos desde una IP, retraso creciente
const MAX_DELAY_S = 60;
const enc = new TextEncoder();

/** Comparación en tiempo constante (no revela cuántos caracteres coinciden). */
export async function sameSecret(given: string, expected: string): Promise<boolean> {
  const [a, b] = await Promise.all([digest(given), digest(expected)]);
  return crypto.subtle.timingSafeEqual(a, b);
}

async function digest(s: string): Promise<ArrayBuffer> {
  return crypto.subtle.digest("SHA-256", enc.encode(s));
}

async function hmac(env: Env, data: string): Promise<string> {
  // La llave depende de la contraseña y de SESSION_VERSION: cambiar cualquiera saca a todos.
  const key = await crypto.subtle.importKey(
    "raw", enc.encode(`${env.SESSION_VERSION}:${env.FAMILY_PASSWORD}`),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(data));
  return btoa(String.fromCharCode(...new Uint8Array(sig))).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
}

export async function sessionCookie(env: Env, now: number): Promise<string> {
  const expires = now + SESSION_DAYS * 86_400_000;
  const value = `${env.SESSION_VERSION}.${expires}.${await hmac(env, `${env.SESSION_VERSION}.${expires}`)}`;
  return `${COOKIE}=${value}; Path=/; Max-Age=${SESSION_DAYS * 86_400}; HttpOnly; Secure; SameSite=Lax`;
}

export const clearCookie = `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`;

export async function hasSession(req: Request, env: Env, now: number): Promise<boolean> {
  const raw = (req.headers.get("cookie") ?? "").split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`));
  if (!raw) return false;
  const [version, expires, sig] = raw.slice(COOKIE.length + 1).split(".");
  if (!version || !expires || !sig || version !== env.SESSION_VERSION || Number(expires) < now) return false;
  return sameSecret(sig, await hmac(env, `${version}.${expires}`));
}

/** IP del cliente; en IPv6 se agrupa por /64 (una casa recibe un /64 completo y podría rotar dentro). */
export function clientIp(req: Request): string {
  const ip = req.headers.get("cf-connecting-ip") ?? "local";
  return ip.includes(":") ? ip.split(":").slice(0, 4).join(":") + "::/64" : ip;
}

function delayMs(priorFails: number): number {
  return priorFails < FREE_FAILS ? 0 : Math.min(2 ** (priorFails - FREE_FAILS), MAX_DELAY_S) * 1000;
}

/**
 * Reserva el intento ANTES de revisar el secreto, en una sola escritura atómica. Así una ráfaga en
 * paralelo no puede leer "sin fallos" a la vez: cada intento ve el anterior y espera lo que toca.
 * Devuelve 0 si puede intentar, o los segundos que falta esperar (y el intento no cuenta).
 */
async function reserveAttempt(env: Env, ip: string, now: number): Promise<number> {
  // Lectura barata primero: si ya está bloqueado no se escribe nada (no gasta la cuota de escrituras de D1).
  const seen = await env.DB.prepare("SELECT fails, last_at FROM login_attempts WHERE ip = ?").bind(ip).first<{ fails: number; last_at: number }>();
  if (seen && seen.last_at + delayMs(seen.fails) > now) return Math.ceil((seen.last_at + delayMs(seen.fails) - now) / 1000);
  const row = await env.DB.prepare(
    `INSERT INTO login_attempts (ip, fails, last_at, prev_at) VALUES (?1, 1, ?2, NULL)
     ON CONFLICT(ip) DO UPDATE SET fails = fails + 1, prev_at = last_at, last_at = ?2
     RETURNING fails, prev_at`,
  ).bind(ip, now).first<{ fails: number; prev_at: number | null }>();
  const prior = (row?.fails ?? 1) - 1;
  const readyAt = (row?.prev_at ?? 0) + delayMs(prior);
  if (row?.prev_at == null || readyAt <= now) return 0;
  // Bloqueado: se deshace la reserva para no alargar el castigo.
  await env.DB.prepare("UPDATE login_attempts SET fails = fails - 1, last_at = prev_at WHERE ip = ? AND last_at = ?").bind(ip, now).run();
  return Math.ceil((readyAt - now) / 1000);
}

/** Revisa un secreto con retraso por IP. Devuelve null si pasa, o la respuesta de error. */
export async function checkSecret(
  env: Env, req: Request, scope: "login" | "admin", given: unknown, expected: string, now: number,
): Promise<Response | null> {
  // Contador separado por uso: entrar bien con la contraseña de la familia no reinicia los intentos de la clave de admin.
  const ip = `${scope}:${clientIp(req)}`;
  const wait = await reserveAttempt(env, ip, now);
  if (wait > 0) return new Response(JSON.stringify({ error: "espera", wait }), { status: 429, headers: { "retry-after": String(wait), "content-type": "application/json" } });
  const ok = typeof given === "string" && given.length > 0 && given.length < 512 && (await sameSecret(given, expected));
  if (ok) {
    await env.DB.prepare("DELETE FROM login_attempts WHERE ip = ?").bind(ip).run();
    return null;
  }
  const row = await env.DB.prepare("SELECT fails FROM login_attempts WHERE ip = ?").bind(ip).first<{ fails: number }>();
  const next = Math.ceil(delayMs(row?.fails ?? 0) / 1000);
  return new Response(JSON.stringify({ error: "incorrecta", wait: next }), { status: 401, headers: { "content-type": "application/json" } });
}
