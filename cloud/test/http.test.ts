import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import worker from "../src/index";

const BASE = "https://asador.example";
// En pruebas el Request no trae los datos de Cloudflare (cf); el Worker no los usa.
const asIncoming = (r: Request) => r as Parameters<typeof worker.fetch>[0];

function call(path: string, init: RequestInit = {}, ip = "1.1.1.1") {
  const headers = new Headers(init.headers);
  headers.set("cf-connecting-ip", ip);
  return worker.fetch(asIncoming(new Request(BASE + path, { ...init, headers })), env);
}

const post = (path: string, body: unknown, headers: HeadersInit = {}, ip?: string) =>
  call(path, { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json", ...headers } }, ip);

const sample = (ts: number, p1: number | null = 60, s1 = "ok") =>
  ({ ts, ble: "up", p1, s1, p2: null, s2: "ausente", bat: 90 });

async function login(ip = "1.1.1.1"): Promise<string> {
  const res = await post("/api/login", { password: env.FAMILY_PASSWORD }, {}, ip);
  expect(res.status).toBe(200);
  return res.headers.get("set-cookie")!.split(";")[0];
}

beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM readings"), env.DB.prepare("DELETE FROM cooks"),
    env.DB.prepare("DELETE FROM live_state"), env.DB.prepare("DELETE FROM login_attempts"),
    env.DB.prepare("UPDATE meta SET armed = 1"),
  ]);
});

describe("ingest", () => {
  it("rechaza sin token o con token equivocado", async () => {
    expect((await post("/api/ingest", { samples: [sample(Date.now())] })).status).toBe(401);
    expect((await post("/api/ingest", { samples: [sample(Date.now())] }, { authorization: "Bearer otro" })).status).toBe(401);
  });

  it("una muestra mala se descarta sola y no tira las buenas del lote", async () => {
    const auth = { authorization: `Bearer ${env.INGEST_TOKEN}` };
    const now = Date.now();
    const res = await (await post("/api/ingest", { samples: [sample(now - 5000), { ...sample(now), p1: 999 }] }, auth)).json<{ rejected: number; accepted: number }>();
    expect(res).toMatchObject({ rejected: 1, accepted: 1 });
  });

  it("acepta 'conectado, aún sin lectura' (estado vacío) sin abrir cocción", async () => {
    const auth = { authorization: `Bearer ${env.INGEST_TOKEN}` };
    const res = await (await post("/api/ingest", { samples: [{ ts: Date.now(), ble: "up", p1: null, s1: null, p2: null, s2: null, bat: null }] }, auth)).json<{ rejected: number; cook: null }>();
    expect(res).toMatchObject({ rejected: 0, cook: null });
  });

  it("corrige el reloj atrasado de la Mac con sent_at", async () => {
    const auth = { authorization: `Bearer ${env.INGEST_TOKEN}` };
    const now = Date.now();
    const lag = 10 * 60_000; // la Mac va 10 min atrasada
    await post("/api/ingest", { sent_at: now - lag, samples: [sample(now - lag)] }, auth);
    const row = await env.DB.prepare("SELECT ts FROM live_state").first<{ ts: number }>();
    expect(Math.abs(row!.ts - now)).toBeLessThan(60_000);
  });

  it("rechaza datos fuera de rango, futuros o lotes vacíos", async () => {
    const auth = { authorization: `Bearer ${env.INGEST_TOKEN}` };
    const okWithoutValue = { ...sample(Date.now()), p1: null };
    const valueWithoutProbe = { ...sample(Date.now()), s1: "ausente" };
    const downWithValues = { ...sample(Date.now()), ble: "down" };
    for (const body of [{ samples: [] }, { nada: 1 }, { samples: Array(61).fill(sample(Date.now())) }]) {
      expect((await post("/api/ingest", body, auth)).status).toBe(400);
    }
    for (const bad of [sample(Date.now(), 999), sample(Date.now() + 3_600_000), okWithoutValue, valueWithoutProbe, downWithValues]) {
      const res = await (await post("/api/ingest", { samples: [bad] }, auth)).json<{ rejected: number }>();
      expect(res.rejected).toBe(1);
    }
    const stored = await env.DB.prepare("SELECT COUNT(*) AS n FROM readings").first<{ n: number }>();
    expect(stored?.n).toBe(0);
  });

  it("abre la cocción con la primera sonda y es idempotente al reenviar", async () => {
    const auth = { authorization: `Bearer ${env.INGEST_TOKEN}` };
    const now = Date.now();
    const body = { samples: [sample(now - 5000), sample(now)] };
    const first = await (await post("/api/ingest", body, auth)).json<{ cook: number; accepted: number }>();
    expect(first.cook).toBeTypeOf("number");
    await post("/api/ingest", body, auth);
    const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM readings").first<{ n: number }>();
    expect(n?.n).toBe(2);
  });

  it("no abre cocción si no hay sondas conectadas", async () => {
    const auth = { authorization: `Bearer ${env.INGEST_TOKEN}` };
    const res = await (await post("/api/ingest", { samples: [sample(Date.now(), null, "ausente")] }, auth)).json<{ cook: null }>();
    expect(res.cook).toBeNull();
  });
});

