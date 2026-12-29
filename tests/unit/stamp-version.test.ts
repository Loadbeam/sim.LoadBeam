import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { releaseOf } from "../../apps/sim/src/version.ts";
import { stampVersion } from "../../scripts/stamp-version.mjs";

const html = readFileSync("apps/site/index.html", "utf8");

test("stamps the version into index.html", () => {
  expect(stampVersion(html, "0.1.0")).toContain(
    '<meta name="app-version" content="0.1.0" />',
  );
});

test("rejects values that could break out of the attribute", () => {
  expect(() => stampVersion(html, '"><script>')).toThrow("Invalid version");
  expect(() => stampVersion(html, "")).toThrow("Invalid version");
});

test("fails when the placeholder is missing", () => {
  expect(() => stampVersion("<html></html>", "0.1.0")).toThrow("placeholder");
});

test("the simulator page has the placeholder too", () => {
  const app = readFileSync("apps/sim/app/index.html", "utf8");
  expect(stampVersion(app, "0.1.0")).toContain(
    '<meta name="app-version" content="0.1.0" />',
  );
});

test("a build between releases shows as the release before it", () => {
  expect(releaseOf("0.5.0-11-g0568fdb")).toBe("0.5.0");
  expect(releaseOf("0.5.0")).toBe("0.5.0");
  expect(releaseOf("dev")).toBe("dev");
  expect(releaseOf("0.6.0-beta.1")).toBe("0.6.0-beta.1");
});
