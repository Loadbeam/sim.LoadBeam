// Says which checks a change needs, from the files it touches. CI pipes
// `git diff --name-only` into it and reads key=value lines back.
//
//   git diff --name-only BASE...HEAD | node scripts/changes.mjs
//
// A push to main is judged the same way, from the commits it adds.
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
];

/**
 * Who uses each package: a change to it checks all of them.
 * @type {Record<"engine" | "ui" | "cockpit" | "cli", (keyof Checks)[]>}
 */
const PACKAGES = {
  engine: ["site", "sim", "cli", "terraform"],
  ui: ["site", "sim", "cli"],
  // The blog's build judges runs with the cockpit, and its tests run the CLI.
  cockpit: ["site", "sim", "cli"],
  cli: ["site", "cli"],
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

/**
 * True when a change reaches only loadbeam.io: nothing that is versioned
 * (the simulator, the command line or the engine) needs checking.
 * @param {Checks} needs
 */
export function siteOnly(needs) {
  return needs.site && !needs.sim && !needs.cli && !needs.terraform;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const files = readFileSync(0, "utf8").split("\n").filter(Boolean);
  const needs = affected(files);
  for (const [check, needed] of Object.entries(needs)) {
    process.stdout.write(`${check}=${needed}\n`);
  }
  process.stdout.write(`site_only=${siteOnly(needs)}\n`);
}
