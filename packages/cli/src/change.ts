// --set and --vary: values for a run, checked against the setting they name
// and applied as the simulator's form applies them.
import {
  change,
  inconsistency,
  type Setup,
} from "@loadbeam/engine/scenarios/setup.ts";
import {
  BadLink,
  readStackFile,
  type StackFile,
} from "@loadbeam/engine/scenarios/share.ts";
import {
  didYouMean,
  findSetting,
  type Setting,
  type Value,
} from "./settings.ts";

/** --vary makes at most this many runs, so a typo can't start thousands. */
export const MOST_RUNS = 100;

/** A --set or --vary that cannot be used. The message names the flag. */
export class BadChange extends Error {
  override name = "BadChange";
}

/** One value for one setting. */
export interface Assignment {
  setting: Setting;
  value: Value;
}

/** A setting and the values --vary tries for it. */
export interface Range {
  setting: Setting;
  values: Value[];
  /** How many values it names, even when too many to list. */
  count: number;
}

/** The setting a flag names, or why it can't be changed from the command line. */
function settingFor(flag: string, name: string): Setting {
  const setting = findSetting(name);
  if (!setting) {
    throw new BadChange(
      `${flag} ${name}: a stack file has no setting ${name}.${didYouMean(name)}`,
    );
  }
  if (setting.kind === "file") {
    throw new BadChange(
      `${flag} ${setting.path}: this setting is a list. Change it in the stack file.`,
    );
  }
  return setting;
}

/** A value as the file would hold it, or why it isn't one. */
function valueFor(flag: string, setting: Setting, text: string): Value {
  const bad = () =>
    new BadChange(
      `${flag} ${setting.path}=${text}: ${setting.path} must be ${setting.values}.`,
    );
  if (setting.kind === "number") {
    const number = /^-?\d+(?:\.\d+)?$/.test(text) ? Number(text) : Number.NaN;
    const fits =
      Number.isFinite(number) &&
      number >= (setting.min ?? -Infinity) &&
      number <= (setting.max ?? Infinity) &&
      (!setting.whole || Number.isInteger(number));
    if (!fits) throw bad();
    return number;
  }
  const found = setting.choices?.find((choice) => String(choice) === text);
  if (found === undefined) throw bad();
  return found;
}

/** Splits name=value, refusing anything else. */
function split(flag: string, given: string): [string, string] {
  const at = given.indexOf("=");
  if (at <= 0 || at === given.length - 1) {
    throw new BadChange(
      `${flag} ${given}: write it as <path>=<value>, such as stack.interval=10.`,
    );
  }
  return [given.slice(0, at), given.slice(at + 1)];
}

/** One --set. */
export function readSet(given: string): Assignment {
  const [name, text] = split("--set", given);
  const setting = settingFor("--set", name);
  return { setting, value: valueFor("--set", setting, text) };
}

/** One --vary: a list such as 10,30, or a range such as 3..6 or 5..30:5. */
export function readVary(given: string): Range {
  const [name, text] = split("--vary", given);
  const setting = settingFor("--vary", name);
  const range =
    /^(\d+(?:\.\d+)?)\.\.(\d+(?:\.\d+)?)(?::(\d+(?:\.\d+)?))?$/.exec(text);
  if (range && setting.kind === "number") {
    const [, from = "", to = "", by] = range;
    const start = Number(from);
    const end = Number(to);
    const step = by === undefined ? 1 : Number(by);
    if (!(step > 0) || end < start) {
      throw new BadChange(
        `--vary ${given}: a range runs from the smaller number to the larger, with a step above 0.`,
      );
    }
    const count = Math.floor((end - start) / step + 1e-9) + 1;
    // Too many to run anyway: combinations() says how many in all.
    if (count > MOST_RUNS) return { setting, values: [], count };
    const values = Array.from({ length: count }, (_, i) =>
      // Steps such as 0.1 would otherwise drift, as 0.30000000000000004.
      Number((start + i * step).toFixed(6)),
    );
    return {
      setting,
      values: values.map((value) => valueFor("--vary", setting, String(value))),
      count,
    };
  }
  const values = text
    .split(",")
    .map((each) => valueFor("--vary", setting, each.trim()));
  if (new Set(values.map(String)).size < values.length) {
    throw new BadChange(`--vary ${given}: a value is listed twice.`);
  }
  return { setting, values, count: values.length };
}

export const tooMany = (count: number): BadChange =>
  new BadChange(
    `--vary would make ${count.toLocaleString("en")} runs. The most is ${MOST_RUNS}. Narrow a range, or add a step such as :5.`,
  );

