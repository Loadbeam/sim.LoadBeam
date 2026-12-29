// Writes the release version into the already tested pages, so the files that
// ship are the files CI checked apart from this one value.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const PLACEHOLDER = '<meta name="app-version" content="dev" />';

/**
 * @param {string} html
 * @param {string} version
 */
export function stampVersion(html, version) {
  if (!/^[0-9A-Za-z.+-]{1,64}$/.test(version)) {
    throw new Error(`Invalid version: ${JSON.stringify(version)}`);
  }
  if (html.split(PLACEHOLDER).length !== 2) {
    throw new Error("Expected exactly one app-version placeholder");
  }
  return html.replace(PLACEHOLDER, PLACEHOLDER.replace("dev", version));
}

// node scripts/stamp-version.mjs VERSION FOLDER PAGE...
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [version = "", folder = "", ...pages] = process.argv.slice(2);
  if (pages.length === 0) throw new Error("Name the pages to stamp.");
  for (const page of pages) {
    const file = join(folder, page);
    writeFileSync(file, stampVersion(readFileSync(file, "utf8"), version));
  }
  console.log(`Stamped ${version}`);
}
