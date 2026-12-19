import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  build: {
    target: "es2023",
    // Our content security policy allows neither data: URLs nor fetch, so
    // assets stay as files and the fetch-based preload polyfill is off.
    assetsInlineLimit: 0,
    modulePreload: { polyfill: false },
  },
  worker: { format: "es" },
  test: { include: ["tests/unit/**/*.test.ts"] },
});
