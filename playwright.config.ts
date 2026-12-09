import { defineConfig, devices } from "@playwright/test";

const localNoProxy = "127.0.0.1,localhost";
process.env.NO_PROXY = [process.env.NO_PROXY, localNoProxy].filter(Boolean).join(",");
process.env.no_proxy = [process.env.no_proxy, localNoProxy].filter(Boolean).join(",");

export default defineConfig({
  testDir: "./tests/e2e",
  timeout: 30_000,
  forbidOnly: Boolean(process.env.CI),
  use: {
    baseURL: "http://127.0.0.1:5176",
    trace: "on-first-retry"
  },
  // Serve the production build under `vite preview` so E2E verifies the shipped
  // no-network CSP, Web Worker tracing, and PNG/JSON exports end to end.
  webServer: {
    command:
      "./node_modules/.bin/vite build && ./node_modules/.bin/vite preview --host 127.0.0.1 --port 5176 --strictPort",
    env: {
      NGUI_BASE: "/",
      NO_PROXY: localNoProxy,
      no_proxy: localNoProxy
    },
    url: "http://127.0.0.1:5176",
    reuseExistingServer: !process.env.CI
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] }
    },
    {
      name: "firefox",
      use: { ...devices["Desktop Firefox"] }
    },
    {
      name: "webkit",
      use: { ...devices["Desktop Safari"] }
    }
  ]
});
