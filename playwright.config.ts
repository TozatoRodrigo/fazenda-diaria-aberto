import { defineConfig } from "@playwright/test";
import { settings } from "./infra/settings.js";

const { origin } = settings("e2e");
// Estes usam a API e o banco de verdade, que são um só. O nome termina assim para rodarem em fila.
const real = /(base|real)\.spec\.ts$/;

export default defineConfig({
  testDir: "e2e",
  // Os outros simulam a API, cada teste no próprio navegador. Mais de 2 vagas ocupam a máquina toda.
  workers: 2,
  projects: [
    { name: "real", testMatch: real, workers: 1 },
    { name: "simulada", testIgnore: real, fullyParallel: true },
  ],
  retries: 0,
  forbidOnly: true,
  reporter: "list",
  use: {
    baseURL: origin,
    browserName: "chromium",
    launchOptions: { executablePath: "/usr/bin/chromium" },
    viewport: { width: 390, height: 844 },
    timezoneId: "UTC",
    locale: "pt-BR",
  },
  webServer: {
    command: "node dist/server/infra/main.js",
    env: { APP_MODE: "e2e" },
    url: origin,
    reuseExistingServer: false,
    gracefulShutdown: { signal: "SIGINT", timeout: 10000 },
  },
});
