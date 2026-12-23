import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { defineConfig } from "@playwright/test";

const projectRoot = dirname(fileURLToPath(import.meta.url));
const apiPort = Number(process.env.E2E_API_PORT ?? 18080);
const webPort = Number(process.env.E2E_WEB_PORT ?? 15173);
const apiUrl = `http://127.0.0.1:${apiPort}`;
const webUrl = `http://127.0.0.1:${webPort}`;
const deployedUrl = process.env.E2E_BASE_URL?.replace(/\/+$/, "");
const gracefulShutdown = { signal: "SIGTERM", timeout: 5000 };

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  workers: 1,
  reporter: "list",
  use: {
    baseURL: deployedUrl ?? webUrl,
    browserName: "chromium",
    headless: true,
    trace: "retain-on-failure",
  },
  webServer: deployedUrl
    ? []
    : [
        {
          command: "go run ./cmd/api",
          cwd: resolve(projectRoot, "backend"),
          url: `${apiUrl}/health`,
          env: { ...process.env, API_ADDR: `127.0.0.1:${apiPort}` },
          timeout: 120_000,
          reuseExistingServer: false,
          gracefulShutdown,
        },
        {
          command: `pnpm exec vite --host 127.0.0.1 --port ${webPort} --strictPort`,
          cwd: resolve(projectRoot, "web"),
          url: webUrl,
          env: { ...process.env, API_URL: apiUrl },
          timeout: 120_000,
          reuseExistingServer: false,
          gracefulShutdown,
        },
      ],
});
