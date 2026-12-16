import { checkSecret, clearCookie, hasSession, sameSecret, sessionCookie } from "./auth";
import { activeCook, editCook, endCook, ingest } from "./cook";
import { tick } from "./cron";
import { validSamples } from "./samples";
import { Env, json } from "./env";

const PUBLIC_ASSETS = new Set(["/entrar", "/entrar.html", "/entrar.js", "/estilo.css", "/favicon.svg"]);
const MAX_BODY = 64 * 1024;
const MAX_POINTS = 1500;
// Sin scripts ni estilos en línea: solo archivos propios y las fuentes de Google.
const CSP = [
  "default-src 'self'", "script-src 'self'", "style-src 'self' https://fonts.googleapis.com",
  "font-src https://fonts.gstatic.com", "img-src 'self' data:", "connect-src 'self'",
  "frame-ancestors 'none'", "base-uri 'none'", "form-action 'self'",
].join("; ");

async function readJson(req: Request): Promise<Record<string, unknown> | null> {
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > MAX_BODY) return null;
  const text = await req.text();
  if (text.length > MAX_BODY) return null;
  try {
    const body = JSON.parse(text);
    return body && typeof body === "object" ? body : null;
  } catch {
    return null;
  }
}

async function handleIngest(req: Request, env: Env, now: number): Promise<Response> {
  const auth = req.headers.get("authorization") ?? "";
  if (!auth.startsWith("Bearer ") || !(await sameSecret(auth.slice(7), env.INGEST_TOKEN))) {
    return json({ error: "token" }, 401);
  }
  const batch = validSamples(await readJson(req), now);
  if (!batch) return json({ error: "datos inválidos" }, 400);
  return json({ ok: true, rejected: batch.rejected, ...(await ingest(env, batch.samples, now)) });
}

async function handleLive(env: Env, now: number): Promise<Response> {
  const [live, cook] = await Promise.all([
    env.DB.prepare("SELECT ts, received_at, ble, p1, s1, p2, s2, bat FROM live_state").first<Record<string, number | string | null>>(),
    activeCook(env),
  ]);
  return json({
    now,
    live: live && {
      ...live,
      age_s: Math.round((now - Number(live.ts)) / 1000),
      mac_age_s: Math.round((now - Number(live.received_at)) / 1000),
    },
    cook: cook && {
      id: cook.id, name: cook.name, started_at: cook.started_at, last_temp_at: cook.last_temp_at,
      target1: cook.target1, target2: cook.target2,
      pre1_sent: (cook.pre1_sent ?? 0) > 0, hit1_sent: (cook.hit1_sent ?? 0) > 0,
      pre2_sent: (cook.pre2_sent ?? 0) > 0, hit2_sent: (cook.hit2_sent ?? 0) > 0,
    },
  });
}

async function handleSeries(url: URL, env: Env): Promise<Response> {
  const cook = await activeCook(env);
  if (!cook) return json({ points: [] });
  const since = Number(url.searchParams.get("since"));
  if (Number.isFinite(since) && since > 0) {
    const rows = await env.DB.prepare(
      "SELECT ts AS t, p1, p2 FROM readings WHERE cook_id = ? AND ble = 'up' AND ts > ? ORDER BY ts LIMIT 500",
    ).bind(cook.id, since).all();
    return json({ cook: cook.id, points: rows.results });
  }
  // Carga completa al abrir: reducida a ~1,500 puntos promediando por intervalo.
  const span = Math.max(cook.last_temp_at - cook.started_at, 1);
  const bucket = Math.max(5000, Math.ceil(span / (MAX_POINTS - 1)));
  const rows = await env.DB.prepare(
    `SELECT MAX(ts) AS t, ROUND(AVG(CASE WHEN s1 = 'ok' THEN p1 END), 1) AS p1, ROUND(AVG(CASE WHEN s2 = 'ok' THEN p2 END), 1) AS p2
     FROM readings WHERE cook_id = ? AND ble = 'up' GROUP BY ts / CAST(? AS INTEGER) ORDER BY t`,
  ).bind(cook.id, bucket).all();
  return json({ cook: cook.id, points: rows.results });
}

