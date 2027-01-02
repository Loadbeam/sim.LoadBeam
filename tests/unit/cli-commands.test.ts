import { readFileSync } from "node:fs";
import { COUNTRIES } from "@loadbeam/engine/scenarios/countries.ts";
import { DEFAULT_LOAD, EXAMPLES } from "@loadbeam/engine/scenarios/examples.ts";
import { ONE } from "@loadbeam/engine/scenarios/failures.ts";
import {
  change,
  DEFAULT_SETUP,
  type Setup,
} from "@loadbeam/engine/scenarios/setup.ts";
import { readStackFile } from "@loadbeam/engine/scenarios/share.ts";
import { exportStack } from "@loadbeam/engine/scenarios/terraform.ts";
import { expect, test, vi } from "vitest";
import { cli, MISSED, PASSED, UNUSABLE } from "../../packages/cli/src/cli.ts";
import { LOCATIONS } from "../../packages/cli/src/explain.ts";
import { readShares, sized } from "../../packages/cli/src/init.ts";
import { SETTINGS } from "../../packages/cli/src/settings.ts";
import { readStacks, writeStacks } from "../../packages/cli/src/stacks.ts";
import { decodeLink } from "../../packages/engine/src/scenarios/share.ts";

// Many tests here run the stack several times, which takes a few seconds on
// a CI runner.
vi.setConfig({ testTimeout: 30_000 });

const example = EXAMPLES[0];
if (!example) throw new Error("missing example");
const made = { version: "0.7.0", day: "2026-12-26" };
// Two quick failures, so the many runs here stay fast.
const quick = writeStacks(
  {
    stack: example.proposed,
    load: DEFAULT_LOAD,
    goal: { recovery: 60, availability: 0.999 },
    failures: ["target", "surge"],
    counts: { ...ONE, ...example.counts },
  },
  made,
);

/** Turned on by a test that watches the results play. */
const terminal = {
  watching: false,
  waits: [] as number[],
  skipAfter: Infinity,
};

/** Runs the command against files in memory; `answers` makes it a terminal. */
async function run(
  args: string[],
  files: Record<string, string> = {},
  answers?: string[],
) {
  // A file given as undefined is one that isn't there.
  const disk = new Map(
    Object.entries({ "stack.yaml": quick, ...files }).filter(
      ([, text]) => text !== undefined,
    ),
  );
  const out: string[] = [];
  const err: string[] = [];
  const asked: string[] = [];
  const code = await cli(args, {
    read: (path) => {
      const text = disk.get(path);
      if (text === undefined) throw new Error("missing");
      return text;
    },
    append: (path, text) => disk.set(path, (disk.get(path) ?? "") + text),
    write: (path, text) => disk.set(path, text),
    exists: (path) => disk.has(path),
    now: () => new Date(2026, 11, 27),
    out: (text) => out.push(text),
    err: (text) => err.push(text),
    interactive: answers !== undefined,
    ask: async (question) => {
      asked.push(question);
      return answers?.shift() ?? null;
    },
    paint: { quiet: (t) => t, bad: (t) => t, strong: (t) => t },
    version: "0.7.0",
    watching: terminal.watching,
    keys: () => ({
      wait: async (ms) => {
        if (terminal.waits.length < terminal.skipAfter) terminal.waits.push(ms);
      },
      stop: () => {},
    }),
  });
  return { code, out: out.join(""), err: err.join(""), disk, asked };
}

// One run misses a 1 s goal and one meets a 270 s goal, at the same cost.
const MISS_THEN_MEET = ["--vary", "goal.recovery=1,270"];

test("every stack setting is explained, and nothing else claims to be one", () => {
  const stack = SETTINGS.filter(({ path }) => path.startsWith("stack."));
  expect(stack.map(({ path }) => path.slice(6)).sort()).toEqual(
    Object.keys(DEFAULT_SETUP).sort(),
  );
  for (const setting of SETTINGS) {
    expect(setting.help.length).toBeGreaterThan(10);
    for (const other of setting.related ?? []) {
      expect(SETTINGS.map(({ path }) => path)).toContain(other);
    }
  }
});

test("explain's Terraform names are the arguments the export writes", () => {
  const setup = change(DEFAULT_SETUP, { scaling: true, entry: "alias" });
  const { file } = exportStack({
    setup,
    load: DEFAULT_LOAD,
    goal: { recovery: 60, availability: 0.999 },
    day: "2026-12-30",
  });
  for (const key of [
    "interval",
    "timeout",
    "unhealthy",
    "crossZone",
    "algorithm",
    "instanceType",
    "maxPerZone",
    "cpuTarget",
    "boot",
    "healthCheckType",
  ] as (keyof Setup)[]) {
    const terraform = SETTINGS.find(
      ({ path }) => path === `stack.${key}`,
    )?.terraform;
    const argument = terraform
      ?.split(", ")[1]
      ?.split(" ")[0]
      ?.split(".")
      .at(-1);
    expect(argument, key).toBeDefined();
    expect(file, key).toMatch(new RegExp(`\\b${argument}\\s+=`));
  }
});

test("explain says what a setting is, found by its path or its AWS name", async () => {
  const { code, out } = await run(["explain", "stack.interval"]);
  expect(code).toBe(PASSED);
  expect(out).toMatch(/^stack\.interval: Check interval\n/);
  expect(out).toMatch(/AWS name +HealthCheckIntervalSeconds/);
  expect(out).toMatch(/Terraform +aws_lb_target_group, health_check\.interval/);
  expect(out).toMatch(/Values +5 to 60, in seconds/);
  expect(out).toMatch(/Default +30/);
  const aws = await run(["explain", "HealthCheckIntervalSeconds"]);
  expect(aws.out).toMatch(
    /^HealthCheckIntervalSeconds is stack\.interval in a stack file\.\n\nstack\.interval:/,
  );
});

