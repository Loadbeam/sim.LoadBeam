import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";

// The compiler already hides browser APIs from the engine. These are part of
// the language itself, so they need a separate check.
const FORBIDDEN = [
  /\bMath\.random\b/,
  /\bDate\b/,
  /\bperformance\b/,
  /\bcrypto\b/,
];

const files = ["src/engine", "src/vendors", "src/scenarios", "src/cost"]
  .filter((dir) => existsSync(dir))
  .flatMap((dir) =>
    readdirSync(dir, { recursive: true, encoding: "utf8" })
      .filter((name) => name.endsWith(".ts"))
      .map((name) => join(dir, name)),
  );

test("engine files exist", () => {
  expect(files.length).toBeGreaterThan(0);
});

test.each(files)("%s uses no unseeded randomness or clock", (file) => {
  const code = readFileSync(file, "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/.*$/gm, "");
  for (const pattern of FORBIDDEN) {
    expect(code).not.toMatch(pattern);
  }
});
