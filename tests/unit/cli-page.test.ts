import { expect, test } from "vitest";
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
