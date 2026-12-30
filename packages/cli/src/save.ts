// --save: the chosen values written into the stack file, with every comment
// kept, so the file in the repository is the one that met the goal.
import { ENGINE_VERSION } from "@loadbeam/engine/engine/version.ts";
import type { StackFile } from "@loadbeam/engine/scenarios/share.ts";
import { isMap, isScalar, isSeq, parseDocument } from "yaml";
import { valueIn } from "./change.ts";
import { SETTINGS } from "./settings.ts";

/** One value the save changed, for "stack.interval 30 → 10". */
export interface Saved {
  path: string;
  from: unknown;
  to: unknown;
}

/** Where a value is in the text, so only its characters change. */
interface Edit {
  start: number;
  end: number;
  text: string;
}

/**
 * The file's text with every changeable value that differs set to the run's,
 * and engine set to this one. Only those values' characters change: layout,
 * indentation and comments stay exactly as they were, however the file was
 * written.
 */
export function saveTo(
  text: string,
  was: StackFile,
  now: StackFile,
): { text: string; saved: Saved[] } {
  const document = parseDocument(text, { version: "1.2" });
  const edits: Edit[] = [];
  const saved: Saved[] = [];
  const at = (part: string, key: string) => {
    const group = part === "" ? document.contents : document.get(part, true);
    const node = isMap(group) ? group.get(key, true) : undefined;
    return isScalar(node) && node.range ? node.range : undefined;
  };
  for (const { path, kind } of SETTINGS) {
    if (kind === "file") continue;
    const from = valueIn(was, path);
    const to = valueIn(now, path);
    // A value chosen on the command line is saved even when it equals the
    // default it replaces, so it stops counting as assumed.
    const chosen =
      (was.assumed ?? []).includes(path) && !(now.assumed ?? []).includes(path);
    if (to === undefined || (from === to && !chosen)) continue;
    const [part = "", key = ""] = path.split(".");
    const range = at(part, key);
    if (range) {
      edits.push({ start: range[0], end: range[1], text: String(to) });
      saved.push({ path, from, to });
      continue;
    }
    // Left out or commented out: write it in, in place of the comment. A
    // default that only moved with another setting, such as capacity with
    // the instance type, stays commented out with its new value.
    const still = (now.assumed ?? []).includes(path);
    const line = absent(text, part, key, String(to), still);
    if (line) {
      edits.push(line);
      saved.push({ path, from, to });
    }
    // An old file may leave out a setting added since. That is not saved.
  }
  // A commented-out capacity's comment names its instance type.
  if (
    (now.assumed ?? []).includes("stack.capacity") &&
    was.stack.instanceType !== now.stack.instanceType
  ) {
    const said = `on ${was.stack.instanceType}. Uncomment once measured.`;
    const at = text.indexOf(said);
    if (at >= 0) {
      edits.push({
        start: at,
        end: at + said.length,
        text: `on ${now.stack.instanceType}. Uncomment once measured.`,
      });
    }
  }
  // A 0.12 file lists unmeasured values by hand: a saved one leaves the list.
  const list = document.get("assumed", true);
  if (isSeq(list)) {
    const kept = list.items.filter(
      (item) =>
        !(
          isScalar(item) &&
          saved.some(({ path }) => path === item.value) &&
          !(now.assumed ?? []).includes(String(item.value))
        ),
    );
    const lineOf = (at: number) => {
      const start = text.lastIndexOf("\n", at - 1) + 1;
      const end = text.indexOf("\n", at);
      return { start, end: end < 0 ? text.length : end + 1 };
    };
    if (kept.length === 0 && list.range) {
      const pair = isMap(document.contents)
        ? document.contents.items.find(
            (each) => isScalar(each.key) && each.key.value === "assumed",
          )
        : undefined;
      const key = isScalar(pair?.key) ? pair.key.range : undefined;
      if (key) {
        edits.push({
          start: lineOf(key[0]).start,
          end: lineOf(Math.max(list.range[1] - 1, key[0])).end,
          text: "",
        });
      }
    } else {
      for (const item of list.items) {
        if (kept.includes(item) || !isScalar(item) || !item.range) continue;
        edits.push({ ...lineOf(item.range[0]), text: "" });
      }
    }
  }
  const engine = at("", "engine");
  if (engine && was.engine !== ENGINE_VERSION) {
    edits.push({
      start: engine[0],
      end: engine[1],
      text: String(ENGINE_VERSION),
    });
  }
  // From the end, so earlier positions stay where they were.
  let out = text;
  for (const edit of edits.sort((a, b) => b.start - a.start)) {
    out = `${out.slice(0, edit.start)}${edit.text}${out.slice(edit.end)}`;
  }
  return { text: out, saved };
}

/**
 * Where to write a value the file leaves out: over its commented-out line,
 * such as "  # capacity: 220", or as the section's first line. Only measured
 * values may be left out, and only in a section the file has.
 */
function absent(
  text: string,
  part: string,
  key: string,
  value: string,
  keepCommented = false,
): Edit | undefined {
  const lines = text.split("\n");
  const opens = lines.findIndex(
    (line) =>
      line === `${part}:` ||
      line.startsWith(`${part}: `) ||
      line.startsWith(`${part}:\t`),
  );
  if (opens < 0) return undefined;
  let ends = lines.length;
  for (let index = opens + 1; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    // A new top-level key ends the section. Comments at the margin don't.
    if (/^[^\s#]/.test(line)) {
      ends = index;
      break;
    }
  }
  const offset = (index: number) =>
    lines.slice(0, index).reduce((sum, line) => sum + line.length + 1, 0);
  const commented = new RegExp(`^(\\s+)#\\s*${key}:[^:]*$`);
  for (let index = opens + 1; index < ends; index += 1) {
    const line = lines[index] ?? "";
    const indent = commented.exec(line)?.[1];
    if (indent !== undefined) {
      const start = offset(index);
      return {
        start,
        end: start + line.length,
        text: `${indent}${keepCommented ? "# " : ""}${key}: ${value}`,
      };
    }
  }
  // Left out entirely and still a default: nothing to write.
  if (keepCommented) return undefined;
  const child = lines
    .slice(opens + 1, ends)
    .find((line) => /^\s+[^\s#]/.test(line));
  const indent = /^\s+/.exec(child ?? "")?.[0] ?? "  ";
  const start = offset(opens + 1);
  return { start, end: start, text: `${indent}${key}: ${value}\n` };
}

/** "stack.interval 30 → 10, stack.targetsPerZone 5 → 4". */
export const listSaved = (saved: readonly Saved[]): string =>
  saved
    .map(({ path, from, to }) => `${path} ${String(from)} → ${String(to)}`)
    .join(", ");
