import { field, rangeOf } from "@loadbeam/cockpit/fields.ts";
import { ENGINE_VERSION } from "@loadbeam/engine/engine/version.ts";
import type { Setup } from "@loadbeam/engine/scenarios/setup.ts";
import {
  API_VERSION,
  BadLink,
  readStackFile,
  type StackFile,
} from "@loadbeam/engine/scenarios/share.ts";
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
    return readStackFile(value);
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
  made: { version: string; day: string; by?: string },
): string {
  // An empty or missing list of assumed values is left out of the file.
  const { assumed, ...rest } = file;
  const document = new Document(
    {
      apiVersion: API_VERSION,
      engine: ENGINE_VERSION,
      ...rest,
      ...(assumed && assumed.length > 0 ? { assumed } : {}),
    },
    { version: "1.2" },
  );
  document.commentBefore = [
    " Loadbeam stack. Run it with: npx loadbeam run stack.yaml",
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
      " Any of target, slow, zone, region, surge, certificate, in that order.",
    counts:
      " How many targets, zones or regions each of those failures breaks.",
    assumed:
      " Values nobody has measured yet. Until this list is empty, every run warns\n that its results may not match your service. Delete each one once you\n have measured it. loadbeam explain <setting> says how.",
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
  return document.toString({ lineWidth: 0 });
}
