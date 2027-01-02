import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { ACTION, COMMITS } from "../../apps/site/src/cli-page/pipeline.ts";
import {
  ANSWERS,
  INIT,
  SCRIPT,
} from "../../apps/site/src/cli-page/terminal.ts";
import { cli } from "../../packages/cli/src/cli.ts";
import { PLAIN } from "../../packages/cli/src/run.ts";

/** Each loadbeam command the terminal types, and the lines it shows after. */
function commandsOnPage(): { command: string; shown: string[] }[] {
  const commands: { command: string; shown: string[] }[] = [];
  let current: { command: string; shown: string[] } | null = null;
  let pending = "";
  for (const step of SCRIPT) {
    if (step.kind === "type") {
      if (current) current.shown.push(...lines(pending));
      pending = "";
      current = step.text.startsWith("npx loadbeam ")
        ? { command: step.text, shown: [] }
        : null;
      if (current) commands.push(current);
    } else if (step.kind === "print" && current) {
      pending += step.parts.map(([, words]) => words).join("");
    }
  }
  if (current) current.shown.push(...lines(pending));
  return commands;
}

const lines = (text: string) =>
  text.split("\n").filter((line) => line.trim() !== "");

/**
 * Runs the page's commands one after another on one folder, as a person at a
 * terminal would, and returns everything each one printed or asked, in order.
 */
async function transcripts(commands: readonly string[]) {
  const disk = new Map<string, string>();
  const answers = [...ANSWERS.map(([, answer]) => answer), ""];
  const out: string[][] = [];
  for (const command of commands) {
    const said: string[] = [];
    await cli(command.replace(/^npx loadbeam /, "").split(" "), {
      read: (path) => {
        const text = disk.get(path);
        if (text === undefined) throw new Error("missing");
        return text;
      },
      append: () => {},
      write: (path, text) => disk.set(path, text),
      exists: (path) => disk.has(path),
      now: () => new Date(2026, 11, 30),
      out: (text) => said.push(text),
      err: (text) => said.push(text),
      interactive: true,
      ask: async (question) => {
        const answer = answers.shift() ?? "";
        said.push(`${question}${answer}\n`);
        return answer;
      },
      watching: false,
      keys: () => ({ wait: async () => {}, stop: () => {} }),
      paint: PLAIN,
      version: "0.13.0",
    });
    // A terminal shows only what follows a carriage return: the progress
    // line --vary rewrites, then clears, is gone by the time the table shows.
    const shown = said
      .join("")
      .split("\n")
      .map((line) =>
        line.slice(line.lastIndexOf("\r") + 1).replace("\x1b[K", ""),
      );
    out.push(lines(shown.join("\n")));
  }
  return out;
}

test("the CLI page's terminal shows the command's own output, abridged", async () => {
  const commands = commandsOnPage();
  expect(commands.map(({ command }) => command.split(" ")[2])).toEqual([
    "init",
    "run",
    "run",
    "run",
  ]);
  expect(commands[0]?.command).toBe(INIT);
  const printed = await transcripts(commands.map(({ command }) => command));
  commands.forEach(({ command, shown }, k) => {
    expect(shown.length, command).toBeGreaterThan(5);
    // Every line it shows, the command prints, in the same order.
    let from = 0;
    for (const line of shown) {
      const at = printed[k]?.indexOf(line, from) ?? -1;
      expect(at, `${command}: ${line}`).toBeGreaterThanOrEqual(from);
      from = at + 1;
    }
  });
  expect(printed[1]).toContain("Misses the goal in 1 of 2: Lose 1 zone.");
  expect(printed[2]).toContain("Meets the goal in both failures tested.");
}, 120_000);

/** One exact change to the fixture's text, which fails if the text moved. */
function swap(text: string, from: RegExp, to: string): string {
  expect(text, String(from)).toMatch(from);
  return text.replace(from, to);
}

/**
 * The failover fixture's plan with the stack's health check interval and six
 * targets per zone, as Terraform would plan main.tf with those values. Each
 * resource is in the plan twice: as planned, and as the change to make.
 */
function planWith(interval: number): string {
  const plan = JSON.parse(
    readFileSync("tests/fixtures/terraform/failover/plan.json", "utf8"),
  );
  let intervals = 0;
  let sizes = 0;
  const change = (type: unknown, values: unknown) => {
    if (typeof values !== "object" || values === null) return;
    const v = values as Record<string, unknown>;
    if (type === "aws_lb_target_group" && Array.isArray(v.health_check)) {
      for (const check of v.health_check) {
        check.interval = interval;
        intervals++;
      }
    }
    if (type === "aws_autoscaling_group") {
      v.min_size = 18;
      v.desired_capacity = 18;
      sizes++;
    }
  };
  const walk = (node: unknown) => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (typeof node !== "object" || node === null) return;
    const n = node as Record<string, unknown>;
    change(n.type, n.values);
    if (typeof n.change === "object" && n.change !== null) {
      change(n.type, (n.change as Record<string, unknown>).after);
    }
    Object.values(n).forEach(walk);
  };
  walk(plan);
  // Two regions, each with one target group and one Auto Scaling group.
  expect([intervals, sizes]).toEqual([4, 4]);
  return JSON.stringify(plan);
}

test("the required check shows the command's own output for each commit", async () => {
  // The stack approved in the simulator: the failover fixture with six targets
  // per zone, a 10 s interval, and Traffic doubles in place of a target crash.
  let stack = readFileSync(
    "tests/fixtures/terraform/failover/stack.yaml",
    "utf8",
  );
  stack = swap(stack, /^ {2}targetsPerZone: 4 /m, "  targetsPerZone: 6 ");
  stack = swap(stack, /^ {2}interval: 30 /m, "  interval: 10 ");
  stack = swap(stack, /^ {2}- target$/m, "  - surge");
  for (const commit of COMMITS) {
    const plan = planWith(commit.interval);
    const disk = new Map([
      ["stack.yaml", stack],
      ["plan.json", plan],
    ]);
    let summary = "";
    const said: string[] = [];
    const code = await cli(
      ["run", "--plan", "plan.json", "--summary", "summary.md"],
      {
        read: (path) => {
          const text = disk.get(path);
          if (text === undefined) throw new Error("missing");
          return text;
        },
        append: (_, text) => {
          summary += text;
        },
        write: (path, text) => disk.set(path, text),
        exists: (path) => disk.has(path),
        now: () => new Date(2027, 0, 2),
        out: (text) => said.push(text),
        err: (text) => said.push(text),
        interactive: false,
        ask: async () => "",
        watching: false,
        keys: () => ({ wait: async () => {}, stop: () => {} }),
        paint: PLAIN,
        version: "0.17.0",
      },
    );
    expect(code, commit.button).toBe(commit.passes ? 0 : 3);
    // GitHub's own last line, not the command's.
    const shown = commit.log
      .map(([line]) => line.trim())
      .filter((line) => !line.startsWith("Error: Process completed"));
    const printed = said.join("");
    let from = 0;
    for (const line of shown) {
      const at = printed.indexOf(line, from);
      expect(at, `${commit.button}: ${line}`).toBeGreaterThanOrEqual(from);
      from = at + line.length;
    }
    const { head, rest, rows } = commit.summary;
    for (const words of [head, ...rest.split(". "), ...rows.flat()]) {
      expect(summary, `${commit.button}: ${words}`).toContain(
        words.replace(/\.$/, ""),
      );
    }
  }
  const page = readFileSync("apps/site/cli.html", "utf8");
  expect(page).toContain(`uses: ${ACTION.replace(/^Run /, "")}`);
  expect(page).toContain("plan: plan.json");
});
