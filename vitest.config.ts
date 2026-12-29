import { defineConfig } from "vitest/config";
import { landingResultsPlugin } from "./apps/site/scripts/landing-results.ts";

// Unit and speed tests, for every package and app. The landing page's
// figures come from a module made at build time, so tests get it too.
export default defineConfig({
  plugins: [landingResultsPlugin()],
  test: { include: ["tests/{unit,speed}/**/*.test.ts"] },
});
