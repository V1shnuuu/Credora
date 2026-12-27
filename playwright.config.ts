import { defineConfig } from "@playwright/test";

const env = {
  NO_PROXY: "127.0.0.1",
  DATABASE_URL: "browser-test.db",
  APP_PASSWORD: "browser-test-password",
  ANTHROPIC_API_KEY: "stand-in",
  ANTHROPIC_BASE_URL: "http://127.0.0.1:4810",
  FI_API_KEY: "stand-in",
  FI_SECRET_KEY: "stand-in",
  FI_BASE_URL: "http://127.0.0.1:4810",
};

/** Needs `npm run build` first. One worker, because every test shares one ledger. */
export default defineConfig({
  testDir: "tests/browser",
  workers: 1,
  timeout: 20_000,
  use: { actionTimeout: 5_000, baseURL: "http://127.0.0.1:3100", httpCredentials: { username: "owner", password: env.APP_PASSWORD } },
  webServer: [
    { command: "node tests/browser/claude.ts", url: "http://127.0.0.1:4810" },
    { command: "npm run seed && npx next start -H 127.0.0.1 -p 3100", port: 3100, env },
  ],
});
