import {
  appendFileSync,
  existsSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { createInterface, type Interface } from "node:readline";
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

// A reader that stops early, such as `| head`, closes the pipe. The result is
// already decided, and exit 1 must only ever mean a missed goal.
process.stdout.on("error", (error: NodeJS.ErrnoException) => {
  if (error.code !== "EPIPE") process.exitCode = 2;
});

// Questions go to standard error, so a redirected file never holds them.
// Nobody answers in CI, even when it gives the job a terminal.
const interactive =
  Boolean(process.stdin.isTTY && process.stderr.isTTY) && !process.env.CI;
let lines: Interface | undefined;
let ended = false;
// The question waiting for an answer, told null if input ends first.
let waiting: ((answer: string | null) => void) | undefined;
const ask = (question: string): Promise<string | null> => {
  if (ended) return Promise.resolve(null);
  if (!lines) {
    lines = createInterface({ input: process.stdin, output: process.stderr });
    lines.on("close", () => {
      ended = true;
      waiting?.(null);
    });
  }
  const asking = lines;
  return new Promise((done) => {
    waiting = done;
    asking.question(question, (answer) => {
      waiting = undefined;
      done(answer);
    });
  });
};

/**
 * While results play, any key skips to the end. Ctrl+C still stops, as raw
 * mode would otherwise swallow it.
 */
const keys = () => {
  const skipping = { now: false, wake: () => {} };
  const input = process.stdin;
  const raw = input.isTTY && !ended;
  const onKey = (data: Buffer) => {
    if (data.includes(3)) {
      input.setRawMode(false);
      process.kill(process.pid, "SIGINT");
      return;
    }
    skipping.now = true;
    skipping.wake();
  };
  if (raw) {
    input.setRawMode(true);
    input.on("data", onKey);
    input.resume();
  }
  return {
    wait: (ms: number) =>
      skipping.now
        ? Promise.resolve()
        : new Promise<void>((done) => {
            const timer = setTimeout(done, ms);
            skipping.wake = () => {
              clearTimeout(timer);
              done();
            };
          }),
    stop: () => {
      if (!raw) return;
      input.off("data", onKey);
      input.setRawMode(false);
      input.pause();
    },
  };
};

try {
  process.exitCode = await cli(process.argv.slice(2), {
    read: (path) => readFileSync(path, "utf8"),
    append: (path, text) => appendFileSync(path, text),
    write: (path, text, fresh) =>
      writeFileSync(path, text, { flag: fresh ? "wx" : "w" }),
    exists: (path) => existsSync(path),
    now: () => new Date(),
    out: (text) => process.stdout.write(text),
    err: (text) => process.stderr.write(text),
    interactive,
    ask,
    watching: Boolean(process.stdout.isTTY) && !process.env.CI,
    keys,
    paint,
    version: __LOADBEAM_VERSION__,
  });
} catch (error) {
  // Exit 1 means a missed goal, so nothing else may end with it.
  process.stderr.write(`loadbeam stopped: ${String(error)}\n`);
  process.exitCode = 2;
} finally {
  lines?.close();
}
