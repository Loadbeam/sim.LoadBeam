import { execFileSync } from "node:child_process";
import { expect, test } from "vitest";
import { affected } from "../../scripts/changes.mjs";

const none = { site: false, sim: false, cli: false, terraform: false };
const all = { site: true, sim: true, cli: true, terraform: true };

test.each([
  ["apps/site/src/landing/Landing.tsx", { ...none, site: true }],
  ["SPEC.md", { ...none, site: true }],
  ["docs/diagrams/hosting.svg", { ...none, site: true }],
  ["tests/e2e/site.test.ts", { ...none, site: true }],
  ["apps/sim/src/App.tsx", { ...none, sim: true }],
  ["tests/e2e/cockpit.test.ts", { ...none, sim: true }],
  ["packages/cockpit/src/report/report.ts", { ...none, sim: true, cli: true }],
  ["packages/ui/src/theme.ts", { ...none, site: true, sim: true, cli: true }],
  ["packages/engine/src/engine/simulate.ts", all],
  ["packages/cli/src/cli.ts", { ...none, cli: true }],
  ["action.yml", { ...none, cli: true }],
  ["tests/unit/terraform.test.ts", { ...none, terraform: true }],
  [".github/workflows/ci.yml", all],
  ["pnpm-lock.yaml", all],
  ["scripts/join-dist.mjs", all],
  ["tests/fixtures/stack.yaml", all],
  ["README.md", none],
  ["tests/unit/globe.test.ts", none],
])("%s needs the checks it can break", (file, needs) => {
  expect(affected([file])).toEqual(needs);
});

test("a change to several places needs each place's checks", () => {
  expect(
    affected(["apps/site/index.html", "packages/cli/README.md", "README.md"]),
  ).toEqual({ ...none, site: true, cli: true });
});

test("CI reads key=value lines, and --all runs every check", () => {
  const run = (args: string[]) =>
    execFileSync("node", ["scripts/changes.mjs", ...args], {
      input: "README.md\napps/site/cli.html\n",
      encoding: "utf8",
    });
  expect(run([])).toBe(
    "site=true\nsim=false\ncli=false\nterraform=false\ndeploy_site=true\ndeploy_sim=false\n",
  );
  expect(run(["--all"])).toBe(
    "site=true\nsim=true\ncli=true\nterraform=true\ndeploy_site=true\ndeploy_sim=false\n",
  );
});
