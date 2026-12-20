// Limits the JavaScript a visitor waits for: everything a page needs to open.
// Parts that load only when somebody uses them have a limit each.
import { globSync, readFileSync } from "node:fs";
import { basename } from "node:path";
import { gzipSync } from "node:zlib";

const PAGE_KB = 150;
const PART_KB = 50;
const DIST = "dist";

const sizes = new Map(
  globSync(`${DIST}/assets/*.js`).map((path) => {
    const code = readFileSync(path, "utf8");
    return [basename(path), { code, kb: gzipSync(code).length / 1024 }];
  }),
);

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

let failed = sizes.size === 0;
/** @param {string} name @param {number} kb @param {number} limit */
function report(name, kb, limit) {
  const over = kb > limit;
  failed ||= over;
  console.log(
    `${kb.toFixed(1).padStart(6)} KB of ${limit}  ${name}${over ? "  OVER" : ""}`,
  );
}

const opened = new Set();
console.log("To open a page, gzipped:");
for (const page of globSync(`${DIST}/**/index.html`).sort()) {
  const files = filesOf(readFileSync(page, "utf8"));
  for (const name of files) opened.add(name);
  const kb = [...files].reduce((sum, n) => sum + (sizes.get(n)?.kb ?? 0), 0);
  report(page.slice(DIST.length).replace("index.html", ""), kb, PAGE_KB);
}
console.log("Only when used:");
for (const [name, { kb }] of sizes) {
  if (!opened.has(name)) report(name, kb, PART_KB);
}
if (failed) {
  console.error(sizes.size === 0 ? "No JavaScript found." : "Over budget.");
  process.exit(1);
}
