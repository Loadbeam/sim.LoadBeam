// Says which checks a change needs, from the files it touches. CI pipes
// `git diff --name-only` into it and reads key=value lines back.
//
//   git diff --name-only BASE...HEAD | node scripts/changes.mjs [--all]
//
// --all runs every check, as a push to main does, and still says from the
// files which site needs deploying.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

/** A change here can break anything, so everything runs. */
const EVERYTHING = [
  /^\.github\//,
  /^scripts\//,
  /^tests\/fixtures\//,
  /^package\.json$/,
  /^pnpm-lock\.yaml$/,
  /^pnpm-workspace\.yaml$/,
  /^\.nvmrc$/,
  /^tsconfig[^/]*\.json$/,
  /^biome\.json$/,
  /^vitest\.config\.ts$/,
  /^playwright\.config\.ts$/,
  /^lighthouserc\.json$/,
  /^wrangler\.jsonc$/,
];

/**
 * Who uses each package: a change to it checks all of them.
 * @type {Record<"engine" | "ui" | "cockpit" | "cli", (keyof Checks)[]>}
 */
const PACKAGES = {
  engine: ["site", "sim", "cli", "terraform"],
  ui: ["site", "sim", "cli"],
  cockpit: ["sim", "cli"],
  cli: ["cli"],
};

/**
 * @typedef {{ site: boolean, sim: boolean, cli: boolean, terraform: boolean }} Checks
 * @param {string[]} files
 * @returns {Checks}
 */
export function affected(files) {
  const needs = { site: false, sim: false, cli: false, terraform: false };
  const add = (/** @type {(keyof Checks)[]} */ checks) => {
    for (const check of checks) needs[check] = true;
  };
  for (const file of files) {
    if (EVERYTHING.some((pattern) => pattern.test(file))) {
      add(["site", "sim", "cli", "terraform"]);
      continue;
    }
    const pkg = /^packages\/(engine|ui|cockpit|cli)\//.exec(file)?.[1];
    if (
      pkg === "engine" ||
      pkg === "ui" ||
      pkg === "cockpit" ||
      pkg === "cli"
    ) {
      add(PACKAGES[pkg]);
    } else if (
      /^apps\/site\//.test(file) ||
      file === "SPEC.md" ||
      /^docs\/diagrams\//.test(file) ||
      file === "tests/e2e/site.test.ts"
    ) {
      add(["site"]);
    } else if (/^apps\/sim\//.test(file) || /^tests\/e2e\//.test(file)) {
      add(["sim"]);
    } else if (file === "action.yml") {
      add(["cli"]);
    } else if (file === "tests/unit/terraform.test.ts") {
      add(["terraform"]);
    }
  }
  return needs;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const files = readFileSync(0, "utf8").split("\n").filter(Boolean);
  const needs = affected(files);
  const all = process.argv.includes("--all");
  for (const [check, needed] of Object.entries(needs)) {
    process.stdout.write(`${check}=${all || needed}\n`);
  }
  process.stdout.write(`deploy_site=${needs.site}\n`);
  process.stdout.write(`deploy_sim=${needs.sim}\n`);
}
