import { ENGINE_VERSION } from "@loadbeam/engine/engine/version.ts";
import { DEFAULT_LOAD, EXAMPLES } from "@loadbeam/engine/scenarios/examples.ts";
import { FAILURES, ONE } from "@loadbeam/engine/scenarios/failures.ts";
import { decodeLink } from "@loadbeam/engine/scenarios/share.ts";
import { expect, test } from "vitest";
import { cli, MISSED, PASSED, UNUSABLE } from "../../packages/cli/src/cli.ts";
import { PLAIN, runStacks } from "../../packages/cli/src/run.ts";
import {
  LARGEST,
  readStacks,
  writeStacks,
} from "../../packages/cli/src/stacks.ts";

const example = EXAMPLES[0];
if (!example) throw new Error("missing example");
const contents = {
  stack: example.proposed,
  load: DEFAULT_LOAD,
  goal: { recovery: 60, availability: 0.999 },
  failures: FAILURES.map(({ id }) => id),
  counts: { ...ONE, ...example.counts },
};
const made = { version: "0.7.0", day: "2026-12-26" };
const file = writeStacks(contents, made);
// Two quick failures, for checks that only need a run to finish.
const quick = writeStacks({ ...contents, failures: ["target", "surge"] }, made);

/** Runs the command against files held in memory, answering from `answers`. */
async function run(
  args: string[],
  files: Record<string, string> = {},
  answers?: string[],
) {
  const disk = new Map(Object.entries({ "stack.yaml": quick, ...files }));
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
    write: (path, text) => {
      if (path.startsWith("missing/")) throw new Error("no such folder");
      disk.set(path, text);
    },
    exists: (path) => disk.has(path),
    now: () => new Date(2026, 11, 27),
    out: (text) => out.push(text),
    err: (text) => err.push(text),
    paint: {
      quiet: (text) => `<q>${text}`,
      bad: (text) => `<b>${text}`,
      strong: (text) => `<s>${text}`,
    },
    version: "0.7.0",
    watching: false,
    keys: () => ({ wait: async () => {}, stop: () => {} }),
    interactive: answers !== undefined,
    ask: async (question) => {
      asked.push(question);
      return answers?.shift() ?? null;
    },
  });
  return { code, out: out.join(""), err: err.join(""), disk, asked };
}
const refused = (text: string) => run(["stack.yaml"], { "stack.yaml": text });

