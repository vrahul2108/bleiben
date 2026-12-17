import { defineConfig, devices } from "@playwright/test";

// End-to-end tests (report WEB-3): `npm run e2e`. Starts a seeded test API
// (backend/scripts/e2e-server.mjs, fresh data, no email) and this app against it.
// Locally it uses the installed Chrome; CI installs Playwright's Chromium.
const API_PORT = 8799;
const WEB_PORT = 3099;

export default defineConfig({
  testDir: "./e2e",
  timeout: 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: `http://localhost:${WEB_PORT}`,
    trace: "retain-on-failure",
    actionTimeout: 15_000,
    ...devices["Desktop Chrome"],
    viewport: { width: 1280, height: 800 },
    ...(process.env.CI ? {} : { channel: "chrome" }),
  },
  webServer: [
    {
      command: "node scripts/e2e-server.mjs",
      cwd: "../backend",
      url: `http://127.0.0.1:${API_PORT}/api/livez`,
      reuseExistingServer: false,
      env: { E2E_API_PORT: String(API_PORT), E2E_WEB_ORIGIN: `http://localhost:${WEB_PORT}` },
      timeout: 60_000,
    },
    {
      command: `npx next dev -p ${WEB_PORT}`,
      url: `http://localhost:${WEB_PORT}/login`,
      reuseExistingServer: false,
      env: { NEXT_PUBLIC_API_BASE_URL: `http://127.0.0.1:${API_PORT}`, NEXT_DIST_DIR: process.env.E2E_DIST_DIR || ".next" },
      timeout: 180_000,
    },
  ],
});