async function handleAdmin(req: Request, env: Env, now: number, action: "edit" | "end"): Promise<Response> {
  const body = await readJson(req);
  if (!body) return json({ error: "datos inválidos" }, 400);
  const denied = await checkSecret(env, req, "admin", body.key, env.ADMIN_KEY, now);
  if (denied) return denied;
  if (action === "end") return (await endCook(env, now)) ? json({ ok: true }) : json({ error: "no hay cocción activa" }, 404);
  try {
    const cook = await editCook(env, body);
    return cook ? json({ ok: true }) : json({ error: "no hay cocción activa" }, 404);
  } catch {
    return json({ error: "objetivo inválido" }, 400);
  }
}

const REQUIRED_SECRETS = ["INGEST_TOKEN", "FAMILY_PASSWORD", "ADMIN_KEY", "SESSION_VERSION"] as const;
const MIN_SECRET_LEN = 12;

/** Si falta o es corto un secreto, la app no atiende: un secreto vacío dejaría pasar a cualquiera (el repo es público). */
function secretsMissing(env: Env): boolean {
  return REQUIRED_SECRETS.some((k) => typeof env[k] !== "string" || (k !== "SESSION_VERSION" && env[k].length < MIN_SECRET_LEN));
}

async function route(req: Request, env: Env): Promise<Response> {
  if (secretsMissing(env)) return json({ error: "configuración incompleta" }, 503);
  const now = Date.now();
  const url = new URL(req.url);
  const { pathname } = url;
  const method = req.method;
  // Un POST desde otro sitio (p. ej. un "cerrar sesión" escondido en otra página) se rechaza. El puente no manda Origin.
  const origin = req.headers.get("origin");
  if (method === "POST" && origin !== null && origin !== url.origin) return json({ error: "origen" }, 403);

  if (pathname === "/api/ingest" && method === "POST") return handleIngest(req, env, now);
  if (pathname === "/api/login" && method === "POST") {
    const body = await readJson(req);
    const denied = await checkSecret(env, req, "login", body?.password, env.FAMILY_PASSWORD, now);
    if (denied) return denied;
    return json({ ok: true }, 200, { "set-cookie": await sessionCookie(env, now) });
  }
  if (pathname === "/api/logout" && method === "POST") return json({ ok: true }, 200, { "set-cookie": clearCookie });
  if (PUBLIC_ASSETS.has(pathname) && method === "GET") {
    // Se pasa la petición tal cual: Assets sirve /entrar desde entrar.html (pedir /entrar.html redirige a /entrar).
    return env.ASSETS.fetch(req);
  }

  // Todo lo demás requiere sesión de la familia.
  if (!(await hasSession(req, env, now))) {
    if (pathname.startsWith("/api/")) return json({ error: "sesión" }, 401);
    return Response.redirect(new URL("/entrar", url).toString(), 302);
  }
  if (pathname === "/api/live" && method === "GET") return handleLive(env, now);
  if (pathname === "/api/series" && method === "GET") return handleSeries(url, env);
  if (pathname === "/api/cook" && method === "POST") return handleAdmin(req, env, now, "edit");
  if (pathname === "/api/cook/end" && method === "POST") return handleAdmin(req, env, now, "end");
  if (pathname.startsWith("/api/")) return json({ error: "no existe" }, 404);
  return env.ASSETS.fetch(req);
}

export default {
  async fetch(req, env): Promise<Response> {
    const res = await route(req, env);
    const headers = new Headers(res.headers);
    headers.set("x-content-type-options", "nosniff");
    headers.set("referrer-policy", "no-referrer");
    headers.set("x-frame-options", "DENY");
    headers.set("content-security-policy", CSP);
    return new Response(res.body, { status: res.status, headers });
  },
  async scheduled(_controller, env, ctx): Promise<void> {
    ctx.waitUntil(tick(env, Date.now()));
  },
} satisfies ExportedHandler<Env>;
