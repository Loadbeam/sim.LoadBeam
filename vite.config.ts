import react from "@vitejs/plugin-react";
import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";
import { landingResultsPlugin } from "./scripts/landing-results.ts";
import { specPage } from "./scripts/spec-page.mjs";

/**
 * The CLI page's source is cli.html, beside 404.html, because cli/ holds the
 * npm package. It is served, and written, as /cli/.
 */
function cliPage(): Plugin {
  return {
    name: "cli-page",
    // Vite writes the HTML late in the build, so this runs after it.
    enforce: "post",
    configureServer(server) {
      server.middlewares.use((request, _, next) => {
        const [path, query] = (request.url ?? "").split("?");
        if (path === "/cli/" || path === "/cli") {
          request.url = `/cli.html${query === undefined ? "" : `?${query}`}`;
        }
        next();
      });
    },
    generateBundle(_, bundle) {
      const page = bundle["cli.html"];
      if (page?.type !== "asset") return;
      delete bundle["cli.html"];
      this.emitFile({
        type: "asset",
        fileName: "cli/index.html",
        source: page.source,
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), specPage(), landingResultsPlugin(), cliPage()],
  build: {
    target: "es2023",
    // Our content security policy allows neither data: URLs nor fetch, so
    // assets stay as files and the fetch-based preload polyfill is off.
    assetsInlineLimit: 0,
    modulePreload: { polyfill: false },
    rolldownOptions: {
      input: [
        "index.html",
        "docs/index.html",
        "app/index.html",
        "cli.html",
        "404.html",
      ],
    },
  },
  worker: { format: "es" },
  test: { include: ["tests/{unit,speed}/**/*.test.ts"] },
});
