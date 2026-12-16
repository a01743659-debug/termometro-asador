import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { editCook, ingest } from "../src/cook";
import { tick } from "../src/cron";
import type { Sample } from "../src/samples";

const MIN = 60_000;
let sent: string[] = [];
let telegramUp = true;

const s = (ts: number, p1: number | null, ble: "up" | "down" = "up", bat = 90): Sample =>
  ({ ts, ble, p1, s1: p1 === null ? "ausente" : "ok", p2: null, s2: "ausente", bat });

beforeEach(async () => {
  sent = [];
  telegramUp = true;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
    if (!telegramUp) return new Response("caído", { status: 502 });
    sent.push(JSON.parse(String((init as RequestInit).body)).text);
    return Response.json({ ok: true });
  });
  await env.DB.batch([
    env.DB.prepare("DELETE FROM readings"), env.DB.prepare("DELETE FROM cooks"),
    env.DB.prepare("DELETE FROM live_state"), env.DB.prepare("UPDATE meta SET armed = 1"),
  ]);
});
afterEach(() => vi.restoreAllMocks());

async function startCook(now: number, target = 74) {
  await ingest(env, [s(now - 10_000, 40)], now - 10_000);
  expect(sent[0]).toContain("cocción nueva");
  sent = [];
  await editCook(env, { target1: target });
}

describe("avisos de temperatura", () => {
  it("preaviso y llegada, una sola vez cada uno, con 2 lecturas seguidas", async () => {
    const t = Date.now();
    await startCook(t);
    await ingest(env, [s(t, 69.5)], t);                 // 1 lectura sobre el preaviso: aún no
    expect(sent).toHaveLength(0);
    await ingest(env, [s(t + 5000, 69.8)], t + 5000);   // 2 seguidas: preaviso
    await ingest(env, [s(t + 10000, 74.2)], t + 10000); // 1 sobre el objetivo: aún no
    await ingest(env, [s(t + 15000, 74.4)], t + 15000); // 2 seguidas: llegó
    await ingest(env, [s(t + 20000, 75)], t + 20000);   // nada más
    expect(sent).toHaveLength(2);
    expect(sent[0]).toContain("faltan");
    expect(sent[1]).toContain("llegó");
  });

  it("si ya está arriba del objetivo, manda solo 'llegó', sin preaviso", async () => {
    const t = Date.now();
    await startCook(t);
    await ingest(env, [s(t, 80), s(t + 5000, 80)], t + 5000);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain("llegó");
  });

  it("si Telegram falla, no se marca enviado y se reintenta", async () => {
    const t = Date.now();
    await startCook(t);
    telegramUp = false;
    await ingest(env, [s(t, 80), s(t + 5000, 80)], t + 5000);
    expect(sent).toHaveLength(0);
    telegramUp = true;
    await ingest(env, [s(t + 10000, 80)], t + 10000);
    expect(sent).toHaveLength(1);
  });

  it("cambiar el objetivo reinicia sus avisos", async () => {
    const t = Date.now();
    await startCook(t, 70);
    await ingest(env, [s(t, 72), s(t + 5000, 72)], t + 5000);
    await editCook(env, { target1: 90 });
    await ingest(env, [s(t + 10000, 86), s(t + 15000, 86)], t + 15000);
    expect(sent.map((m) => m.includes("llegó") ? "llegó" : "pre")).toEqual(["llegó", "pre"]);
  });

  it("lecturas viejas de la cola no disparan avisos", async () => {
    const t = Date.now();
    await startCook(t - 20 * MIN);
    await ingest(env, [s(t - 10 * MIN, 80), s(t - 10 * MIN + 5000, 80)], t);
    expect(sent).toHaveLength(0);
  });

  it("batería baja avisa una vez", async () => {
    const t = Date.now();
    await startCook(t);
    await ingest(env, [s(t, 50, "up", 14)], t);
    await ingest(env, [s(t + 5000, 50, "up", 13)], t + 5000);
    expect(sent.filter((m) => m.includes("Batería"))).toHaveLength(1);
  });
});

