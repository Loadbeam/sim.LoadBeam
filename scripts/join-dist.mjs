// Joins the two sites' builds into dist/, which one Worker serves until the
// site moves to its own domain. A file both builds make must be the same,
// apart from the page-not-found page, where the site's is kept.
import {
  cpSync,
  existsSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { join } from "node:path";

const OUT = "dist";
const SIM = "apps/sim/dist";
const SITE = "apps/site/dist";
const EITHER = new Set(["404.html"]);

rmSync(OUT, { recursive: true, force: true });
cpSync(SIM, OUT, { recursive: true });
const clashes = readdirSync(SITE, { recursive: true, encoding: "utf8" }).filter(
  (name) => {
    const ours = join(SITE, name);
    const theirs = join(OUT, name);
    return (
      !EITHER.has(name) &&
      statSync(ours).isFile() &&
      existsSync(theirs) &&
      !readFileSync(ours).equals(readFileSync(theirs))
    );
  },
);
if (clashes.length > 0) {
  throw new Error(`Both sites build a different ${clashes.join(", ")}.`);
}
cpSync(SITE, OUT, { recursive: true });
