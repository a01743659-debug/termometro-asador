import { MIN } from "./env";

/** Una muestra del puente (cada 5 s). Se valida aquí, una sola vez, al entrar. */
export interface Sample {
  ts: number; ble: "up" | "down";
  p1: number | null; s1: ProbeState | null; p2: number | null; s2: ProbeState | null; bat: number | null;
}
export type ProbeState = "ok" | "ausente" | "error";

const MAX_BATCH = 60;
const MAX_AGE_MS = 8 * 60 * MIN + 5 * MIN; // la cola del puente guarda hasta 8 h
const MAX_FUTURE_MS = 5 * MIN;
const SKEW_TOLERANCE_MS = 30_000;
const MAX_SKEW_MS = 12 * 60 * MIN;
const STATES = new Set<unknown>(["ok", "ausente", "error"]);

/**
 * Hay temperatura solo con estado "ok". Con el termómetro desconectado no hay estado ni valor;
 * conectado pero sin primera trama todavía, el estado puede venir vacío.
 */
function probeOk(value: unknown, state: unknown, ble: unknown): boolean {
  if (ble === "down") return value === null && state === null;
  if (state === null) return value === null;
  if (!STATES.has(state)) return false;
  if (state === "ok") return typeof value === "number" && Number.isFinite(value) && value >= -20 && value <= 400;
  return value === null;
}

function sampleOk(s: Record<string, unknown>, now: number): boolean {
  if (!s || typeof s !== "object") return false;
  if (!Number.isInteger(s.ts) || (s.ts as number) < now - MAX_AGE_MS || (s.ts as number) > now + MAX_FUTURE_MS) return false;
  if (s.ble !== "up" && s.ble !== "down") return false;
  if (!probeOk(s.p1, s.s1, s.ble) || !probeOk(s.p2, s.s2, s.ble)) return false;
  return s.bat === null || (Number.isInteger(s.bat) && (s.bat as number) >= 0 && (s.bat as number) <= 100);
}

/**
 * Corrige el reloj de la Mac: el lote trae `sent_at` (hora de la Mac al enviar). Si difiere de la del
 * servidor en más de 30 s, se mueven todas las muestras esa diferencia. Así un reloj atrasado no apaga
 * los avisos ni uno adelantado hace rechazar los datos.
 */
function clockOffset(sentAt: unknown, now: number): number {
  if (typeof sentAt !== "number" || !Number.isFinite(sentAt)) return 0;
  const offset = now - sentAt;
  // Redondeado al minuto: un reenvío del mismo lote (con otra latencia) cae en las mismas marcas y no se duplica.
  return Math.abs(offset) > SKEW_TOLERANCE_MS && Math.abs(offset) < MAX_SKEW_MS ? Math.round(offset / MIN) * MIN : 0;
}

/**
 * Lote del puente → muestras válidas ordenadas. Una muestra mala se descarta sola (no tira el lote);
 * null solo si el cuerpo no tiene forma de lote.
 */
export function validSamples(body: unknown, now: number): { samples: Sample[]; rejected: number } | null {
  const b = body as { samples?: unknown; sent_at?: unknown } | null;
  const list = b?.samples;
  if (!Array.isArray(list) || list.length === 0 || list.length > MAX_BATCH) return null;
  const offset = clockOffset(b?.sent_at, now);
  const shifted = (list as Record<string, unknown>[]).map((s) =>
    s && typeof s === "object" && Number.isInteger(s.ts) ? { ...s, ts: (s.ts as number) + offset } : s);
  const samples = shifted.filter((s) => sampleOk(s, now)) as unknown as Sample[];
  return { samples: samples.sort((x, y) => x.ts - y.ts), rejected: list.length - samples.length };
}

/** El termómetro está conectado y al menos una sonda da temperatura. */
export const hasProbe = (s: Sample) => s.ble === "up" && (s.s1 === "ok" || s.s2 === "ok");