describe("sesión de la familia", () => {
  it("sin sesión: la API da 401 y las páginas mandan a /entrar", async () => {
    expect((await call("/api/live")).status).toBe(401);
    const page = await call("/");
    expect(page.status).toBe(302);
    expect(page.headers.get("location")).toBe(`${BASE}/entrar`);
    expect((await call("/entrar")).status).toBe(200);
  });

  it("con la contraseña correcta entra y ve /api/live", async () => {
    const cookie = await login();
    const res = await call("/api/live", { headers: { cookie } });
    expect(res.status).toBe(200);
    expect(await res.json()).toHaveProperty("live");
  });

  it("una cookie alterada no sirve", async () => {
    const cookie = await login();
    const bad = cookie.slice(0, -2) + (cookie.endsWith("A") ? "BB" : "AA");
    expect((await call("/api/live", { headers: { cookie: bad } })).status).toBe(401);
  });

  it("cambiar SESSION_VERSION saca a todos", async () => {
    const cookie = await login();
    const other = { ...env, SESSION_VERSION: "2" };
    const res = await worker.fetch(asIncoming(new Request(BASE + "/api/live", { headers: { cookie } })), other);
    expect(res.status).toBe(401);
  });

  it("una ráfaga de intentos en paralelo no se salta el límite", async () => {
    const res = await Promise.all(Array.from({ length: 12 }, () => post("/api/login", { password: "mal" }, {}, "7.7.7.7")));
    const tried = res.filter((r) => r.status === 401).length;
    expect(tried).toBeLessThanOrEqual(3);
    expect(res.every((r) => r.status === 401 || r.status === 429)).toBe(true);
  });

  it("tras 3 fallos desde una IP pide esperar, sin bloquear otras IP", async () => {
    for (let i = 0; i < 3; i++) expect((await post("/api/login", { password: "mal" }, {}, "9.9.9.9")).status).toBe(401);
    const blocked = await post("/api/login", { password: env.FAMILY_PASSWORD }, {}, "9.9.9.9");
    expect(blocked.status).toBe(429);
    expect((await post("/api/login", { password: env.FAMILY_PASSWORD }, {}, "8.8.8.8")).status).toBe(200);
  });
});

