// Joins the two sites' builds into dist/, which one Worker serves until the
// site moves to its own domain. A file both builds make must be the same,
// apart from the page-not-found page, where the site's is kept.
import { cpSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

const OUT = "dist";
const SIM = "apps/sim/dist";
const SITE = "apps/site/dist";
const EITHER = new Set(["404.html"]);

/**
 * The simulator's copy of a file, or null if its build has none. Read in one
 * step, with no check before it, so nothing can change in between.
 * @param {string} name
 */
const simFile = (name) => {
  try {
    return readFileSync(join(OUT, name));
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return null;
    }
    throw error;
  }
};

rmSync(OUT, { recursive: true, force: true });
cpSync(SIM, OUT, { recursive: true });
const clashes = readdirSync(SITE, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile())
  .map((entry) => join(entry.parentPath, entry.name).slice(SITE.length + 1))
  .filter((name) => {
    if (EITHER.has(name)) return false;
    const theirs = simFile(name);
    return theirs !== null && !theirs.equals(readFileSync(join(SITE, name)));
  });
if (clashes.length > 0) {
  throw new Error(`Both sites build a different ${clashes.join(", ")}.`);
}
cpSync(SITE, OUT, { recursive: true });
