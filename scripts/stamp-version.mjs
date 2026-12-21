// Writes the release version into the already tested pages, so the files that
// ship are the files CI checked apart from this one value.
import { readFileSync, writeFileSync } from "node:fs";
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

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const version = process.argv[2] ?? "";
  for (const page of ["index.html", "app/index.html"]) {
    const file = new URL(`../dist/${page}`, import.meta.url);
    writeFileSync(file, stampVersion(readFileSync(file, "utf8"), version));
  }
  console.log(`Stamped ${version}`);
}
