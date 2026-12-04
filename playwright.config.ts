import { defineConfig } from "@playwright/test";

// E2E local. Sem Supabase remoto, sem banco, sem segredos.
export default defineConfig({
  testDir: "tests",
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  use: {
    baseURL: "http://127.0.0.1:5173",
    browserName: "chromium",
    headless: true,
    timezoneId: "Pacific/Kiritimati",
    screenshot: "only-on-failure",
    trace: "on-first-retry",
  },
  webServer: {
    command: "npm run dev -- --host 127.0.0.1 --port 5173",
    url: "http://127.0.0.1:5173",
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    env: {
      // `.env` não é lido. URLs locais + keys dummy. Rotas são mockadas no teste.
      VITE_SUPABASE_URL: "http://127.0.0.1:54321",
      VITE_SUPABASE_PUBLISHABLE_KEY: "e2e-local",
      SUPABASE_URL: "http://127.0.0.1:54321",
      SUPABASE_PUBLISHABLE_KEY: "e2e-local",
      SUPABASE_SERVICE_ROLE_KEY: "e2e-local-not-used",
    },
  },
});
