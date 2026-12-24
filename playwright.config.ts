import { defineConfig, devices } from "@playwright/test";

const baseURL = "http://localhost:4173";

// Tests run against `wrangler dev` so the production headers are applied.
export default defineConfig({
  testDir: "tests/e2e",
  forbidOnly: Boolean(process.env.CI),
  reporter: process.env.CI ? "github" : "list",
  use: {
    baseURL,
    // Visitors who have seen the tour: the tour's own tests start without it.
    storageState: {
      cookies: [],
      origins: [
        {
          origin: baseURL,
          localStorage: [{ name: "loadbeam.toured", value: "1" }],
        },
      ],
    },
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "phone", use: { ...devices["Pixel 7"] } },
  ],
  webServer: {
    command: "pnpm exec wrangler dev --port 4173",
    url: baseURL,
    reuseExistingServer: !process.env.CI,
  },
});
