import { defineConfig, devices } from "@playwright/test";
import { SIM } from "./tests/e2e/sites.ts";

// The simulator's address. site.test.ts uses the site's instead.
const baseURL = SIM;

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
  // Both sites, each with its own headers and redirects.
  webServer: {
    command: "node scripts/serve.mjs",
    url: `${baseURL}/app/`,
    wait: { stdout: /Both sites ready/ },
    reuseExistingServer: !process.env.CI,
  },
});