test("a stack file holds one stack, and reads back exactly", async () => {
  expect(file).not.toMatch(/today|proposed/);
  expect(file).toMatch(/^# Loadbeam stack\. Run it with: npx loadbeam/);
  expect(readStacks(file, "stack.yaml")).toEqual({
    ...contents,
    apiVersion: "loadbeam/v1",
    engine: ENGINE_VERSION,
  });
});

test("each setting says what it is and what it may be", async () => {
  expect(file).toMatch(/^ {2}interval: \d+ #.*: \d+ to \d+$/m);
  expect(file).toMatch(/^ {2}balancer: ALB #.*: ALB, NLB$/m);
});

test("words such as off stay words, as YAML 1.2 reads them", async () => {
  expect(file).toMatch(/^ {2}routingPercent: off\b/m);
  expect(readStacks(file, "stack.yaml").stack.routingPercent).toBe("off");
});

test("a wrong value names the file, the field and what it must be", async () => {
  const { code, err, out } = await refused(
    file.replace(/^ {2}interval: \d+/m, "  interval: 0"),
  );
  expect(code).toBe(UNUSABLE);
  expect(err).toMatch(/^stack\.yaml is not valid: stack\.interval must be/);
  expect(out).toBe("");
});

test("an unknown field is named, wherever it is", async () => {
  expect((await refused(`colour: red\n${file}`)).err).toMatch(
    /unknown field, colour\./,
  );
  expect(
    (await refused(file.replace(/^stack:\n/m, "stack:\n  colour: red\n"))).err,
  ).toMatch(/unknown field in stack\./);
  expect((await refused(`__proto__: {}\n${file}`)).err).toMatch(
    /unknown field/,
  );
});

test("repeated keys, aliases, merges, tags and old YAML are refused", async () => {
  const goal = "goal:\n  recovery: 60\n  availability: 0.999\n";
  expect((await refused(`${file}${goal}`)).err).toMatch(/not valid YAML/);
  // The alias stands where a real field is, so only the alias can be refused.
  const aliased = file
    .replace(/^counts:/m, "counts: &c")
    .replace(/^goal:\n(?: {2}.*\n)+/m, "goal: *c\n");
  expect((await refused(aliased)).err).toMatch(/alias/);
  expect(
    (
      await refused(
        file.replace(/^stack:\n/m, "stack:\n  <<: { interval: 5 }\n"),
      )
    ).code,
  ).toBe(UNUSABLE);
  expect(
    (
      await refused(
        file.replace(/^ {2}interval: (\d+)/m, "  interval: !num $1"),
      )
    ).code,
  ).toBe(UNUSABLE);
  expect((await refused(`%YAML 1.1\n---\n${file}`)).err).toMatch(
    /YAML 1\.2|not valid/,
  );
  expect((await refused("stack: [")).err).toMatch(
    /^stack\.yaml is not valid YAML/,
  );
  expect((await refused(" ".repeat(LARGEST + 1))).err).toMatch(/too large/);
});

test("Custom cannot be a failure in a file, and failures run in the file's order", async () => {
  expect(
    (await refused(file.replace(/^ {2}- target$/m, "  - custom"))).code,
  ).toBe(UNUSABLE);
  const swapped = file.replace(
    /^ {2}- target\n {2}- slow$/m,
    "  - slow\n  - target",
  );
  const json = JSON.parse(
    (await run(["stack.yaml", "--json"], { "stack.yaml": swapped })).out,
  );
  expect(json.failures.slice(0, 2).map(({ id }: { id: string }) => id)).toEqual(
    ["slow", "target"],
  );
  const twice = file.replace(/^ {2}- slow$/m, "  - target");
  expect((await refused(twice)).err).toMatch(
    /failures must be a list of different failures/,
  );
});

test("it exits 1 when the stack misses the goal, and says where", async () => {
  const { code, out } = await refused(file);
  expect(code).toBe(MISSED);
  expect(out).toMatch(/Misses the goal in \d of 6: /);
  expect(out).toMatch(/^<q> {3}\+0\.0s {2}<b>1 target crashes begins$/m);
}, 60_000);

test("it exits 0 when the stack meets the goal in every failure", async () => {
  const { code, out } = await run(["stack.yaml"]);
  expect(code).toBe(PASSED);
  expect(out).toMatch(/Meets the goal in both failures tested\./);
}, 60_000);

test("--json gives every number and every event with its setting", async () => {
  const { code, out } = await run(["stack.yaml", "--json"]);
  const json = JSON.parse(out);
  expect(json).toMatchObject({
    engine: ENGINE_VERSION,
    passed: code === PASSED,
  });
  const [first] = json.failures;
  expect(first).toMatchObject({ id: "target", met: true, cannotHappen: null });
  expect(first.events[0]).toEqual({
    at: 0,
    text: "1 target crashes begins",
    setting: null,
  });
  expect(
    first.events.some((event: { setting: string | null }) => event.setting),
  ).toBe(true);
  const direct = runStacks(readStacks(quick, "stack.yaml"));
  expect(json.failures.map((one: { met: boolean }) => one.met)).toEqual(
    direct.map(({ verdict }) => verdict.met),
  );
}, 60_000);

test("--summary appends a table, and --no-color prints plain text", async () => {
  const { disk, out } = await run([
    "stack.yaml",
    "--summary",
    "s.md",
    "--no-color",
  ]);
  expect(disk.get("s.md")).toMatch(
    /\| Failure \| Goal \| Result \|\n\|---\|---\|---\|\n\| 1 target crashes \| ✅ Meets \|/,
  );
  expect(out).not.toMatch(/<[qbs]>/);
}, 60_000);

test("a file from another engine runs, with a warning", async () => {
  for (const engine of [1, ENGINE_VERSION + 1]) {
    const other = quick.replace(/^engine: \d+$/m, `engine: ${engine}`);
    const { err } = await run(["stack.yaml"], { "stack.yaml": other });
    expect(err).toMatch(
      `checked on engine ${engine}. This is engine ${ENGINE_VERSION}, so results may differ. When they look right, set engine: ${ENGINE_VERSION} in stack.yaml.`,
    );
  }
}, 60_000);

test("a file names the shape it has, and a later shape asks for a newer loadbeam", async () => {
  expect(file).toMatch(/^apiVersion: loadbeam\/v1\n/m);
  expect((await refused(file.replace(/^apiVersion: .*$/m, ""))).err).toMatch(
    "stack.yaml is not valid: apiVersion must be loadbeam/v1.",
  );
  expect(
    (
      await refused(
        file.replace(/^apiVersion: .*$/m, "apiVersion: loadbeam/v2"),
      )
    ).err,
  ).toMatch("loadbeam/v2 needs a newer loadbeam.");
  expect(
    (
      await refused(
        file.replace(/^apiVersion: .*$/m, "apiVersion: x loadbeam/v2"),
      )
    ).err,
  ).toMatch("apiVersion must be loadbeam/v1.\n");
});

test("--report writes one page for the file's stack, with every failure", async () => {
  const { code, disk } = await run(["stack.yaml", "--report", "report.html"]);
  const page = disk.get("report.html") ?? "";
  expect(code).toBe(PASSED);
  expect(page).toMatch(/^<!doctype html>/);
  expect(page).toContain("<h1>Meets the goal in both failures tested</h1>");
  expect(page).toContain('<span class="file">stack.yaml</span>');
  expect(page).toContain("December 27, 2026");
  expect(page).toContain("1 target crashes");
  expect(page).toContain("Traffic doubles");
  expect(page).toContain("default-src 'none'");
  expect(page).not.toMatch(/<script/i);
  // One stack: nothing to compare it with.
  expect(page).not.toMatch(/Current|Proposed|What to change/);
  // The link opens the file's stack as both sides of the simulator.
  const [, link] =
    page.match(
      /href="https:\/\/sim\.loadbeam\.io\/app\/\?view=proposed(#[^"]+)"/,
    ) ?? [];
  const opened = decodeLink(link ?? "");
  if (!opened) throw new Error("the report's link does not open");
  expect(opened.today).toEqual(opened.proposed);
  expect(opened.tests).toEqual(["target", "surge"]);
}, 60_000);

test("a missed goal still writes the report, and leads with the goal", async () => {
  const strict = quick.replace(/^ {2}recovery: \d+$/m, "  recovery: 1");
  const { code, disk } = await run(["stack.yaml", "--report", "report.html"], {
    "stack.yaml": strict,
  });
  const page = disk.get("report.html") ?? "";
  expect(code).toBe(MISSED);
  expect(page).toContain("<h1>Misses the goal in 1 of 2 failures</h1>");
  expect(page).toContain('<div class="big">Misses the goal</div>');
}, 60_000);

test("the report names the file without its folders, as text", async () => {
  const { disk } = await run(["deploy/a<b>.yaml", "--report", "report.html"], {
    "deploy/a<b>.yaml": quick,
  });
  const page = disk.get("report.html") ?? "";
  expect(page).toContain("a&#60;b&#62;.yaml");
  expect(page).not.toContain("a<b>");
  expect(page).not.toContain("deploy/");
}, 60_000);

test("a report that cannot be written stops with exit 2, even after a miss", async () => {
  const { code, err } = await run([
    "stack.yaml",
    "--report",
    "missing/report.html",
  ]);
  expect(code).toBe(UNUSABLE);
  expect(err).toMatch("Cannot write the report to missing/report.html.");
  const strict = quick.replace(/^ {2}recovery: \d+$/m, "  recovery: 1");
  const missed = await run(["stack.yaml", "--report", "missing/report.html"], {
    "stack.yaml": strict,
  });
  expect(missed.code).toBe(UNUSABLE);
}, 60_000);

test("the report never replaces the stack file", async () => {
  const { code, err, disk } = await run([
    "stack.yaml",
    "--report",
    "./stack.yaml",
  ]);
  expect(code).toBe(UNUSABLE);
  expect(err).toMatch("The report would replace stack.yaml.");
  expect(disk.get("stack.yaml")).toBe(quick);
});

test("help, version and mistakes in the command", async () => {
  expect(await run(["--help"])).toMatchObject({ code: PASSED });
  expect((await run(["--version"])).out).toMatch(
    /^loadbeam 0\.7\.0 \(engine \d+\)/,
  );
  expect((await run([])).code).toBe(UNUSABLE);
  expect((await run(["a.yaml", "b.yaml"])).code).toBe(UNUSABLE);
  expect((await run(["missing.yaml"])).err).toBe(
    "There's no missing.yaml here.\n",
  );
  expect(PLAIN.bad("x")).toBe("x");
});
