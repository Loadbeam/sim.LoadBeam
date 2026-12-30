// Keeps the "site" commit scope to changes that reach only loadbeam.io.
// The scope tells semantic-release to release nothing (release.config.mjs),
// so it must be on every releasing change to the site alone, and on nothing
// else. CI checks a pull request's title, which becomes the merged commit.
//
//   TITLE="fix(site): ..." SITE_ONLY=true node scripts/check-scope.mjs
import { pathToFileURL } from "node:url";

/** Types that make a release, as semantic-release's default rules say. */
const RELEASING = new Set(["feat", "fix", "perf"]);

/**
 * What is wrong with a title's scope for this change, or null if nothing.
 * Titles that are not Conventional Commits are left to commitlint.
 * @param {string} title
 * @param {boolean} onlySite
 * @returns {string | null}
 */
export function scopeProblem(title, onlySite) {
  const match = /^(\w+)(?:\(([^)]*)\))?(!?):/.exec(title);
  if (!match) return null;
  const [, type = "", scope, bang] = match;
  const site = scope === "site";
  if (site && !onlySite) {
    return `The site scope releases nothing, but this change reaches more than loadbeam.io. Drop the scope from "${type}(site)".`;
  }
  if (!site && onlySite && (RELEASING.has(type) || bang === "!")) {
    return `This change reaches only loadbeam.io, so it should not release a version. Use "${type}(site):" in the title.`;
  }
  return null;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const problem = scopeProblem(
    process.env.TITLE ?? "",
    process.env.SITE_ONLY === "true",
  );
  if (problem) {
    console.error(problem);
    process.exitCode = 1;
  }
}
