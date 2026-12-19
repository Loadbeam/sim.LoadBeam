import { readdirSync, readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";

const LIMIT_KB = 150;
const assets = new URL("../dist/assets/", import.meta.url);

let total = 0;
for (const name of readdirSync(assets).filter((f) => f.endsWith(".js"))) {
  const bytes = gzipSync(readFileSync(new URL(name, assets))).length;
  total += bytes;
  console.log(`${(bytes / 1024).toFixed(1)} KB  ${name}`);
}

const totalKb = total / 1024;
console.log(`${totalKb.toFixed(1)} KB of ${LIMIT_KB} KB gzipped JavaScript`);
if (total === 0 || totalKb > LIMIT_KB) {
  console.error(total === 0 ? "No JavaScript found." : "Over budget.");
  process.exit(1);
}