describe("auditoría: casos del mundo real", () => {
  it("guardar con el mismo objetivo no repite un aviso ya enviado", async () => {
    const t = Date.now();
    await startCook(t, 70);
    await ingest(env, [s(t, 72), s(t + 5000, 72)], t + 5000);
    await editCook(env, { name: "Otro nombre", target1: 70, target2: null });
    await ingest(env, [s(t + 10000, 73)], t + 10000);
    expect(sent.filter((m) => m.includes("llegó"))).toHaveLength(1);
  });

  it("las 'dos lecturas seguidas' no pueden venir de antes de un corte", async () => {
    const t = Date.now();
    await startCook(t - 10 * MIN);
    await ingest(env, [s(t - 5 * MIN, 80)], t - 5 * MIN);  // vieja, antes del corte
    await ingest(env, [s(t, 80)], t);                      // una sola fresca
    expect(sent.filter((m) => m.includes("llegó"))).toHaveLength(0);
  });

  it("wifi caído más de 30 min: la cola reabre la misma cocción con sus objetivos", async () => {
    const t = Date.now() - 40 * MIN;
    await startCook(t);
    await ingest(env, [s(t, 50)], t);
    await tick(env, t + 31 * MIN);                         // se cerró sola (no llegó nada)
    const queued = Array.from({ length: 10 }, (_, i) => s(t + (i + 1) * 5000, 51 + i * 0.1));
    const res = await ingest(env, queued, t + 40 * MIN);   // vuelve el internet con la cola
    const cooks = await env.DB.prepare("SELECT id, target1, ended_at FROM cooks").all<{ id: number; target1: number; ended_at: number | null }>();
    expect(cooks.results).toHaveLength(1);
    expect(cooks.results[0]).toMatchObject({ id: res.cook, target1: 74, ended_at: null });
  });

  it("un parpadeo de Bluetooth tras terminar a mano no abre otra cocción", async () => {
    const t = Date.now();
    await startCook(t);
    const { endCook } = await import("../src/cook");
    await endCook(env, t);
    await ingest(env, [s(t + 5000, null, "down"), s(t + 10000, null, "down")], t + 10000);
    const res = await ingest(env, [s(t + 15000, 60)], t + 15000);
    expect(res.cook).toBeNull();
  });

  it("2 min sin sondas sí rearma y la siguiente sonda abre cocción", async () => {
    const t = Date.now();
    await startCook(t);
    const { endCook } = await import("../src/cook");
    await endCook(env, t);
    await ingest(env, [s(t + 5000, null), s(t + 5000 + 2 * MIN, null)], t + 5000 + 2 * MIN);
    const res = await ingest(env, [s(t + 3 * MIN, 30)], t + 3 * MIN);
    expect(res.cook).toBeTypeOf("number");
  });

  it("sin sondas pero termómetro conectado: el aviso lo dice así", async () => {
    const t = Date.now();
    await startCook(t);
    await ingest(env, [s(t, 50)], t);
    await ingest(env, [s(t + 2.5 * MIN, null)], t + 2.5 * MIN);
    await tick(env, t + 2.6 * MIN);
    expect(sent[0]).toContain("sin sondas");
  });
});

describe("Cron: sin datos", () => {
  it("avisa a los 2 y a los 15 min, luego 'datos de vuelta', y cierra a los 30 min", async () => {
    const t = Date.now();
    await startCook(t);
    await ingest(env, [s(t, 50)], t);
    await tick(env, t + 1 * MIN);
    expect(sent).toHaveLength(0);
    await tick(env, t + 2 * MIN);
    await tick(env, t + 3 * MIN);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain("Sin temperaturas");
    await tick(env, t + 15 * MIN);
    expect(sent).toHaveLength(2);
    await ingest(env, [s(t + 16 * MIN, 52)], t + 16 * MIN);
    expect(sent[2]).toContain("de nuevo");
    await tick(env, t + 16 * MIN + 30 * MIN);
    expect(sent[3]).toContain("cerrada");
    const open = await env.DB.prepare("SELECT COUNT(*) AS n FROM cooks WHERE ended_at IS NULL").first<{ n: number }>();
    expect(open?.n).toBe(0);
  });

  it("si Telegram falla, el aviso de sin datos se reintenta al minuto siguiente", async () => {
    const t = Date.now();
    await startCook(t);
    await ingest(env, [s(t, 50)], t);
    telegramUp = false;
    await tick(env, t + 2 * MIN);
    telegramUp = true;
    await tick(env, t + 3 * MIN);
    expect(sent.filter((m) => m.includes("Sin temperaturas"))).toHaveLength(1);
  });

  it("tras cerrarse sola, la siguiente sonda abre otra cocción aunque nunca se quitó", async () => {
    const t = Date.now();
    await startCook(t);
    await ingest(env, [s(t, 50)], t);
    await tick(env, t + 31 * MIN);
    const res = await ingest(env, [s(t + 32 * MIN, 51)], t + 32 * MIN);
    expect(res.cook).toBeTypeOf("number");
  });

  it("distingue 'la Mac no ve el termómetro' de 'la Mac no manda datos'", async () => {
    const t = Date.now();
    await startCook(t);
    await ingest(env, [s(t, 50)], t);
    await ingest(env, [s(t + 2.5 * MIN, null, "down")], t + 2.5 * MIN);
    await tick(env, t + 2.6 * MIN);
    expect(sent[0]).toContain("no ve el termómetro");
  });
});
