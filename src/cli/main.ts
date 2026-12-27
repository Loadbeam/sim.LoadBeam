import { appendFileSync, readFileSync } from "node:fs";
import { styleText } from "node:util";
import { cli } from "./cli.ts";
import type { Paint } from "./run.ts";

/** Stamped in by the build from the release being published. */
declare const __LOADBEAM_VERSION__: string;

// styleText leaves text plain when the output is not a terminal, or when
// NO_COLOR or FORCE_COLOR say so. The colours are the Events console's.
const style =
  (format: Parameters<typeof styleText>[0]) =>
  (text: string): string =>
    styleText(format, text, { stream: process.stdout });
const paint: Paint = {
  quiet: style("gray"),
  bad: style("redBright"),
  strong: style("bold"),
};

try {
  process.exitCode = cli(process.argv.slice(2), {
    read: (path) => readFileSync(path, "utf8"),
    append: (path, text) => appendFileSync(path, text),
    out: (text) => process.stdout.write(text),
    err: (text) => process.stderr.write(text),
    paint,
    version: __LOADBEAM_VERSION__,
  });
} catch (error) {
  // Exit 1 means a missed goal, so nothing else may end with it.
  process.stderr.write(`loadbeam stopped: ${String(error)}\n`);
  process.exitCode = 2;
}