/** Every combination of the ranges' values, in order, the first varying slowest. */
export function combinations(ranges: readonly Range[]): Assignment[][] {
  const paths = ranges.map(({ setting }) => setting.path);
  const twice = paths.find((path, index) => paths.indexOf(path) !== index);
  if (twice) {
    throw new BadChange(
      `--vary ${twice} is given twice. List every value in one --vary.`,
    );
  }
  const count = ranges.reduce((total, range) => total * range.count, 1);
  if (count > MOST_RUNS) throw tooMany(count);
  let all: Assignment[][] = [[]];
  for (const { setting, values } of ranges) {
    all = all.flatMap((done) =>
      values.map((value) => [...done, { setting, value }]),
    );
  }
  return all;
}

/** A change to the stack, and the other settings the form changes with it. */
export interface Applied {
  file: StackFile;
  /** Settings changed to keep the stack consistent, as the simulator does. */
  alongside: { path: string; value: Value }[];
}

const SETUP_KEYS = new Set<string>([
  "targetsPerZone",
  "capacity",
  "instanceType",
  "scaling",
  "maxPerZone",
  "cpuTarget",
  "boot",
  "healthCheckType",
  "certificate",
  "entry",
  "balancer",
  "algorithm",
  "crossZone",
  "interval",
  "timeout",
  "unhealthy",
  "routingPercent",
  "dnsPercent",
  "recordInterval",
  "recordFailures",
  "ttl",
]);

/** The file with these values, checked as strictly as the file itself. */
export function apply(
  file: StackFile,
  assignments: readonly Assignment[],
): Applied {
  let next: StackFile = file;
  const changed = new Set<string>();
  for (const { setting, value } of assignments) {
    const [part, key = ""] = setting.path.split(".");
    changed.add(setting.path);
    // The key comes from SETTINGS, never from the command line.
    const patch = new Map<string, Value>([[key, value]]);
    if (part === "stack" && SETUP_KEYS.has(key)) {
      next = {
        ...next,
        stack: change(next.stack, Object.fromEntries(patch) as Partial<Setup>),
      };
    } else if (part === "load") {
      next = { ...next, load: { ...next.load, ...Object.fromEntries(patch) } };
    } else if (part === "goal") {
      next = { ...next, goal: { ...next.goal, ...Object.fromEntries(patch) } };
    } else if (part === "counts") {
      next = {
        ...next,
        counts: { ...next.counts, ...Object.fromEntries(patch) },
      };
    }
  }
  // A value given on the command line is chosen, not assumed.
  const { assumed: was, ...rest } = next;
  const assumed = was?.filter((path) => !changed.has(path)) ?? [];
  next = assumed.length > 0 ? { ...rest, assumed } : rest;
  try {
    next = readStackFile(JSON.parse(JSON.stringify(next)));
  } catch (error) {
    if (!(error instanceof BadLink)) throw error;
    const names = assignments
      .map(({ setting, value }) => `${setting.path}=${String(value)}`)
      .join(", ");
    throw new BadChange(
      `${names}: ${error.message.replace(/^This link is not valid: /, "")}`,
    );
  }
  // The form may change a value to keep the stack consistent, such as a
  // timeout that must stay below the interval. Running it changed would test
  // something other than what was asked, so it is refused.
  for (const { setting, value } of assignments) {
    const ran = valueIn(next, setting.path);
    const [part, key = ""] = setting.path.split(".");
    // The rule it breaks, named, such as a timeout as long as the interval.
    const why =
      ran !== value && part === "stack" && SETUP_KEYS.has(key)
        ? inconsistency(
            { ...next.stack, ...Object.fromEntries([[key, value]]) },
            "stack",
          )
        : null;
    if (why !== null) {
      throw new BadChange(`${setting.path}=${String(value)}: ${why}`);
    }
    if (ran !== value) {
      const others = setting.related?.length
        ? ` Check ${setting.related.join(", ")}.`
        : "";
      throw new BadChange(
        `${setting.path}=${String(value)}: this stack can't have it. The simulator would make it ${String(ran)}.${others}`,
      );
    }
  }
  const alongside: Applied["alongside"] = [];
  const before = new Map(Object.entries(file.stack));
  for (const [key, value] of Object.entries(next.stack)) {
    const path = `stack.${key}`;
    if (
      !changed.has(path) &&
      typeof value !== "object" &&
      before.get(key) !== value
    ) {
      alongside.push({ path, value });
    }
  }
  return { file: next, alongside };
}

/** The values a run used, as the table and messages name them. */
export const describe = (assignments: readonly Assignment[]): string =>
  assignments
    .map(({ setting, value }) => `${setting.path} ${String(value)}`)
    .join(", ");

/** The value the file holds at a path, for "30 in the file". */
export function valueIn(file: StackFile, path: string): Value | undefined {
  const [part, key = ""] = path.split(".");
  const group =
    part === "stack"
      ? file.stack
      : part === "load"
        ? file.load
        : part === "goal"
          ? file.goal
          : part === "counts"
            ? file.counts
            : undefined;
  const value = group ? new Map(Object.entries(group)).get(key) : undefined;
  return typeof value === "object" ? undefined : (value as Value | undefined);
}
