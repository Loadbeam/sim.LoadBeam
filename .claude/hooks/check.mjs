// Stops Claude finishing a turn while the code is broken. Skipped when no
// source, test or config file has uncommitted changes.
import { execSync } from "node:child_process";

const options = {
  cwd: process.env.CLAUDE_PROJECT_DIR,
  encoding: "utf8",
  stdio: "pipe",
};

const changed = execSync("git status --porcelain", options)
  .split("\n")
  .some((line) => /\.(ts|tsx|mjs|css|json|jsonc|html)"?$/.test(line));

if (changed) {
  try {
    execSync("pnpm check", options);
  } catch (error) {
    console.error(`pnpm check failed:\n${error.stdout}\n${error.stderr}`);
    process.exit(2);
  }
}