describe("auditoría: seguridad", () => {
  it("si falta un secreto, la app no atiende (no queda abierta)", async () => {
    for (const k of ["INGEST_TOKEN", "FAMILY_PASSWORD", "ADMIN_KEY"]) {
      const broken = { ...env, [k]: "" };
      const res = await worker.fetch(asIncoming(new Request(BASE + "/api/ingest", { method: "POST", headers: { authorization: "Bearer " }, body: "{}" })), broken);
      expect(res.status).toBe(503);
    }
  });

  it("un POST desde otro sitio se rechaza", async () => {
    expect((await post("/api/logout", {}, { origin: "https://malo.example" })).status).toBe(403);
    expect((await post("/api/logout", {}, { origin: BASE })).status).toBe(200);
  });

  it("entrar bien con la contraseña no reinicia los intentos de la clave de admin", async () => {
    const auth = { authorization: `Bearer ${env.INGEST_TOKEN}` };
    await post("/api/ingest", { samples: [sample(Date.now())] }, auth);
    const ip = "5.5.5.5";
    const cookie = await login(ip);
    for (let i = 0; i < 3; i++) await post("/api/cook", { key: "mal" }, { cookie }, ip);
    await login(ip);
    expect((await post("/api/cook", { key: "mal" }, { cookie }, ip)).status).toBe(429);
  });

  it("ya bloqueado, otro intento no escribe en la base", async () => {
    for (let i = 0; i < 3; i++) await post("/api/login", { password: "mal" }, {}, "6.6.6.6");
    const before = await env.DB.prepare("SELECT fails, last_at FROM login_attempts WHERE ip = 'login:6.6.6.6'").first();
    expect((await post("/api/login", { password: "mal" }, {}, "6.6.6.6")).status).toBe(429);
    const after = await env.DB.prepare("SELECT fails, last_at FROM login_attempts WHERE ip = 'login:6.6.6.6'").first();
    expect(after).toEqual(before);
  });
});

describe("edición con clave de administrador", () => {
  it("rechaza sin clave y acepta con clave", async () => {
    const auth = { authorization: `Bearer ${env.INGEST_TOKEN}` };
    await post("/api/ingest", { samples: [sample(Date.now())] }, auth);
    const cookie = await login();
    expect((await post("/api/cook", { key: "mal", target1: 74 }, { cookie }, "2.2.2.2")).status).toBe(401);
    expect((await post("/api/cook", { key: env.ADMIN_KEY, target1: 74 }, { cookie })).status).toBe(200);
    const live = await (await call("/api/live", { headers: { cookie } })).json<{ cook: { target1: number } }>();
    expect(live.cook.target1).toBe(74);
  });

  it("terminar a mano no reabre otra cocción mientras las sondas siguen puestas", async () => {
    const auth = { authorization: `Bearer ${env.INGEST_TOKEN}` };
    await post("/api/ingest", { samples: [sample(Date.now() - 1000)] }, auth);
    const cookie = await login();
    expect((await post("/api/cook/end", { key: env.ADMIN_KEY }, { cookie })).status).toBe(200);
    const again = await (await post("/api/ingest", { samples: [sample(Date.now())] }, auth)).json<{ cook: null }>();
    expect(again.cook).toBeNull();
  });
});

describe("gráfica", () => {
  it("reduce una cocción larga a 1,500 puntos o menos", async () => {
    const now = Date.now();
    const start = now - 8 * 3_600_000;
    await env.DB.prepare("INSERT INTO cooks (id, name, started_at, last_temp_at) VALUES (1, 'x', ?, ?)").bind(start, now).run();
    const stmts = [];
    for (let ts = start; ts <= now; ts += 5000) {
      stmts.push(env.DB.prepare("INSERT INTO readings VALUES (1, ?, 'up', 50, 'ok', NULL, 'ausente', 90)").bind(ts));
    }
    for (let i = 0; i < stmts.length; i += 500) await env.DB.batch(stmts.slice(i, i + 500));
    const cookie = await login();
    const res = await (await call("/api/series", { headers: { cookie } })).json<{ points: unknown[] }>();
    expect(res.points.length).toBeLessThanOrEqual(1500);
    expect(res.points.length).toBeGreaterThan(1000);
  });
});
