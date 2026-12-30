import { field, rangeOf } from "@loadbeam/cockpit/fields.ts";
import { ENGINE_VERSION } from "@loadbeam/engine/engine/version.ts";
import { DEFAULT_LOAD } from "@loadbeam/engine/scenarios/examples.ts";
import {
  capacityOn,
  DEFAULT_SETUP,
  type Setup,
} from "@loadbeam/engine/scenarios/setup.ts";
import {
  API_VERSION,
  BadLink,
  readStackFile,
  type StackFile,
} from "@loadbeam/engine/scenarios/share.ts";
import { AWS_PRICES } from "@loadbeam/engine/vendors/aws-prices.ts";
import { Document, isMap, isScalar, parseDocument } from "yaml";

/** A stack file that will not be run. The message names the file and field. */
export class BadStacks extends Error {
  override name = "BadStacks";
}

/** Far more than any stack needs. A link stops at 8 KB. */
export const LARGEST = 64 * 1024;

/**
 * A stack file, checked as strictly as a share link. Only YAML 1.2 is read, so
 * words such as `off` and `no` stay words, and merges, aliases, tags and
 * repeated keys are refused rather than quietly read.
 */
export function readStacks(text: string, file: string): StackFile {
  if (text.length > LARGEST) {
    throw new BadStacks(`${file} is too large to be a stack file.`);
  }
  const document = parseDocument(text, {
    version: "1.2",
    schema: "core",
    merge: false,
    uniqueKeys: true,
  });
  const [problem] = [...document.errors, ...document.warnings];
  if (problem) {
    throw new BadStacks(
      `${file} is not valid YAML: ${problem.message.split("\n")[0]}`,
    );
  }
  if (document.directives?.yaml.version !== "1.2") {
    throw new BadStacks(`${file} must be YAML 1.2.`);
  }
  let value: unknown;
  try {
    value = document.toJS({ maxAliasCount: 0 });
  } catch {
    throw new BadStacks(`${file} is not valid: it uses an alias.`);
  }
  try {
    return readStackFile(withDefaults(value));
  } catch (error) {
    if (!(error instanceof BadLink)) throw error;
    throw new BadStacks(
      error.message.replace(
        /^This link is not valid:/,
        `${file} is not valid:`,
      ),
    );
  }
}

/**
 * Values a file may leave commented out until they're measured. Each one
 * left out takes its default and counts as assumed, so every run warns.
 * Boot time matters only with auto scaling, so only then does it warn.
 */
export const MEASURED = [
  "load.traffic",
  "load.peak",
  "stack.capacity",
  "stack.boot",
] as const;

const isMeasured = (path: string): path is (typeof MEASURED)[number] =>
  (MEASURED as readonly string[]).includes(path);

/** What each measured value is, for the comment above it and the warning. */
export function aboutMeasured(path: string): string {
  const about: Record<(typeof MEASURED)[number], string> = {
    "load.traffic": "Requests a second on a normal day",
    "load.peak": "The busiest hour's traffic against a normal hour's",
    "stack.capacity": "Requests a second one target handles",
    "stack.boot":
      "Seconds a new target takes to boot and pass its health check",
  };
  return isMeasured(path) ? about[path] : "";
}

const KNOWN_TYPES = Object.keys(
  AWS_PRICES.regions["us-east-1"]?.instances ?? {},
);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Fills in the measured values a file leaves out, and lists them as assumed. */
function withDefaults(value: unknown): unknown {
  if (!isRecord(value) || !isRecord(value.stack) || !isRecord(value.load)) {
    return value;
  }
  const stack = { ...value.stack };
  const load = { ...value.load };
  const filled: string[] = [];
  const fill = (
    section: Record<string, unknown>,
    path: (typeof MEASURED)[number],
    key: string,
    to: unknown,
  ) => {
    if (Object.hasOwn(section, key)) return;
    section[key] = to;
    // Boot is listed even without auto scaling, so a run that turns it on
    // still warns. The warning leaves it out while scaling is off.
    filled.push(path);
  };
  fill(load, "load.traffic", "traffic", DEFAULT_LOAD.traffic);
  fill(load, "load.peak", "peak", DEFAULT_LOAD.peak);
  // Scaled only for a type the simulator has. Any other is refused below, by
  // its own name, so the default here is never run.
  const type = KNOWN_TYPES.find((known) => known === stack.instanceType);
  fill(
    stack,
    "stack.capacity",
    "capacity",
    type === undefined ? DEFAULT_SETUP.capacity : capacityOn(type),
  );
  fill(stack, "stack.boot", "boot", DEFAULT_SETUP.boot);
  if (filled.length === 0) return value;
  // A 0.12 file lists them by hand: both mean the same, so both count once.
  const listed = Array.isArray(value.assumed) ? value.assumed : [];
  const assumed = [
    ...listed,
    ...filled.filter((path) => !listed.includes(path)),
  ];
  return { ...value, stack, load, assumed };
}

