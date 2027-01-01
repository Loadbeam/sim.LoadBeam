// Serves both sites as Cloudflare would, with their own headers and
// redirects: the simulator at http://localhost:4173, the site at :4174.
// Says "Both sites ready" once both answer, for Lighthouse to wait on.
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

// Wrangler's own script, run with this Node. Spawning "pnpm" fails on Windows,
// where it is pnpm.cmd, and a shell in between would outlive kill().
const WRANGLER = fileURLToPath(
  new URL("../node_modules/wrangler/bin/wrangler.js", import.meta.url),
);

/** @type {[name: string, config: string, port: string, inspector: string][]} */
const SITES = [
  ["simulator", "apps/sim/wrangler.jsonc", "4173", "9229"],
  ["site", "apps/site/wrangler.jsonc", "4174", "9230"],
];

let ready = 0;
const children = SITES.map(([name, config, port, inspector]) => {
  const child = spawn(
    process.execPath,
    [
      WRANGLER,
      "dev",
      "--config",
      config,
      "--port",
      port,
      "--inspector-port",
      inspector,
    ],
    { stdio: ["ignore", "pipe", "inherit"] },
  );
  let seen = false;
  child.stdout.on("data", (/** @type {Buffer} */ chunk) => {
    process.stdout.write(chunk);
    if (!seen && String(chunk).includes("Ready on")) {
      seen = true;
      process.stdout.write(`The ${name} is ready on port ${port}.\n`);
      if (++ready === SITES.length) {
        process.stdout.write("Both sites ready\n");
        process.stdout.write(
          "  Site:      http://localhost:4174/\n  Simulator: http://localhost:4173/app/\n",
        );
      }
    }
  });
  child.on("exit", (code) => {
    for (const other of children) other.kill();
    process.exit(code ?? 1);
  });
  return child;
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    for (const child of children) child.kill();
    process.exit(0);
  });
}
