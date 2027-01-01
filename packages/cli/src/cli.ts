import { basename, resolve } from "node:path";
import { parseArgs } from "node:util";
import { PACE } from "@loadbeam/cockpit/draw-track.ts";
import { ENGINE_VERSION } from "@loadbeam/engine/engine/version.ts";
import type { StackFile } from "@loadbeam/engine/scenarios/share.ts";
import {
  type Assignment,
  apply,
  BadChange,
  combinations,
  readSet,
  readVary,
  valueIn,
} from "./change.ts";
import { explain } from "./explain.ts";
import {
  type Answers,
  BadAnswer,
  BUSY_AT_PEAK,
  BUSY_WITH_A_ZONE_LOST,
  build,
  QUESTIONS,
  sized,
  take,
} from "./init.ts";
import {
  BadPlan,
  type Checked,
  check,
  checkedJson,
  checkedMarkdown,
  checkedText,
  readTerraform,
} from "./plan.ts";
import {
  type Paint,
  PLAIN,
  passed,
  reportOf,
  runStacks,
  type Tested,
  type Timed,
  toJson,
  toLines,
  toMarkdown,
  toText,
} from "./run.ts";
import { listSaved, saveTo } from "./save.ts";
import { didYouMean, findSetting } from "./settings.ts";
import { aboutMeasured, BadStacks, readStacks, writeStacks } from "./stacks.ts";
import { bestOf, type Run, runAll, toTable, varyJson } from "./vary.ts";

/** The file run and init read and write when -f names no other. */
const DEFAULT_FILE = "stack.yaml";

/** The stack meets the goal in every failure tested. */
export const PASSED = 0;
/** The stack misses the goal in at least one failure. */
export const MISSED = 1;
/** The file or the command could not be used. Nothing was run. */
export const UNUSABLE = 2;
/** The stack file doesn't match the Terraform plan or state. Nothing was run. */
export const DRIFTED = 3;

/** What the command touches, so tests can run it without a process. */
export interface Io {
  read(path: string): string;
  append(path: string, text: string): void;
  /** With `fresh`, fails rather than replace a file that is there. */
  write(path: string, text: string, fresh?: boolean): void;
  exists(path: string): boolean;
  /** The day the report says it was made. */
  now(): Date;
  out(text: string): void;
  err(text: string): void;
  /** Both ends are a terminal, so a person can answer a question. */
  interactive: boolean;
  /** Asks a question in the terminal. Null when input has ended. */
  ask(question: string): Promise<string | null>;
  /** Standard output is a terminal someone watches, outside CI. */
  watching: boolean;
  /**
   * Listens for a key while results play. `wait` ends early once one is
   * pressed, and every wait after it ends at once.
   */
  keys(): { wait(ms: number): Promise<void>; stop(): void };
  paint: Paint;
  version: string;
}

const HELP = `Usage: loadbeam <command> [options]

Commands:
  init                 Write a stack file from a few facts about your service
  run                  Run the stack file through its failures, against its goal
  explain [setting]    Say what a setting means, its AWS name and its values
  help [command]       Print this help, or a command's

Both run and init use stack.yaml in this folder. -f names another file.
loadbeam <file> is the same as loadbeam run -f <file>.

Options:
  --version           Print the version
  --help              Print this help, or with a command, its help

Every setting in a stack file is named by its path, such as stack.interval.
loadbeam explain <path> says what it means and the values it takes.

Docs: https://loadbeam.io/docs/command-line/
`;

