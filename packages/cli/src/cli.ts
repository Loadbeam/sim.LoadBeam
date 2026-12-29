import { basename, resolve } from "node:path";
import { parseArgs } from "node:util";
import { ENGINE_VERSION } from "@loadbeam/engine/engine/version.ts";
import {
  type Paint,
  PLAIN,
  passed,
  reportOf,
  runStacks,
  type Tested,
  toJson,
  toMarkdown,
  toText,
} from "./run.ts";
import { BadStacks, readStacks } from "./stacks.ts";

/** The stack meets the goal in every failure tested. */
export const PASSED = 0;
/** The stack misses the goal in at least one failure. */
export const MISSED = 1;
/** The file or the command could not be used. Nothing was run. */
export const UNUSABLE = 2;

/** What the command touches, so tests can run it without a process. */
export interface Io {
  read(path: string): string;
  append(path: string, text: string): void;
  write(path: string, text: string): void;
  /** The day the report says it was made. */
  now(): Date;
  out(text: string): void;
  err(text: string): void;
  paint: Paint;
  version: string;
}

const HELP = `Usage: loadbeam <stack.yaml> [options]

Runs the stack in the file through every failure it lists, with the same
engine as sim.loadbeam.io, and prints what happened against the goal.

Options:
  --report <file>     Also write the report, one HTML page that works offline
  --json              Print the results as JSON, for scripts and agents
  --summary <file>    Also append a Markdown table, such as $GITHUB_STEP_SUMMARY
  --no-color          Print without colours (also when NO_COLOR is set)
  --version           Print the version
  --help              Print this help

Exits 0 when the stack meets the goal in every failure, 1 when it misses
in any, and 2 when the file or the command cannot be used.

Make a stack.yaml in the simulator: Finish, then Export for CI.
`;

export function cli(args: readonly string[], io: Io): number {
  let parsed: ReturnType<typeof parse>;
  try {
    parsed = parse(args);
  } catch (error) {
    io.err(
      `${error instanceof Error ? error.message : String(error)}\n\n${HELP}`,
    );
    return UNUSABLE;
  }
  const { values, positionals } = parsed;
  if (values.help) {
    io.out(HELP);
    return PASSED;
  }
  if (values.version) {
    io.out(`loadbeam ${io.version} (engine ${ENGINE_VERSION})\n`);
    return PASSED;
  }
  const [file, extra] = positionals;
  if (file === undefined || extra !== undefined) {
    io.err(`Give one stack file to run.\n\n${HELP}`);
    return UNUSABLE;
  }
  if (values.report !== undefined && resolve(values.report) === resolve(file)) {
    io.err(`The report would replace ${file}. Give the report another name.\n`);
    return UNUSABLE;
  }

  let text: string;
  try {
    text = io.read(file);
  } catch {
    io.err(`Cannot read ${file}.\n`);
    return UNUSABLE;
  }
  let stack: ReturnType<typeof readStacks>;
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
  if (stack.engine !== ENGINE_VERSION) {
    io.err(
      `${file} was checked on engine ${stack.engine}. This is engine ${ENGINE_VERSION}, so results may differ. When they look right, set engine: ${ENGINE_VERSION} in ${file}.\n`,
    );
  }

  // Anything that stops the run is exit 2, so 1 always means a missed goal.
  let tested: Tested[];
  try {
    tested = runStacks(stack);
    if (values.json) {
      io.out(`${JSON.stringify(toJson(stack, tested, io.version), null, 2)}\n`);
    } else {
      io.out(toText(stack, tested, values["no-color"] ? PLAIN : io.paint));
    }
    if (values.summary !== undefined) {
      io.append(values.summary, toMarkdown(stack, tested));
    }
  } catch (error) {
    io.err(
      `The run stopped: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    return UNUSABLE;
  }
  if (values.report !== undefined) {
    let page: string;
    try {
      page = reportOf(stack, tested, {
        name: basename(file),
        date: io.now(),
        version: io.version,
      });
    } catch (error) {
      io.err(
        `The run stopped: ${error instanceof Error ? error.message : String(error)}\n`,
      );
      return UNUSABLE;
    }
    try {
      io.write(values.report, page);
    } catch {
      io.err(`Cannot write the report to ${values.report}.\n`);
      return UNUSABLE;
    }
  }
  return passed(tested) ? PASSED : MISSED;
}

function parse(args: readonly string[]) {
  return parseArgs({
    args: [...args],
    allowPositionals: true,
    strict: true,
    options: {
      json: { type: "boolean" },
      summary: { type: "string" },
      report: { type: "string" },
      "no-color": { type: "boolean" },
      version: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  });
}