test("explain lists a section, the sections, and every customer location", async () => {
  expect((await run(["explain", "stack"])).out).toMatch(
    /^stack: The stack to test\n\n {2}regions .*\n[\s\S]* {2}interval +Check interval: 5 to 60/,
  );
  expect((await run(["explain"])).out).toMatch(
    /^A stack file has these sections:/,
  );
  const places = (await run(["explain", "load.shares"])).out;
  expect(LOCATIONS).toHaveLength(59);
  expect(places).toMatch(/59 customer locations/);
  for (const { id } of LOCATIONS) expect(places).toContain(`    ${id} `);
});

test("explain suggests the setting a wrong name meant, and --json gives data", async () => {
  const { code, err } = await run(["explain", "healthcheck"]);
  expect(code).toBe(UNUSABLE);
  expect(err).toMatch(
    /no setting healthcheck\. Did you mean .*stack\.interval \(HealthCheckIntervalSeconds\)/,
  );
  expect((await run(["explain", "stack.intervall"])).err).toMatch(
    /Did you mean stack\.interval/,
  );
  const json = JSON.parse((await run(["explain", "stack.ttl", "--json"])).out);
  expect(json).toMatchObject({
    path: "stack.ttl",
    aws: "TTL",
    min: 10,
    max: 300,
  });
});

test("--set changes a value for one run and leaves the file as it was", async () => {
  const { code, out, disk } = await run([
    "run",
    "stack.yaml",
    "--set",
    "stack.interval=10",
  ]);
  expect(code).toBe(PASSED);
  expect(out).toMatch(/^With stack\.interval 10 \(\d+ in the file\)\.\n/);
  expect(disk.get("stack.yaml")).toBe(quick);
});

test("--set keeps the stack consistent, as the simulator's form does", async () => {
  const { out } = await run(["stack.yaml", "--set", "stack.balancer=NLB"]);
  expect(out).toMatch(
    /To keep the stack consistent, as the simulator does, also stack\.algorithm flow_hash/,
  );
});

test("--set refuses an unknown setting, a value out of range and a list", async () => {
  const unknown = await run(["stack.yaml", "--set", "healthcheck=10"]);
  expect(unknown.code).toBe(UNUSABLE);
  expect(unknown.err).toMatch(
    /^--set healthcheck: a stack file has no setting healthcheck\. Did you mean/,
  );
  const range = await run(["stack.yaml", "--set", "stack.interval=99"]);
  expect(range.err).toBe(
    "--set stack.interval=99: stack.interval must be 5 to 60, in seconds.\n",
  );
  expect((await run(["stack.yaml", "--set", "stack.regions=x"])).err).toMatch(
    /is a list\. Change it in the stack file/,
  );
  expect((await run(["stack.yaml", "--set", "stack.interval"])).err).toMatch(
    /write it as <path>=<value>/,
  );
  // A name from outside never reaches an object as a key.
  expect((await run(["stack.yaml", "--set", "__proto__=1"])).code).toBe(
    UNUSABLE,
  );
});