const RUN_HELP = `Usage: loadbeam run [-f <file>] [options]

Runs the stack in stack.yaml, or the file -f names, through every failure it
lists, with the same engine as sim.loadbeam.io, and prints what happened
against the goal.

Options:
  -f <file>             The stack file, when it isn't stack.yaml
  --set <path>=<value>  Use this value for the run, such as stack.interval=10
  --vary <path>=<values>
                        Run once for each value: 3..6, 10,30, or 5..30:5
                        (5 to 30, 5 apart: the number after : is the step).
                        Repeat for every combination, up to 100 runs
  --save [run]          Save the values to the file when they meet the goal.
                        With --vary, the run's number or best
  --out <file>          Save to this file instead. - prints it, for a dry run
  --report <file>       Also write the report, one HTML page that works offline
  --json                Print the results as JSON, for scripts and agents
  --summary <file>      Also append a Markdown table, such as $GITHUB_STEP_SUMMARY
  --plan <file>         First check the file against a Terraform plan, from
                        terraform show -json. A difference exits 3 unrun
  --state <file>        The same, against the state after terraform apply
  --no-color            Print without colours (also when NO_COLOR is set)
  --no-pace             Print the results at once. In a terminal they play
                        at the simulator's speed, and any key skips ahead
  --help                Print this help

Exits 0 when the stack meets the goal in every failure, 1 when it misses
in any, 2 when the file or the command cannot be used, and 3 when it doesn't
match the plan or state. With --vary,
0 when at least one run meets the goal.

Make a stack.yaml with loadbeam init, or in the simulator: Finish, then
Export for CI. loadbeam explain <path> says what a setting means.
`;

const INIT_HELP = `Usage: loadbeam init [options]

Writes stack.yaml, or the file -f names, from a few facts about your service.
In a terminal it asks for each one the options don't give. Anywhere else,
the rest take their defaults.

Options:
  --regions <list>      Regions, such as us-east-1,us-west-2 (us-east-1).
                        The first is the main region: with failover it takes
                        all traffic, and Lose 1 region takes it out
  --zones <n>           Zones: one number for every region, or one for each,
                        such as 3,3,6 (3)
  --traffic <n>         Requests a second on a normal day, load.traffic
                        (commented out with 1000 if not given)
  --shares <list>       Customer locations, load.shares: worldwide, or
                        locations with shares, such as us=60,germany=40
                        (worldwide)
  --balancer <type>     ALB or NLB (ALB)
  --entry <type>        alias, failover, latency or accelerator
  --recovery <s>        Recover within this many seconds, goal.recovery (120)
  --availability <n>    0.99, 0.999, 0.9995 or 0.9999, goal.availability (0.999)
  --failures <list>     The failures to test, in the order to run them
                        (target,zone)
  -f <file>             The file to write, when it isn't stack.yaml
  --out -               Print the file instead of writing it, for a dry run
  --force               Replace a file that is already there
  --help                Print this help

Values nobody measured, such as stack.capacity, are written commented out
with their defaults. Uncomment each once measured.
loadbeam explain <path> says what a setting means, such as load.shares.
`;

const EXPLAIN_HELP = `Usage: loadbeam explain [setting] [--json]

Says what a setting in a stack file means, its AWS and Terraform names,
the values it takes and its default. Name it by its path, such as
stack.interval, or by its AWS name, such as HealthCheckIntervalSeconds.
Name a section, such as stack, to list its settings, or nothing to list
the sections.

Options:
  --json                Print it as JSON
  --help                Print this help

loadbeam help lists the commands.
`;

/** Each command's help, for --help anywhere on the line and loadbeam help. */
const HELPS = new Map([
  ["run", RUN_HELP],
  ["init", INIT_HELP],
  ["explain", EXPLAIN_HELP],
  ["help", HELP],
]);

const message = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

export async function cli(args: readonly string[], io: Io): Promise<number> {
  const [first, ...rest] = args;
  if (first === "help") {
    const help = HELPS.get(rest[0] ?? "help");
    if (help === undefined || rest.length > 1) {
      io.err(`There's no command ${rest.join(" ")}.\n\n${HELP}`);
      return UNUSABLE;
    }
    io.out(help);
    return PASSED;
  }
  // --help anywhere prints the command's help, whatever else is on the line.
  if (args.includes("--help") || args.includes("-h")) {
    // A file first means run, as loadbeam <file> does.
    const help =
      HELPS.get(first ?? "") ?? (first?.startsWith("-") ? HELP : RUN_HELP);
    io.out(help);
    return PASSED;
  }
  if (first === "init") return init(rest, io);
  if (first === "explain") return explainCommand(rest, io);
  if (first === "run") return run(rest, io);
  if (first === "--version") {
    io.out(`loadbeam ${io.version} (engine ${ENGINE_VERSION})\n`);
    return PASSED;
  }
  if (first === undefined || first === "--help" || first === "-h") {
    if (first === undefined) {
      io.err(`Give a command, or a stack file to run.\n\n${HELP}`);
      return UNUSABLE;
    }
    io.out(HELP);
    return PASSED;
  }
  return run(args, io);
}

