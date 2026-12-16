import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig(async () => {
  const migrations = await readD1Migrations("./migrations");
  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: "./wrangler.jsonc" },
        miniflare: {
          bindings: {
            TEST_MIGRATIONS: migrations,
            INGEST_TOKEN: "token-de-prueba-ingest",
            FAMILY_PASSWORD: "frase de prueba larga",
            ADMIN_KEY: "clave-admin-prueba",
            TELEGRAM_TOKEN: "123:prueba",
            TELEGRAM_CHAT_ID: "42",
          },
        },
      }),
    ],
    test: { setupFiles: ["./test/setup.ts"] },
  };
});
