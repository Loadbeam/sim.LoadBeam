// --save: the chosen values written into the stack file, with every comment
// kept, so the file in the repository is the one that met the goal.
import { ENGINE_VERSION } from "@loadbeam/engine/engine/version.ts";
import type { StackFile } from "@loadbeam/engine/scenarios/share.ts";
import { isMap, isScalar, parseDocument } from "yaml";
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
    if (to === undefined || from === to) continue;
    const [part = "", key = ""] = path.split(".");
    const range = at(part, key);
    // Every setting the file was read with is in it, but an old file may
    // leave out one added since. Such a value is not saved.
    if (!range) continue;
    edits.push({ start: range[0], end: range[1], text: String(to) });
    saved.push({ path, from, to });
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

/** "stack.interval 30 → 10, stack.targetsPerZone 5 → 4". */
export const listSaved = (saved: readonly Saved[]): string =>
  saved
    .map(({ path, from, to }) => `${path} ${String(from)} → ${String(to)}`)
    .join(", ");