function explainCommand(args: readonly string[], io: Io): number {
  let parsed: ReturnType<typeof parseExplain>;
  try {
    parsed = parseExplain(args);
  } catch (error) {
    io.err(`${message(error)}\n\n${EXPLAIN_HELP}`);
    return UNUSABLE;
  }
  const { values, positionals } = parsed;
  if (values.help) {
    io.out(EXPLAIN_HELP);
    return PASSED;
  }
  if (positionals.length > 1) {
    io.err(`Name one setting.\n\n${EXPLAIN_HELP}`);
    return UNUSABLE;
  }
  const said = explain(positionals[0], values.json ?? false);
  if ("problem" in said) {
    io.err(`${said.problem}\n`);
    return UNUSABLE;
  }
  io.out(said.text);
  return PASSED;
}

const parseExplain = (args: readonly string[]) =>
  parseArgs({
    args: [...args],
    allowPositionals: true,
    strict: true,
    options: {
      json: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  });

async function init(args: readonly string[], io: Io): Promise<number> {
  let parsed: ReturnType<typeof parseInit>;
  try {
    parsed = parseInit(args);
  } catch (error) {
    io.err(`${message(error)}\n\n${INIT_HELP}`);
    return UNUSABLE;
  }
  const { values, positionals } = parsed;
  if (values.help) {
    io.out(INIT_HELP);
    return PASSED;
  }
  if (positionals.length > 0) {
    io.err(
      `init takes options, not ${positionals[0]}. To name the file, use -f.\n`,
    );
    return UNUSABLE;
  }
  // -f names the stack file, as for run. --out writes elsewhere, or - prints.
  const out = values.out ?? values.f ?? DEFAULT_FILE;
  if (values.customers !== undefined) {
    if (values.shares !== undefined) {
      io.err("--customers is now --shares. Give only --shares.\n");
      return UNUSABLE;
    }
    io.err("Warning: --customers is now --shares, named after load.shares.\n");
  }
  if (out !== "-" && io.exists(out) && !values.force) {
    io.err(
      `${out} already exists. Add --force to replace it, or -f to write another file.\n`,
    );
    return UNUSABLE;
  }
  // The summary goes where it can't end up inside the file.
  const say = (text: string) => (out === "-" ? io.err(text) : io.out(text));
  const options = new Map<keyof Answers, string>();
  for (const key of [
    "regions",
    "zones",
    "traffic",
    "shares",
    "balancer",
    "entry",
    "recovery",
    "availability",
    "failures",
  ] as const) {
    const given =
      key === "shares" ? (values.shares ?? values.customers) : values[key];
    if (given !== undefined) options.set(key, given);
  }
  const answered = new Set<keyof Answers>(options.keys());
  let sofar = {};
  let notes: string[] = [];
  // Said under the question when it was asked; otherwise in the summary.
  let notesShown = false;
  try {
    for (const { key, ask, fallback } of QUESTIONS) {
      const option = options.get(key);
      if (option !== undefined) {
        sofar = take(key, option, sofar);
        continue;
      }
      if (!io.interactive) {
        sofar = take(key, fallback(sofar), sofar);
        continue;
      }
      for (;;) {
        const reply = await io.ask(`${ask(sofar)} [${fallback(sofar)}]: `);
        const text =
          reply === null || reply.trim() === "" ? fallback(sofar) : reply;
        if (reply !== null && reply.trim() !== "") answered.add(key);
        try {
          sofar = take(key, text, sofar);
          break;
        } catch (error) {
          if (!(error instanceof BadAnswer) || reply === null) throw error;
          io.err(`  ${error.message}\n`);
        }
      }
      if (key === "shares") {
        const read = (sofar as { shares?: { notes: string[] } }).shares;
        for (const note of read?.notes ?? []) io.err(`  ${note}\n`);
        notesShown = true;
      }
    }
    const failures = options.get("failures");
    if (failures !== undefined) sofar = take("failures", failures, sofar);
    notes = (sofar as { shares?: { notes: string[] } }).shares?.notes ?? [];
  } catch (error) {
    if (!(error instanceof BadAnswer)) throw error;
    io.err(`${error.message}\n`);
    return UNUSABLE;
  }
  let file: StackFile;
  try {
    file = build(sofar, answered);
  } catch (error) {
    if (!(error instanceof BadAnswer)) throw error;
    io.err(`${error.message}\n`);
    return UNUSABLE;
  }
  const { apiVersion: _api, engine: _engine, ...contents } = file;
  const text = writeStacks(contents, {
    version: io.version,
    day: io.now().toISOString().slice(0, 10),
    by: "loadbeam init",
    file: out,
  });
  try {
    if (out === "-") io.out(text);
    // A file made while the questions were asked is never replaced either.
    else io.write(out, text, !values.force);
  } catch {
    io.err(
      io.exists(out) && !values.force
        ? `${out} already exists. Add --force to replace it, or -f to write another file.\n`
        : `Cannot write ${out}.\n`,
    );
    return UNUSABLE;
  }
  const regions = file.stack.regions.length;
  const lines = [
    `${out === "-" ? "Printed the stack file" : `Wrote ${out}`}: ${regions} ${regions === 1 ? "region" : "regions"}, ${file.load.traffic.toLocaleString("en")} requests a second, recover within ${file.goal.recovery} s at ${file.goal.availability * 100}%.`,
  ];
  if (!notesShown) lines.push(...notes);
  const { perZone, busy } = sized(file.stack, file.load);
  const each = `It has ${perZone} ${perZone === 1 ? "target" : "targets"} in each zone`;
  const nearest =
    file.stack.entry === "latency" || file.stack.entry === "accelerator";
  // A region of one zone has none to lose, so that promise is left out.
  const lost = file.stack.regions.every(({ zones }) => zones > 1)
    ? ` busy, or ${BUSY_WITH_A_ZONE_LOST * 100}% with a zone lost`
    : " busy";
  lines.push(
    busy > BUSY_AT_PEAK + 1e-9
      ? `${each}, the most it can have, so at peak its busiest targets are ${Math.round(busy * 100)}% busy. Add zones or regions, or raise stack.capacity if a target serves more.`
      : nearest
        ? `${each}, so at peak each region serves the customers nearest it with its targets at most ${BUSY_AT_PEAK * 100}%${lost}.`
        : `${each}, so at peak the main region serves every customer with its targets at most ${BUSY_AT_PEAK * 100}%${lost}.`,
  );
  const assumed = file.assumed ?? [];
  if (assumed.length > 0) {
    const width = Math.max(...assumed.map((path) => path.length));
    lines.push(
      `${assumed.length} ${assumed.length === 1 ? "value is a default" : "values are defaults"}, commented out. Measure ${assumed.length === 1 ? "it" : "each"} and uncomment it before you rely on a result:`,
      ...assumed.map(
        (path) => `  ${path.padEnd(width)}  ${aboutMeasured(path)}`,
      ),
    );
  }
  if (out !== "-") {
    lines.push(
      `Next: npx loadbeam run${out === DEFAULT_FILE ? "" : ` -f ${out}`}`,
    );
  }
  say(`${lines.join("\n")}\n`);
  return PASSED;
}

const parseInit = (args: readonly string[]) =>
  parseArgs({
    args: [...args],
    allowPositionals: true,
    strict: true,
    options: {
      regions: { type: "string" },
      zones: { type: "string" },
      traffic: { type: "string" },
      shares: { type: "string" },
      customers: { type: "string" },
      balancer: { type: "string" },
      entry: { type: "string" },
      recovery: { type: "string" },
      availability: { type: "string" },
      failures: { type: "string" },
      f: { type: "string", short: "f" },
      out: { type: "string" },
      force: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  });

/**
 * --save takes a run's number or best only after --vary, so a bare --save
 * stays a flag. Rewrites "--save 3" as "--save=3" before parsing.
 */
function joinSave(args: readonly string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? "";
    const next = args[i + 1];
    if (arg === "--save" && next !== undefined && /^(?:best|\d+)$/.test(next)) {
      out.push(`--save=${next}`);
      i++;
    } else {
      out.push(arg);
    }
  }
  return out;
}

const parseRun = (args: readonly string[]) =>
  parseArgs({
    args: [...args],
    allowPositionals: true,
    strict: true,
    options: {
      f: { type: "string", short: "f" },
      set: { type: "string", multiple: true },
      vary: { type: "string", multiple: true },
      save: { type: "string" },
      out: { type: "string" },
      json: { type: "boolean" },
      summary: { type: "string" },
      report: { type: "string" },
      plan: { type: "string" },
      state: { type: "string" },
      "no-color": { type: "boolean" },
      "no-pace": { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  });

/** --save on its own has no value; parseArgs needs one, so it gets "". */
const withBareSave = (args: readonly string[]) =>
  args.map((arg) => (arg === "--save" ? "--save=" : arg));

async function run(args: readonly string[], io: Io): Promise<number> {
  let parsed: ReturnType<typeof parseRun>;
  try {
    parsed = parseRun(withBareSave(joinSave(args)));
  } catch (error) {
    io.err(`${message(error)}\n\n${RUN_HELP}`);
    return UNUSABLE;
  }
  const { values, positionals } = parsed;
  if (values.help) {
    io.out(RUN_HELP);
    return PASSED;
  }
  // Like a Dockerfile: stack.yaml unless -f names another.
  const files = [...(values.f === undefined ? [] : [values.f]), ...positionals];
  const [file = DEFAULT_FILE, extra] = files;
  if (extra !== undefined) {
    io.err(`Give one stack file to run.\n\n${RUN_HELP}`);
    return UNUSABLE;
  }
  const varying = (values.vary ?? []).length > 0;
  const save = values.save;
  // Each check in turn, the first that fails being the one reported.
  const checks: [boolean, string][] = [
    [
      values.report !== undefined && resolve(values.report) === resolve(file),
      `The report would replace ${file}. Give the report another name.`,
    ],
    [
      varying && (values.report !== undefined || values.summary !== undefined),
      "--report and --summary describe one run. Save a run from --vary, then run it with them.",
    ],
    [
      save !== undefined && save !== "" && !varying,
      `--save ${save} chooses a run from --vary. To save the --set values, use --save on its own.`,
    ],
    [
      save === "" && varying,
      "With --vary, give --save the run to keep: its number, or best.",
    ],
    [
      values.out !== undefined &&
        save === undefined &&
        !(varying && io.interactive && !values.json),
      "--out names where --save writes. Add --save.",
    ],
    [
      values.plan !== undefined && values.state !== undefined,
      "Give --plan or --state, not both: check the plan in the pull request, and the state after apply.",
    ],
    [
      (values.plan !== undefined || values.state !== undefined) &&
        ((values.set ?? []).length > 0 || varying || save !== undefined),
      `--${values.plan !== undefined ? "plan" : "state"} checks the file as it is, so it can't go with --set, --vary or --save. Check the Terraform in its own run.`,
    ],
    [
      values.out === "-" && values.json === true,
      "--out - prints the stack file, so it can't go with --json.",
    ],
  ];
  const problem = checks.find(([fails]) => fails)?.[1];
  if (problem) {
    io.err(`${problem}\n`);
    return UNUSABLE;
  }
  // Standard output holds one thing: the results, the JSON, or with --out -
  // the stack file. Everything else said along the way goes to standard error.
  const print = (text: string) =>
    values.out === "-" ? io.err(text) : io.out(text);
  const say = (text: string) =>
    values.out === "-" || values.json ? io.err(text) : io.out(text);
  const paint = values["no-color"] || values.out === "-" ? PLAIN : io.paint;

  let text: string;
  try {
    text = io.read(file);
  } catch {
    io.err(
      io.exists(file)
        ? `Cannot read ${file}.\n`
        : files.length === 0
          ? `There's no ${DEFAULT_FILE} here. Run loadbeam init to make one, or name another file with -f.\n`
          : `There's no ${file} here.\n`,
    );
    return UNUSABLE;
  }
  let stack: StackFile;
  try {
    stack = readStacks(text, file);
  } catch (error) {
    io.err(
      error instanceof BadStacks
        ? `${error.message}\n`
        : `${file} could not be read as a stack file.\n`,
    );
    return UNUSABLE;
  }
  for (const path of stack.assumed ?? []) {
    const setting = findSetting(path);
    if (!setting || setting.path !== path) {
      io.err(
        `${file} is not valid: assumed lists ${path}, which is not a setting.${didYouMean(path)}\n`,
      );
      return UNUSABLE;
    }
    if (setting.kind === "file") {
      io.err(
        `${file} is not valid: assumed lists ${path}, a list. Only single values, such as stack.capacity, can be assumed.\n`,
      );
      return UNUSABLE;
    }
  }
  if (stack.engine !== ENGINE_VERSION) {
    io.err(
      `${file} was checked on engine ${stack.engine}. This is engine ${ENGINE_VERSION}, so results may differ. When they look right, set engine: ${ENGINE_VERSION} in ${file}.\n`,
    );
  }
  const terraform = values.plan ?? values.state;
  let checked: Checked | undefined;
  if (terraform !== undefined) {
    const wanted = values.plan !== undefined ? "plan" : "state";
    try {
      let source: string;
      try {
        source = io.read(terraform);
      } catch {
        throw new BadPlan(
          io.exists(terraform)
            ? `Cannot read ${terraform}.`
            : `There's no ${terraform} here. Write it with terraform show -json.`,
        );
      }
      const read = readTerraform(source, terraform);
      if (read.kind !== wanted) {
        throw new BadPlan(
          `${terraform} is a Terraform ${read.kind}, not a ${wanted}. Give it with --${read.kind}.`,
        );
      }
      checked = check(read, stack);
    } catch (error) {
      if (!(error instanceof BadPlan)) throw error;
      io.err(`${error.message}\n`);
      return UNUSABLE;
    }
    if (checked.differences.length > 0) {
      if (values.json) {
        print(
          `${JSON.stringify({ loadbeam: io.version, engine: ENGINE_VERSION, terraform: checkedJson(checked), passed: null }, null, 2)}\n`,
        );
      } else print(checkedText(checked, file, paint));
      if (values.summary !== undefined) {
        try {
          io.append(values.summary, checkedMarkdown(checked, file));
        } catch {
          io.err(`Cannot write the summary to ${values.summary}.\n`);
          return UNUSABLE;
        }
      }
      return DRIFTED;
    }
    say(checkedText(checked, file, paint));
  }
  let sets: Assignment[];
  let combos: Assignment[][];
  let base: StackFile;
  try {
    sets = (values.set ?? []).map(readSet);
    const ranges = (values.vary ?? []).map(readVary);
    const paths = sets.map(({ setting }) => setting.path);
    const twice =
      paths.find((path, index) => paths.indexOf(path) !== index) ??
      ranges.find(({ setting }) => paths.includes(setting.path))?.setting.path;
    if (twice) {
      throw new BadChange(
        `${twice} is given more than once. Give each setting one value with --set, or its values with --vary.`,
      );
    }
    const applied = apply(stack, sets);
    base = applied.file;
    combos = combinations(ranges);
    const number = save !== undefined && /^\d+$/.test(save) ? Number(save) : 0;
    if (number > combos.length || (save !== undefined && /^0+$/.test(save))) {
      throw new BadChange(
        `--save ${save}: there is no run ${save}. The runs are 1 to ${combos.length}.`,
      );
    }
    // Every combination is checked before anything runs or is said.
    for (const values of combos) apply(base, values);
    // After --set, so a value given there isn't warned about, and the type and
    // auto scaling are the run's.
    const assumed = (base.assumed ?? []).filter(
      (path) => path !== "stack.boot" || base.stack.scaling,
    );
    // A 0.12 file lists them by hand rather than commenting them out.
    const listed = /^assumed:/m.test(text);
    if (assumed.length > 0) {
      io.err(
        `Warning: ${assumed.length} ${assumed.length === 1 ? "value" : "values"} in ${file} ${assumed.length === 1 ? "is a default, not a measurement" : "are defaults, not measurements"}: ${assumed.map((path) => (path === "stack.capacity" ? `${path} (for ${base.stack.instanceType})` : path)).join(", ")}.\n${listed ? `Measure each, set it in ${file} and take it out of assumed.` : `Uncomment each once you've measured it.`} Results may not match your service until then. See loadbeam explain ${assumed[0]}.\n`,
      );
    }
    if (sets.length > 0) {
      say(
        `${paint.quiet(
          `With ${sets
            .map(
              ({ setting, value }) =>
                `${setting.path} ${String(value)} (${String(valueIn(stack, setting.path))} in the file)`,
            )
            .join(" and ")}.`,
        )}\n`,
      );
    }
    if (applied.alongside.length > 0) {
      say(
        `${paint.quiet(
          `To keep the stack consistent, as the simulator does, also ${applied.alongside
            .map(({ path, value }) => `${path} ${String(value)}`)
            .join(", ")}.`,
        )}\n`,
      );
    }
  } catch (error) {
    if (!(error instanceof BadChange)) throw error;
    io.err(`${error.message}\n`);
    return UNUSABLE;
  }

  if (varying) {
    return vary({
      io,
      file,
      text,
      stack,
      base,
      combos,
      values,
      say,
      print,
      paint,
    });
  }

  // Anything that stops the run is exit 2, so 1 always means a missed goal.
  let tested: Tested[];
  try {
    tested = runStacks(base);
    if (values.json) {
      const results = toJson(base, tested, io.version);
      print(
        `${JSON.stringify(checked ? { ...results, terraform: checkedJson(checked) } : results, null, 2)}\n`,
      );
    } else if (
      io.watching &&
      !values["no-pace"] &&
      values.out !== "-" &&
      values.summary === undefined
    ) {
      await play(io, toLines(base, tested, paint), paint);
    } else {
      print(toText(base, tested, paint));
    }
    if (values.summary !== undefined) {
      const table = toMarkdown(base, tested);
      // One heading: the check's, then the results under it.
      io.append(
        values.summary,
        checked
          ? checkedMarkdown(checked, file) +
              table.replace("### Loadbeam\n\n", "")
          : table,
      );
    }
  } catch (error) {
    io.err(`The run stopped: ${message(error)}\n`);
    return UNUSABLE;
  }
  if (values.report !== undefined) {
    let page: string;
    try {
      page = reportOf(base, tested, {
        name: basename(file),
        date: io.now(),
        version: io.version,
      });
    } catch (error) {
      io.err(`The run stopped: ${message(error)}\n`);
      return UNUSABLE;
    }
    try {
      io.write(values.report, page);
    } catch {
      io.err(`Cannot write the report to ${values.report}.\n`);
      return UNUSABLE;
    }
  }
  const met = passed(tested);
  if (save !== undefined) {
    return keep({
      io,
      file,
      text,
      stack,
      now: base,
      met,
      out: values.out,
      say,
      label: "",
    });
  }
  return met ? PASSED : MISSED;
}

/**
 * The results at the simulator's speed, so a person sees a failure unfold
 * as in the simulator: each event after the one before it, PACE simulated
 * seconds to a real second. Any key skips to the end.
 */
async function play(io: Io, lines: readonly Timed[], paint: Paint) {
  io.err(
    `${paint.quiet("Playing at the simulator's speed. Press any key to skip.")}\n`,
  );
  const keys = io.keys();
  try {
    let last: number | undefined;
    for (const { text, at } of lines) {
      if (at === undefined) {
        last = undefined;
      } else {
        if (last !== undefined && at > last) {
          await keys.wait(((at - last) / PACE) * 1000);
        }
        last = at;
      }
      io.out(`${text}\n`);
    }
  } finally {
    keys.stop();
  }
}

interface Varied {
  io: Io;
  file: string;
  text: string;
  stack: StackFile;
  base: StackFile;
  combos: Assignment[][];
  values: { json?: boolean; save?: string; out?: string };
  say: (text: string) => void;
  print: (text: string) => void;
  paint: Paint;
}

async function vary({
  io,
  file,
  text,
  stack,
  base,
  combos,
  values,
  say,
  print,
  paint,
}: Varied): Promise<number> {
  const show = io.interactive && !values.json;
  let runs: Run[];
  try {
    runs = runAll(base, combos, (done) => {
      if (show) io.err(`\rRunning ${done} of ${combos.length}…`);
    });
    if (show) io.err("\r\x1b[K");
  } catch (error) {
    io.err(`The run stopped: ${message(error)}\n`);
    return UNUSABLE;
  }
  if (values.json) {
    print(`${JSON.stringify(varyJson(runs, io.version), null, 2)}\n`);
  } else {
    print(toTable(runs, paint));
  }
  const best = bestOf(runs);
  const anyMet = best?.met ?? false;
  let choice = values.save;
  // A person at a terminal picks a run; scripts and agents use --save.
  if (choice === undefined && show && anyMet && best) {
    const target = values.out ?? file;
    for (let tries = 0; tries < 3 && choice === undefined; tries++) {
      const reply = await io.ask(
        `\nSave a run to ${target}? Enter its number, Enter for #${best.run.number} (best), or n to skip: `,
      );
      const answer = (reply ?? "n").trim().toLowerCase();
      if (answer === "") choice = "best";
      else if (answer === "n" || answer === "no") break;
      else if (
        /^\d+$/.test(answer) &&
        runs.some(({ number }) => String(number) === answer)
      ) {
        choice = answer;
      } else {
        io.err(`  Enter a run's number from 1 to ${runs.length}, or n.\n`);
      }
    }
  } else if (choice === undefined && anyMet && !values.json && best) {
    say(
      `\nTo save run #${best.run.number}, add --save best, or --save and another run's number.\n`,
    );
  }
  if (choice === undefined) {
    if (values.out !== undefined) {
      io.err(
        `Nothing was saved, so ${values.out === "-" ? "no stack file was printed" : `${values.out} was not written`}.\n`,
      );
    }
    return anyMet ? PASSED : MISSED;
  }
  const chosen =
    choice === "best"
      ? best?.met
        ? best.run
        : undefined
      : runs.find(({ number }) => String(number) === choice);
  if (!chosen) {
    io.err(
      choice === "best"
        ? "Not saved: no run meets the goal in every failure.\n"
        : `--save ${choice}: there is no run ${choice}. The runs are 1 to ${runs.length}.\n`,
    );
    return choice === "best" ? MISSED : UNUSABLE;
  }
  return keep({
    io,
    file,
    text,
    stack,
    now: chosen.file,
    met: chosen.met,
    out: values.out,
    say,
    label: `run #${chosen.number} `,
    missed: chosen.met
      ? undefined
      : `Run #${chosen.number} misses the goal in ${chosen.missed} of ${chosen.tested.length} failures.`,
  });
}

interface Keep {
  io: Io;
  file: string;
  text: string;
  stack: StackFile;
  now: StackFile;
  met: boolean;
  out: string | undefined;
  say: (text: string) => void;
  label: string;
  missed?: string | undefined;
}

/** Writes the values when they meet the goal, and never when they don't. */
function keep({
  io,
  file,
  text,
  stack,
  now,
  met,
  out,
  say,
  label,
  missed,
}: Keep): number {
  const target = out ?? file;
  if (!met) {
    io.err(
      `${missed ? `${missed}\n` : ""}Not saved: ${out === undefined || out === "-" ? `${file} keeps its values` : `${target} was not written`}. Change them, or run without --save.\n`,
    );
    return MISSED;
  }
  const { text: saved, saved: changes } = saveTo(text, stack, now);
  try {
    if (target === "-") io.out(saved);
    else io.write(target, saved);
  } catch {
    io.err(`Cannot write ${target}.\n`);
    return UNUSABLE;
  }
  const where = target === "-" ? "the stack file to standard output" : target;
  say(
    changes.length === 0
      ? `Saved ${label}to ${where}. No value differs from ${file}.\n`
      : `Saved ${label}to ${where}: ${listSaved(changes)}.\n`,
  );
  return PASSED;
}
