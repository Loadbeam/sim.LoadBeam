// Limits the JavaScript a visitor waits for: everything a page needs to open.
// Parts that load only when somebody uses them have a limit each.
import { globSync, readFileSync } from "node:fs";
import { basename } from "node:path";
import { gzipSync } from "node:zlib";

const PAGE_KB = 150;
const PART_KB = 50;
/** @type {[string, string][]} Each site's build, by the address it serves. */
const SITES = [
  ["https://loadbeam.io", "apps/site/dist"],
  ["https://sim.loadbeam.io", "apps/sim/dist"],
];

/** @type {Map<string, { code: string, kb: number }>} */
let sizes = new Map();

/**
 * The scripts a file loads by itself. Vite writes `from"./a.js"` for these and
 * `import("./a.js")` for parts that wait. Workers start with their page.
 * @param {string} code
 */
const needs = (code) =>
  [
    ...code.matchAll(/(?:from|import)\s*["'`]\.\/([\w-]+\.js)["'`]/g),
    ...code.matchAll(/\/assets\/(worker-[\w-]+\.js)/g),
  ].map(([, name]) => name ?? "");

/** @param {string} html */
function filesOf(html) {
  const files = new Set(
    [...html.matchAll(/\/assets\/([\w-]+\.js)/g)].map(([, name]) => name ?? ""),
  );
  for (const name of files) {
    for (const next of needs(sizes.get(name)?.code ?? "")) files.add(next);
  }
  return files;
}

let failed = false;
/** @param {string} name @param {number} kb @param {number} limit */
function report(name, kb, limit) {
  const over = kb > limit;
  failed ||= over;
  console.log(
    `${kb.toFixed(1).padStart(6)} KB of ${limit}  ${name}${over ? "  OVER" : ""}`,
  );
}

for (const [site, dist] of SITES) {
  sizes = new Map(
    globSync(`${dist}/assets/*.js`).map((path) => {
      const code = readFileSync(path, "utf8");
      return [basename(path), { code, kb: gzipSync(code).length / 1024 }];
    }),
  );
  if (sizes.size === 0) {
    console.error(`No JavaScript found in ${dist}.`);
    failed = true;
    continue;
  }
  const opened = new Set();
  console.log(`${site}, to open a page, gzipped:`);
  for (const page of globSync(`${dist}/**/index.html`).sort()) {
    const files = filesOf(readFileSync(page, "utf8"));
    for (const name of files) opened.add(name);
    const kb = [...files].reduce((sum, n) => sum + (sizes.get(n)?.kb ?? 0), 0);
    report(page.slice(dist.length).replace("index.html", ""), kb, PAGE_KB);
  }
  console.log(`${site}, only when used:`);
  for (const [name, { kb }] of sizes) {
    if (!opened.has(name)) report(name, kb, PART_KB);
  }
}
if (failed) {
  console.error("Over budget, or a build is missing.");
  process.exit(1);
}
