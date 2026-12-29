import { join } from "node:path";
import { defineConfig } from "vite";

// The release workflow sets the version being published. A local build says
// so instead of pretending to be a release.
const version = process.env.LOADBEAM_VERSION ?? "0.0.0-dev";

/** The command line: one file with the engine and the YAML parser inside. */
export default defineConfig({
  define: { __LOADBEAM_VERSION__: JSON.stringify(version) },
  publicDir: false,
  build: {
    ssr: join(import.meta.dirname, "src/main.ts"),
    outDir: join(import.meta.dirname, "dist"),
    emptyOutDir: true,
    target: "node22",
    // Readable, so anyone can check what they run.
    minify: false,
    rolldownOptions: {
      output: {
        entryFileNames: "loadbeam.mjs",
        banner: "#!/usr/bin/env node",
      },
    },
  },
  ssr: { noExternal: true },
});