test("--vary runs every combination, and names the cheapest that meets the goal", async () => {
  const { code, out } = await run(["run", "stack.yaml", ...MISS_THEN_MEET]);
  expect(code).toBe(PASSED);
  expect(out).toMatch(
    /^2 runs, each testing 2 failures\.\nBest: #2, the cheapest/,
  );
  expect(out).toMatch(/\n 1 +1 +misses 1\/2 /);
  expect(out).toMatch(/\n 2 +270 +meets /);
  expect(out).toMatch(/To save run #2, add --save best/);
});

test("--vary exits 1 when no run meets the goal, and names the closest", async () => {
  const { code, out } = await run([
    "stack.yaml",
    "--vary",
    "goal.recovery=1,2",
  ]);
  expect(code).toBe(MISSED);
  expect(out).toMatch(/No run meets the goal in every failure\. Closest: #\d/);
});

test("--vary reads ranges, steps and lists, and stops above 100 runs", async () => {
  const ranged = await run([
    "stack.yaml",
    "--vary",
    "stack.interval=5..15:5",
    "--json",
  ]);
  const runs = JSON.parse(ranged.out).runs as { values: object }[];
  expect(runs.map(({ values }) => values)).toEqual([
    { "stack.interval": 5 },
    { "stack.interval": 10 },
    { "stack.interval": 15 },
  ]);
  const many = await run([
    "stack.yaml",
    "--vary",
    "stack.targetsPerZone=1..11",
    "--vary",
    "stack.interval=5..50:5",
  ]);
  expect(many.code).toBe(UNUSABLE);
  expect(many.err).toMatch(/^--vary would make 110 runs\. The most is 100\./);
  expect(many.out).toBe("");
  expect(
    (await run(["stack.yaml", "--vary", "stack.interval=5,5"])).err,
  ).toMatch(/listed twice/);
  expect(
    (await run(["stack.yaml", "--vary", "stack.interval=9..3"])).err,
  ).toMatch(/smaller number/);
});

test("--json with --vary gives every run, the best, and full results", async () => {
  const json = JSON.parse(
    (await run(["stack.yaml", ...MISS_THEN_MEET, "--json"])).out,
  );
  expect(json.best).toBe(2);
  expect(json.runs).toHaveLength(2);
  expect(json.runs[1]).toMatchObject({
    number: 2,
    values: { "goal.recovery": 270 },
    passed: true,
  });
  expect(json.runs[1].failures).toHaveLength(2);
});

test("--save best writes the best run, keeping every comment", async () => {
  const { code, out, disk } = await run([
    "stack.yaml",
    ...MISS_THEN_MEET,
    "--save",
    "best",
  ]);
  expect(code).toBe(PASSED);
  expect(out).toMatch(
    /Saved run #2 to stack\.yaml: goal\.recovery 60 → 270\.\n$/,
  );
  const saved = disk.get("stack.yaml") ?? "";
  expect(saved).toBe(quick.replace(/^ {2}recovery: 60$/m, "  recovery: 270"));
});

test("a run that misses the goal is never saved", async () => {
  const { code, err, disk } = await run([
    "stack.yaml",
    ...MISS_THEN_MEET,
    "--save",
    "1",
  ]);
  expect(code).toBe(MISSED);
  expect(err).toMatch(
    /Run #1 misses the goal in 1 of 2 failures\.\nNot saved: stack\.yaml keeps its values\./,
  );
  expect(disk.get("stack.yaml")).toBe(quick);
  const set = await run(["stack.yaml", "--set", "goal.recovery=1", "--save"]);
  expect(set.code).toBe(MISSED);
  expect(set.disk.get("stack.yaml")).toBe(quick);
});

test("--set with --save writes the values that met the goal", async () => {
  const { code, disk } = await run([
    "stack.yaml",
    "--set",
    "stack.interval=10",
    "--save",
  ]);
  expect(code).toBe(PASSED);
  expect(disk.get("stack.yaml")).toMatch(/^ {2}interval: 10 # Check interval/m);
});

test("in a terminal it asks which run to save, and Enter takes the best", async () => {
  const best = await run(["stack.yaml", ...MISS_THEN_MEET], {}, [""]);
  expect(best.asked).toEqual([
    "\nSave a run to stack.yaml? Enter its number, Enter for #2 (best), or n to skip: ",
  ]);
  expect(best.out).toMatch(/Saved run #2 to stack\.yaml/);
  const skipped = await run(["stack.yaml", ...MISS_THEN_MEET], {}, ["n"]);
  expect(skipped.disk.get("stack.yaml")).toBe(quick);
  const retried = await run(["stack.yaml", ...MISS_THEN_MEET], {}, ["7", "2"]);
  expect(retried.err).toMatch(/Enter a run's number from 1 to 2, or n/);
  expect(retried.out).toMatch(/Saved run #2/);
});

test("--out saves to another file, and --out - prints only the file", async () => {
  const other = await run([
    "stack.yaml",
    ...MISS_THEN_MEET,
    "--save",
    "best",
    "--out",
    "custom.yaml",
  ]);
  expect(other.disk.get("stack.yaml")).toBe(quick);
  expect(other.disk.get("custom.yaml")).toMatch(/^ {2}recovery: 270$/m);
  const printed = await run([
    "stack.yaml",
    ...MISS_THEN_MEET,
    "--save",
    "best",
    "--out",
    "-",
  ]);
  expect(printed.out).toMatch(/^# Loadbeam stack/);
  expect(readStacks(printed.out, "-").goal.recovery).toBe(270);
  expect(printed.err).toMatch(/2 runs, each testing/);
});

test("--save and --out are refused where they make no sense", async () => {
  expect((await run(["stack.yaml", "--save", "2"])).err).toMatch(
    /chooses a run from --vary/,
  );
  expect((await run(["stack.yaml", ...MISS_THEN_MEET, "--save"])).err).toMatch(
    /give --save the run to keep/,
  );
  expect((await run(["stack.yaml", "--out", "x.yaml"])).err).toMatch(
    /Add --save/,
  );
  expect(
    (await run(["stack.yaml", ...MISS_THEN_MEET, "--report", "r.html"])).code,
  ).toBe(UNUSABLE);
  expect(
    (await run(["stack.yaml", ...MISS_THEN_MEET, "--save", "9"])).err,
  ).toMatch(/there is no run 9/);
});

test("-f names the file, and loadbeam <file> still runs it", async () => {
  expect((await run(["run", "-f", "stack.yaml"])).code).toBe(PASSED);
  expect((await run(["stack.yaml"])).code).toBe(PASSED);
  expect((await run(["run", "-f", "stack.yaml", "other.yaml"])).code).toBe(
    UNUSABLE,
  );
});

test("a 0.12 file's list of assumed values still warns", async () => {
  const assumed = `${quick}assumed:\n  - stack.capacity\n  - load.peak\n`;
  const { code, err } = await run(["stack.yaml"], { "stack.yaml": assumed });
  expect(code).toBe(PASSED);
  expect(err).toMatch(
    /^Warning: 2 values in stack\.yaml are defaults, not measurements: stack\.capacity \(for [\w.]+\), load\.peak\.\nMeasure each, set it in stack\.yaml and take it out of assumed\./,
  );
  const wrong = await run(["stack.yaml"], {
    "stack.yaml": `${quick}assumed:\n  - stack.capacty\n`,
  });
  expect(wrong.code).toBe(UNUSABLE);
  expect(wrong.err).toMatch(
    /assumed lists stack\.capacty, which is not a setting\. Did you mean stack\.capacity/,
  );
  expect(() =>
    readStackFile({ ...readStacks(quick, "s"), assumed: ["x", "x"] }),
  ).toThrow(/assumed must be a list of different settings/);
  expect((await run(["stack.yaml"])).err).toBe("");
});

test("init writes a stack file from options, without asking anywhere but a terminal", async () => {
  const { code, out, disk } = await run([
    "init",
    "--out",
    "s.yaml",
    "--regions",
    "us-east-1,us-west-2",
    "--traffic",
    "2400",
    "--entry",
    "accelerator",
    "--recovery",
    "45",
  ]);
  expect(code).toBe(PASSED);
  expect(out).toMatch(
    /^Wrote s\.yaml: 2 regions, 2,400 requests a second, recover within 45 s at 99\.9%\./,
  );
  expect(out).toMatch(/2 values are defaults, commented out\. Measure each/);
  const file = readStacks(disk.get("s.yaml") ?? "", "s.yaml");
  expect(file.stack.regions.map(({ id }) => id)).toEqual([
    "us-east-1",
    "us-west-2",
  ]);
  expect(file.stack.entry).toBe("accelerator");
  expect(file.load).toMatchObject({ traffic: 2400, split: "worldwide" });
  expect(file.goal.recovery).toBe(45);
  expect(file.failures).toEqual(["target", "zone"]);
  expect(file.assumed).toEqual(["load.peak", "stack.capacity"]);
  expect(disk.get("s.yaml")).toMatch(/^ {2}# peak: 1\.3$/m);
  expect(disk.get("s.yaml")).toMatch(/^ {2}# capacity: \d+$/m);
  expect(disk.get("s.yaml")).not.toMatch(/^assumed:/m);
  expect(disk.get("s.yaml")).toMatch(
    /^# Made by loadbeam init 0\.7\.0 on 2026-12-27/m,
  );
  // The file it writes runs as it is.
  expect(
    (await run(["s.yaml"], { "s.yaml": disk.get("s.yaml") ?? "" })).code,
  ).not.toBe(UNUSABLE);
});

test("init never replaces a file unless asked, and --out - prints it", async () => {
  const kept = await run(["init"]);
  expect(kept.code).toBe(UNUSABLE);
  expect(kept.err).toMatch(/stack\.yaml already exists\. Add --force/);
  expect(kept.disk.get("stack.yaml")).toBe(quick);
  expect((await run(["init", "--force"])).disk.get("stack.yaml")).not.toBe(
    quick,
  );
  const printed = await run(["init", "--out", "-"]);
  expect(printed.out).toMatch(/^# Loadbeam stack/);
  expect(printed.err).toMatch(/^Printed the stack file/);
});

test("init asks in a terminal, and Enter keeps each default", async () => {
  const { asked, disk, code } = await run(["init", "--out", "new.yaml"], {}, [
    "us-east-1, us-west-2",
    "",
    "2400",
    "us 60, germany 40",
    "",
    "",
    "",
    "",
  ]);
  expect(code).toBe(PASSED);
  expect(asked).toEqual([
    "Regions, the main one first [us-east-1]: ",
    "Zones in each region: one number, or one for each [3]: ",
    "Requests a second on a normal day [1000]: ",
    "Customers, load.shares: worldwide, or locations with shares [worldwide]: ",
    "Load balancer: ALB or NLB [ALB]: ",
    "Entry point: failover, latency or accelerator [failover]: ",
    "Recover within, in seconds [120]: ",
    "Availability: 0.99, 0.999, 0.9995 or 0.9999 [0.999]: ",
  ]);
  const file = readStacks(disk.get("new.yaml") ?? "", "new.yaml");
  expect(file.stack.entry).toBe("failover");
  expect(file.assumed).not.toContain("load.traffic");
});

test("init asks again after an answer it can't use", async () => {
  const { err, code } = await run(["init", "--out", "new.yaml"], {}, [
    "mars-1",
    "us-east-1",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
  ]);
  expect(code).toBe(PASSED);
  expect(err).toMatch(/mars-1 is not an AWS region the simulator has/);
});

test("init takes traffic nobody gave as assumed, and refuses a bad option", async () => {
  const { disk } = await run(["init", "--out", "new.yaml"]);
  expect(readStacks(disk.get("new.yaml") ?? "", "x").assumed).toContain(
    "load.traffic",
  );
  const bad = await run(["init", "--out", "new.yaml", "--entry", "failover"]);
  expect(bad.code).toBe(UNUSABLE);
  expect(bad.err).toMatch(
    /With 1 region, the entry point is one of alias, accelerator/,
  );
});

test("shares: by location, countries split by population, or evenly", () => {
  const split = readShares("us 60, germany 25, japan 15");
  expect(split.split).toBe("own");
  expect(split.shares).toEqual([
    { country: "us-east", share: 22.8 },
    { country: "us-central", share: 22.8 },
    { country: "us-west", share: 14.4 },
    { country: "germany", share: 25 },
    { country: "japan", share: 15 },
  ]);
  expect(split.notes[0]).toMatch(/^us is 3 locations in a stack file/);
  expect(readShares("us-east=60,United Kingdom=40").shares).toEqual([
    { country: "us-east", share: 60 },
    { country: "united-kingdom", share: 40 },
  ]);
  expect(readShares("germany, japan").shares).toEqual([
    { country: "germany", share: 50 },
    { country: "japan", share: 50 },
  ]);
  // Counts from analytics are proportions too.
  expect(readShares("germany=4500,japan=1500").shares).toEqual([
    { country: "germany", share: 75 },
    { country: "japan", share: 25 },
  ]);
  expect(readShares("Worldwide")).toEqual({
    split: "worldwide",
    shares: [],
    notes: [],
  });
  expect(() => readShares("germany 50, japan")).toThrow(
    /Give every location a share/,
  );
  expect(() => readShares("germanyy 50")).toThrow(
    /not a customer location\. Did you mean germany/,
  );
  expect(() => readShares("us-east 10, us 20")).toThrow(
    /us-east is named twice/,
  );
});

test("init sizes the stack so each region serves its customers at peak", () => {
  const regions = [
    { id: "us-east-1" as const, zones: 2 },
    { id: "eu-central-1" as const, zones: 2 },
  ];
  const load = {
    ...DEFAULT_LOAD,
    traffic: 2000,
    split: "own" as const,
    shares: [
      { country: "us-east" as const, share: 1 },
      { country: "germany" as const, share: 1 },
    ],
  };
  // Enough targets for the peak at most 70% busy, and at most 90% busy in the
  // zones left when one is lost: with two zones, one zone carries it all.
  const enough = (served: number) =>
    Math.max(
      Math.ceil((served * 1.3) / (220 * 0.7) / 2),
      Math.ceil((served * 1.3) / (220 * 0.9) / 1),
    );
  const nearest = change(DEFAULT_SETUP, { regions, entry: "latency" });
  // 1,000 a second each.
  expect(sized(nearest, load).perZone).toBe(enough(1000));
  // With failover the main region serves everyone.
  const failover = change(DEFAULT_SETUP, { regions, entry: "failover" });
  expect(sized(failover, load).perZone).toBe(enough(2000));
  // With three zones, two are left when one is lost.
  const three = change(DEFAULT_SETUP, {
    regions: regions.map(({ id }) => ({ id, zones: 3 })),
    entry: "failover",
  });
  expect(sized(three, load).perZone).toBe(
    Math.max(
      Math.ceil((2000 * 1.3) / (220 * 0.7) / 3),
      Math.ceil((2000 * 1.3) / (220 * 0.9) / 2),
    ),
  );
});

test("the top-level help lists the commands", async () => {
  const { out, code } = await run(["--help"]);
  expect(code).toBe(PASSED);
  expect(out).toMatch(/init +Write a stack file/);
  expect(out).toMatch(/run +Run the stack file/);
  expect(out).toMatch(/help \[command\] +Print this help/);
  expect(out).toMatch(/explain \[setting\] +Say what a setting means/);
  expect((await run(["run", "--help"])).out).toMatch(/--vary <path>=<values>/);
  expect((await run(["init", "--help"])).out).toMatch(/--shares <list>/);
  expect((await run(["init", "--help"])).out).not.toMatch(/--customers/);
  // --help anywhere on the line, and loadbeam help, print the same.
  expect((await run(["init", "--shares", "--help"])).out).toBe(
    (await run(["help", "init"])).out,
  );
  expect((await run(["stack.yaml", "--set", "x", "-h"])).out).toBe(
    (await run(["help", "run"])).out,
  );
  expect((await run(["help"])).out).toBe(out);
  expect((await run(["help", "nope"])).code).toBe(UNUSABLE);
  // Every help screen points at explain, and explain back at help.
  for (const command of ["run", "init", "explain"]) {
    expect((await run(["help", command])).out).toMatch(
      /loadbeam (?:explain|help)/,
    );
  }
  for (const command of ["", "run", "init", "explain"]) {
    expect((await run(["help", command].filter(Boolean))).out).not.toMatch(
      /kube/i,
    );
  }
});

test("the docs list exactly the engine's customer locations, with their worldwide shares", () => {
  const spec = readFileSync("SPEC.md", "utf8");
  const table = spec
    .split("#### Customer locations")[1]
    ?.split("\n\n")
    .find((part) => part.startsWith("| In the file |"));
  const rows = (table ?? "").split("\n").slice(2);
  const total = Object.values(COUNTRIES).reduce(
    (sum, { users }) => sum + users,
    0,
  );
  expect(rows).toEqual(
    Object.entries(COUNTRIES).map(([id, { name, users }]) => {
      const share = (100 * users) / total;
      return `| \`${id}\` | ${name} | ${share < 0.05 ? "under 0.1%" : `${share.toFixed(1)}%`} |`;
    }),
  );
  // Every location in the docs is one a stack file accepts.
  for (const [id] of Object.entries(COUNTRIES)) {
    expect(() => readShares(`${id} 1`)).not.toThrow();
  }
});

test("--json stays clean JSON with --set and --save; messages go to standard error", async () => {
  const set = await run(["stack.yaml", "--set", "stack.interval=10", "--json"]);
  expect(JSON.parse(set.out).passed).toBe(true);
  expect(set.err).toMatch(/^With stack\.interval 10/);
  const saved = await run([
    "stack.yaml",
    ...MISS_THEN_MEET,
    "--json",
    "--save",
    "best",
  ]);
  expect(JSON.parse(saved.out).best).toBe(2);
  expect(saved.err).toMatch(/Saved run #2/);
  expect(
    (
      await run([
        "stack.yaml",
        "--set",
        "stack.interval=10",
        "--json",
        "--save",
        "--out",
        "-",
      ])
    ).code,
  ).toBe(UNUSABLE);
});

test("a value the simulator would change is refused, not run as something else", async () => {
  const { code, err } = await run([
    "stack.yaml",
    "--set",
    "stack.routingPercent=50",
    "--set",
    "stack.dnsPercent=25",
  ]);
  expect(code).toBe(UNUSABLE);
  expect(err).toMatch(
    /^stack\.dnsPercent=25: stack\.dnsPercent is 25, but behind Global Accelerator it must be off\./,
  );
  // Every combination is checked before any runs.
  const varied = await run([
    "stack.yaml",
    "--set",
    "stack.routingPercent=50",
    "--vary",
    "stack.dnsPercent=25,75",
  ]);
  expect(varied.code).toBe(UNUSABLE);
  expect(varied.out).toBe("");
});

test("--vary says which runs change another setting to keep the stack consistent", async () => {
  const { out } = await run(["stack.yaml", "--vary", "stack.balancer=ALB,NLB"]);
  expect(out).toMatch(
    /these runs also change:\n {2}#2: .*stack\.algorithm flow_hash/,
  );
});

test("a setting given twice is refused, and the cap counts every combination", async () => {
  expect(
    (
      await run([
        "stack.yaml",
        "--vary",
        "stack.interval=10,30",
        "--vary",
        "stack.interval=5,60",
      ])
    ).err,
  ).toMatch(/given twice/);
  expect(
    (
      await run([
        "stack.yaml",
        "--set",
        "stack.interval=10",
        "--vary",
        "stack.interval=20,30",
      ])
    ).err,
  ).toMatch(/given more than once/);
  expect(
    (
      await run([
        "stack.yaml",
        "--set",
        "stack.interval=10",
        "--set",
        "stack.interval=20",
      ])
    ).err,
  ).toMatch(/given more than once/);
  const many = await run([
    "stack.yaml",
    "--vary",
    "stack.targetsPerZone=1..200",
    "--vary",
    "stack.interval=10,30",
  ]);
  expect(many.err).toMatch(/^--vary would make 400 runs\./);
});

test("a run number that doesn't exist is refused before anything runs", async () => {
  const { code, err, out } = await run([
    "stack.yaml",
    ...MISS_THEN_MEET,
    "--save",
    "9",
  ]);
  expect(code).toBe(UNUSABLE);
  expect(err).toBe("--save 9: there is no run 9. The runs are 1 to 2.\n");
  expect(out).toBe("");
});

test("--out says so when nothing was saved to it", async () => {
  const { err, disk } = await run(
    ["stack.yaml", ...MISS_THEN_MEET, "--out", "new.yaml"],
    {},
    ["n"],
  );
  expect(err).toMatch(/Nothing was saved, so new\.yaml was not written\./);
  expect(disk.has("new.yaml")).toBe(false);
  expect(
    (
      await run(
        ["stack.yaml", ...MISS_THEN_MEET, "--out", "new.yaml", "--json"],
        {},
        [],
      )
    ).err,
  ).toMatch(/Add --save/);
});

test("in a terminal, choosing a run that misses saves nothing", async () => {
  const { code, err, disk } = await run(["stack.yaml", ...MISS_THEN_MEET], {}, [
    "1",
  ]);
  expect(code).toBe(MISSED);
  expect(err).toMatch(/Run #1 misses the goal in 1 of 2 failures\.\nNot saved/);
  expect(disk.get("stack.yaml")).toBe(quick);
});

test("--save changes only the values' characters in a file written by hand", async () => {
  const hand = quick
    .replace(/^ {2}/gm, "    ")
    .replace(
      /^ {4}interval: (\d+).*$/m,
      "    interval:   $1   # every so often",
    );
  const { code, disk } = await run(
    ["stack.yaml", "--set", "stack.interval=10", "--save"],
    { "stack.yaml": hand },
  );
  expect(code).toBe(PASSED);
  expect(disk.get("stack.yaml")).toBe(
    hand.replace(/^ {4}interval: {3}\d+/m, "    interval:   10"),
  );
});

test("assumed may list single values only", async () => {
  const { code, err } = await run(["stack.yaml"], {
    "stack.yaml": `${quick}assumed:\n  - stack.regions\n`,
  });
  expect(code).toBe(UNUSABLE);
  expect(err).toMatch(
    /assumed lists stack\.regions, a list\. Only single values/,
  );
});

test("init says how busy targets are when it reaches the most a stack can have", async () => {
  const { out } = await run([
    "init",
    "--out",
    "big.yaml",
    "--zones",
    "1",
    "--traffic",
    "1000000",
  ]);
  expect(out).toMatch(
    /It has 5000 targets in each zone, the most it can have, so at peak its busiest targets are \d+% busy\./,
  );
  const failover = await run([
    "init",
    "--out",
    "f.yaml",
    "--regions",
    "us-east-1,us-west-2",
  ]);
  expect(failover.out).toMatch(/the main region serves every customer/);
});

test("a mistyped place is matched by spelling", () => {
  expect(() => readShares("Jpan 10")).toThrow(/Did you mean japan/);
});

test("a commented-out value is a default, and uncommenting it makes it measured", async () => {
  const commented = quick
    .replace(/^ {2}capacity: (\d+).*$/m, "  # capacity: $1")
    .replace(/^ {2}peak: (.+)$/m, "  # peak: $1");
  const { code, err } = await run(["stack.yaml"], { "stack.yaml": commented });
  expect(code).not.toBe(UNUSABLE);
  expect(err).toMatch(
    /^Warning: 2 values in stack\.yaml are defaults, not measurements: load\.peak, stack\.capacity \(for [\w.]+\)\.\nUncomment each once you've measured it\./,
  );
  // The same value, uncommented, is a measurement.
  const same = commented.replace("  # peak: ", "  peak: ");
  expect((await run(["stack.yaml"], { "stack.yaml": same })).err).toMatch(
    /1 value in stack\.yaml is a default, not a measurement: stack\.capacity \(for [\w.]+\)\./,
  );
  // Boot time is assumed only with auto scaling.
  const noBoot = quick.replace(/^ {2}boot: .*\n/m, "");
  expect((await run(["stack.yaml"], { "stack.yaml": noBoot })).err).toBe("");
  const scaling = noBoot.replace(/^ {2}scaling: false/m, "  scaling: true");
  expect((await run(["stack.yaml"], { "stack.yaml": scaling })).err).toMatch(
    /defaults?, not (?:a )?measurements?: stack\.boot\./,
  );
});

test("--save writes a value over its commented-out line, even the default", async () => {
  const commented = quick.replace(
    /^ {2}capacity: (\d+).*$/m,
    "  # capacity: $1",
  );
  const capacity = /^ {2}capacity: (\d+)/m.exec(quick)?.[1] ?? "";
  const { disk } = await run(
    [
      "run",
      "-f",
      "stack.yaml",
      "--set",
      `stack.capacity=${capacity}`,
      "--save",
      "--out",
      "s.yaml",
    ],
    { "stack.yaml": commented },
  );
  const saved = disk.get("s.yaml") ?? "";
  expect(saved).toMatch(new RegExp(`^ {2}capacity: ${capacity}$`, "m"));
  expect(saved).not.toMatch(/# capacity:/);
  expect((await run(["s.yaml"], { "s.yaml": saved })).err).toBe("");
});

test("in a terminal the results play at the simulator's speed, and only there", async () => {
  terminal.watching = true;
  terminal.waits = [];
  try {
    const played = await run(["run"]);
    expect(played.err).toMatch(/Press any key to skip/);
    expect(terminal.waits.length).toBeGreaterThan(0);
    // 16 simulated seconds to a real second.
    const stamps = [...played.out.matchAll(/^ +[+−](\d+\.\d)s/gm)].map((m) =>
      Number(m[1]),
    );
    expect(Math.max(...terminal.waits)).toBeLessThanOrEqual(
      ((Math.max(...stamps) + 10) / 16) * 1000 + 1,
    );
    expect(played.out).toBe((await run(["run", "--no-pace"])).out);
    for (const quiet of [
      ["run", "--no-pace"],
      ["run", "--json"],
      ["run", "--vary", "goal.recovery=60,90"],
    ]) {
      terminal.waits = [];
      await run(quiet);
      expect(terminal.waits).toEqual([]);
    }
  } finally {
    terminal.watching = false;
  }
});

test("every run says what the stack costs a month", async () => {
  const { out } = await run(["run"]);
  expect(out).toMatch(/^Goal: .*\nCost: \$[\d,]+ a month\.\n/);
  const json = JSON.parse((await run(["run", "--json"])).out);
  expect(json.monthlyCost).toBeGreaterThan(0);
});

test("init takes zones as one number for every region, or one for each", async () => {
  const regions = ["--regions", "ca-central-1,ca-west-1,us-east-1"];
  const each = await run([
    "init",
    "--out",
    "-",
    ...regions,
    "--zones",
    "3,3,6",
  ]);
  expect(each.code).toBe(PASSED);
  expect(
    readStacks(each.out, "s").stack.regions.map(({ zones }) => zones),
  ).toEqual([3, 3, 6]);
  const one = await run(["init", "--out", "-", ...regions, "--zones", "6"]);
  expect(one.code).toBe(UNUSABLE);
  expect(one.err).toMatch(
    /^ca-central-1 and ca-west-1 have 3 zones, so one number for every region is 1 to 3\. Give one for each region instead, such as 3,3,6\./,
  );
  const wrong = await run([
    "init",
    "--out",
    "-",
    ...regions,
    "--zones",
    "3,4,6",
  ]);
  expect(wrong.err).toMatch(
    /^Zones 4 for ca-west-1: it has 3 zones, so it can have 1 to 3\./,
  );
  expect(
    (await run(["init", "--out", "-", ...regions, "--zones", "3,3"])).err,
  ).toMatch(/one for each of the 3 regions/);
});

test("init --shares sets load.shares, and --customers still works with a warning", async () => {
  const shares = await run([
    "init",
    "--out",
    "-",
    "--shares",
    "us=60,germany=40",
  ]);
  expect(shares.code).toBe(PASSED);
  expect(readStacks(shares.out, "s").load.split).toBe("own");
  const old = await run([
    "init",
    "--out",
    "-",
    "--customers",
    "us=60,germany=40",
  ]);
  expect(old.out).toBe(shares.out);
  expect(old.err).toMatch(/^Warning: --customers is now --shares/);
  expect(
    (
      await run([
        "init",
        "--out",
        "-",
        "--shares",
        "germany",
        "--customers",
        "japan",
      ])
    ).code,
  ).toBe(UNUSABLE);
  expect(
    (await run(["init", "--out", "-", "--shares", "atlantis"])).err,
  ).toMatch(/^atlantis is not a customer location\./);
});

test("init keeps failures in the order given, and refuses one twice", async () => {
  const given = await run(["init", "--out", "-", "--failures", "surge,target"]);
  expect(readStacks(given.out, "s").failures).toEqual(["surge", "target"]);
  expect(
    (await run(["init", "--out", "-", "--failures", "zone,zone"])).err,
  ).toMatch(/^zone is named twice\./);
});

test("-f names the file for init and run; stack.yaml is the default", async () => {
  const made = await run(["init", "-f", "other.yaml"], { "stack.yaml": "" });
  expect(made.disk.has("other.yaml")).toBe(true);
  const none = await run(["run"], {
    "stack.yaml": undefined as unknown as string,
  });
  expect(none.err).toBe(
    "There's no stack.yaml here. Run loadbeam init to make one, or name another file with -f.\n",
  );
  expect((await run(["run"])).code).not.toBe(UNUSABLE);
  expect((await run(["run", "-f", "stack.yaml"])).out).toBe(
    (await run(["run"])).out,
  );
});

test("explain says how capacity follows the instance type, and formats big numbers", async () => {
  const capacity = (await run(["explain", "stack.capacity"])).out.replace(
    /\s+/g,
    " ",
  );
  expect(capacity).toMatch(/per target on stack\.instanceType/);
  expect(capacity).toMatch(/--set stack\.instanceType=<type> --save/);
  const type = (await run(["explain", "stack.instanceType"])).out;
  expect(type.replace(/\s+/g, " ")).toMatch(/explain stack\.capacity/);
  const traffic = (await run(["explain", "load.traffic"])).out;
  expect(traffic).toMatch(/1 to 1,000,000/);
  expect(traffic).toMatch(/600,000 requests/);
  expect((await run(["explain", "load.responseKb"])).out).toMatch(
    /only the cost/,
  );
});

test("the docs, README and help never name Kubernetes or kubectl", async () => {
  for (const file of ["SPEC.md", "packages/cli/README.md"]) {
    expect(readFileSync(file, "utf8")).not.toMatch(/kubernetes|kubectl/i);
  }
});

test("a file's failures in any order still give a report whose link opens", async () => {
  const swapped = quick.replace(
    /^ {2}- target\n {2}- surge$/m,
    "  - surge\n  - target",
  );
  const { code, disk } = await run(["run", "--report", "r.html"], {
    "stack.yaml": swapped,
  });
  expect(code).not.toBe(UNUSABLE);
  const link = /href="(https:\/\/sim\.loadbeam\.io\/app\/[^"]*#[^"]+)"/.exec(
    disk.get("r.html") ?? "",
  )?.[1];
  expect(link).toBeDefined();
  expect(() =>
    decodeLink(new URL((link ?? "").replaceAll("&amp;", "&")).hash),
  ).not.toThrow();
});

test("an unknown instance type is refused by name, even with capacity commented out", async () => {
  const odd = quick
    .replace(/^ {2}instanceType: \S+/m, "  instanceType: constructor")
    .replace(/^ {2}capacity: (\d+).*$/m, "  # capacity: $1");
  expect((await run(["run"], { "stack.yaml": odd })).err).toMatch(
    /stack\.instanceType must be/,
  );
});

test("init in a terminal says how a country splits, given as an option too", async () => {
  const { err } = await run(
    ["init", "--out", "-", "--shares", "us=60,germany=40"],
    {},
    ["", "", "", "", "", "", "", ""],
  );
  expect(err).toMatch(/us is 3 locations in a stack file/);
});

test("--save takes a saved value out of a 0.12 assumed list", async () => {
  const old = `${quick}assumed:\n  - stack.capacity\n  - load.peak\n`;
  const one = await run(
    ["run", "--set", "stack.capacity=300", "--save", "--out", "s.yaml"],
    {
      "stack.yaml": old,
    },
  );
  const saved = one.disk.get("s.yaml") ?? "";
  expect(saved).toMatch(/^assumed:\n {2}- load\.peak\n/m);
  expect(saved).not.toMatch(/- stack\.capacity/);
  const both = await run(
    [
      "run",
      "-f",
      "s.yaml",
      "--set",
      "load.peak=1.5",
      "--save",
      "--out",
      "t.yaml",
    ],
    { "s.yaml": saved },
  );
  expect(both.disk.get("t.yaml")).not.toMatch(/^assumed:/m);
  expect(
    (
      await run(["run", "-f", "t.yaml"], {
        "t.yaml": both.disk.get("t.yaml") ?? "",
      })
    ).err,
  ).toBe("");
});

test("a new instance type keeps an unmeasured capacity commented out, for the new type", async () => {
  const commented = quick.replace(
    /^ {2}capacity: (\d+).*$/m,
    "  # capacity: $1",
  );
  const type = /^ {2}instanceType: (\S+)/m.exec(quick)?.[1] ?? "";
  const other = type === "c7g.xlarge" ? "c7g.2xlarge" : "c7g.xlarge";
  const { disk, err } = await run(
    [
      "run",
      "--set",
      `stack.instanceType=${other}`,
      "--save",
      "--out",
      "s.yaml",
      "--no-pace",
    ],
    { "stack.yaml": commented },
  );
  expect(err).toContain(`stack.capacity (for ${other})`);
  const saved = disk.get("s.yaml") ?? "";
  expect(saved).toMatch(/^ {2}# capacity: \d+$/m);
  expect(saved).not.toMatch(/^ {2}capacity:/m);
});

// A first run should show a stack that works, so a new user starts from a pass
// and explores from there: init's stack meets its goal in its own failures.
test("a first run of init's stack meets the goal", async () => {
  for (const options of [
    [],
    ["--regions", "us-east-1,us-west-2"],
    ["--regions", "us-east-1,eu-west-1", "--entry", "latency"],
    ["--regions", "us-east-1,eu-west-1", "--entry", "accelerator"],
    ["--balancer", "NLB"],
    ["--traffic", "20000"],
  ]) {
    const made = await run(["init", "--force", ...options]);
    expect(made.code, options.join(" ")).toBe(PASSED);
    const file = made.disk.get("stack.yaml") ?? "";
    const { code, out } = await run(["run"], { "stack.yaml": file });
    expect(code, `${options.join(" ")}: ${out}`).toBe(PASSED);
  }
}, 120_000);

// The README shows what npx loadbeam init, then run, print: each line it shows
// comes from the commands, in order.
test("the README's first run is the one init and run give", async () => {
  const made = await run(["init", "--force"]);
  const { out } = await run(["run"], {
    "stack.yaml": made.disk.get("stack.yaml") ?? "",
  });
  const readme = readFileSync("packages/cli/README.md", "utf8");
  const shown =
    readme
      .match(/```text\n(Goal: [\s\S]*?)```/)?.[1]
      ?.split("\n")
      .filter(Boolean) ?? [];
  expect(shown.length).toBeGreaterThan(5);
  let from = 0;
  for (const line of shown) {
    const at = out.indexOf(line, from);
    expect(at, line).toBeGreaterThanOrEqual(from);
    from = at + line.length;
  }
}, 60_000);
