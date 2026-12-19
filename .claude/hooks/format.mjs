// Formats a file after Claude edits it. Never blocks: CI reports what is left.
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { text } from "node:stream/consumers";

const input = JSON.parse(await text(process.stdin));
const file = input.tool_input?.file_path;

if (file) {
  const biome = createRequire(import.meta.url).resolve(
    "@biomejs/biome/bin/biome",
  );
  try {
    execFileSync(
      process.execPath,
      [biome, "check", "--write", "--no-errors-on-unmatched", file],
      { cwd: process.env.CLAUDE_PROJECT_DIR, stdio: "ignore" },
    );
  } catch {
    // Remaining lint errors surface when the turn ends.
  }
}
