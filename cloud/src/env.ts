export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  SESSION_VERSION: string;
  INGEST_TOKEN: string;
  FAMILY_PASSWORD: string;
  ADMIN_KEY: string;
  TELEGRAM_TOKEN: string;
  TELEGRAM_CHAT_ID: string;
}

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
      ASSETS: Fetcher;
      SESSION_VERSION: string;
      INGEST_TOKEN: string;
      FAMILY_PASSWORD: string;
      ADMIN_KEY: string;
      TELEGRAM_TOKEN: string;
      TELEGRAM_CHAT_ID: string;
      TEST_MIGRATIONS: import("cloudflare:test").D1Migration[];
    }
  }
}

export const MIN = 60_000;

export function json(body: unknown, status = 200, headers: HeadersInit = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
  });
}
