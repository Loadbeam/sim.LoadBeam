import { join } from "node:path";
import { sharedFiles } from "@loadbeam/ui/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// sim.loadbeam.io: the simulator.
export default defineConfig({
  root: import.meta.dirname,
  plugins: [react(), sharedFiles()],
  build: {
    outDir: join(import.meta.dirname, "dist"),
    emptyOutDir: true,
    target: "es2023",
    // Our content security policy allows neither data: URLs nor fetch, so
    // assets stay as files and the fetch-based preload polyfill is off.
    assetsInlineLimit: 0,
    modulePreload: { polyfill: false },
    rolldownOptions: {
      input: ["app/index.html", "404.html"].map((page) =>
        join(import.meta.dirname, page),
      ),
    },
  },
  worker: { format: "es" },
});