/** What a setting is, its unit and what it may be, beside its value. */
function explain(key: keyof Setup, stack: Setup): string {
  const about = field(key);
  const name = about.vendor ? `${about.label} (${about.vendor})` : about.label;
  if (about.range) {
    const { min, max } = rangeOf(about.range, about, stack);
    return ` ${name}${about.unit ? `, ${about.unit}` : ""}: ${min} to ${max}`;
  }
  const options = about.options?.(stack).map(({ value }) => String(value));
  // Instance types run to hundreds, so the comment names the kind instead.
  if (key === "instanceType")
    return ` ${name}: an EC2 type the simulator offers`;
  return options ? ` ${name}: ${options.join(", ")}` : ` ${name}`;
}

/** One stack, the goal and the failures, as a file people edit and CI runs. */
export function writeStacks(
  file: Omit<StackFile, "apiVersion" | "engine">,
  made: { version: string; day: string; by?: string; file?: string },
): string {
  // Measured values nobody has measured are written commented out, and
  // anything else assumed is listed. An empty list is left out.
  const commented = (file.assumed ?? []).filter(isMeasured);
  const assumed = (file.assumed ?? []).filter((path) => !isMeasured(path));
  const kept = { stack: { ...file.stack }, load: { ...file.load } };
  for (const path of commented) {
    const [section, key] = path.split(".") as ["stack" | "load", string];
    Reflect.deleteProperty(kept[section], key);
  }
  const document = new Document(
    {
      apiVersion: API_VERSION,
      engine: ENGINE_VERSION,
      ...file,
      ...kept,
      assumed: assumed.length > 0 ? assumed : undefined,
    },
    { version: "1.2" },
  );
  document.commentBefore = [
    ` Loadbeam stack. Run it with: npx loadbeam run${made.file && made.file !== "stack.yaml" && made.file !== "-" ? ` -f ${made.file}` : ""}`,
    ` Made by ${made.by ?? "sim.loadbeam.io"} ${made.version} on ${made.day}, engine ${ENGINE_VERSION}.`,
    " Change any value and run it again. Every value is checked, as a share link is.",
  ].join("\n");
  const before: Record<string, string> = {
    apiVersion: " The shape of this file. Later releases keep reading it.",
    engine:
      " The simulator these results were checked on. If a later one warns that\n results may differ, check them, then change this number.",
    stack:
      " The stack to test. Each setting says what it is and what it may be.",
    load: " The traffic: requests a second on a normal day, and where they come from.",
    goal: " Recover within this many seconds (1 to 270), at this availability\n (0.99, 0.999, 0.9995 or 0.9999).",
    failures:
      " Any of target, slow, zone, region, surge, certificate, each once.\n They run in the order listed.",
    counts:
      " How many targets, zones or regions each of those failures breaks.",
    assumed:
      " Other values nobody has measured yet. Until this list is empty, every run\n warns that its results may not match your service. Delete each one once\n you have measured it. loadbeam explain <setting> says how.",
  };
  const top = document.contents;
  if (isMap(top)) {
    for (const pair of top.items) {
      if (isScalar(pair.key) && typeof pair.key.value === "string") {
        const comment = new Map(Object.entries(before)).get(pair.key.value);
        if (comment) pair.key.commentBefore = comment;
      }
    }
  }
  const stack = document.get("stack");
  if (isMap(stack)) {
    for (const pair of stack.items) {
      if (!isScalar(pair.key)) continue;
      const key = pair.key.value as keyof Setup;
      if (key === "regions") {
        pair.key.commentBefore = ` ${field(key).label}: the first is the main one.`;
      } else if (isScalar(pair.value)) {
        pair.value.comment = explain(key, file.stack);
      }
    }
  }
  for (const path of commented) {
    const [section, key] = path.split(".") as ["stack" | "load", keyof Setup];
    const map = document.get(section);
    if (!isMap(map)) continue;
    const value =
      section === "stack"
        ? file.stack[key as keyof Setup]
        : file.load[key as keyof typeof file.load];
    const about =
      path === "stack.capacity"
        ? `Requests a second one target handles on ${file.stack.instanceType}`
        : aboutMeasured(path);
    const lines = ` ${about}. Uncomment once measured.\n ${key}: ${String(value)}`;
    // In the file's own order: before the setting that follows it, or last.
    const order = Object.keys(section === "stack" ? file.stack : file.load);
    const next = map.items.find(
      (pair) =>
        isScalar(pair.key) &&
        order.indexOf(String(pair.key.value)) > order.indexOf(key),
    );
    if (next && isScalar(next.key)) {
      next.key.commentBefore = next.key.commentBefore
        ? `${lines}\n${next.key.commentBefore}`
        : lines;
    } else {
      map.comment = map.comment ? `${map.comment}\n${lines}` : lines;
    }
  }
  return document.toString({ lineWidth: 0 });
}
