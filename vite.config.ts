import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";
import { landingResultsPlugin } from "./scripts/landing-results.ts";
import { specPage } from "./scripts/spec-page.mjs";

export default defineConfig({
  plugins: [react(), specPage(), landingResultsPlugin()],
  build: {
    target: "es2023",
    // Our content security policy allows neither data: URLs nor fetch, so
    // assets stay as files and the fetch-based preload polyfill is off.
    assetsInlineLimit: 0,
    modulePreload: { polyfill: false },
    rolldownOptions: {
      input: ["index.html", "docs/index.html", "app/index.html", "404.html"],
    },
  },
  worker: { format: "es" },
  test: { include: ["tests/{unit,speed}/**/*.test.ts"] },
});
