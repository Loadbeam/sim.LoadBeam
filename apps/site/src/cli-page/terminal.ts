// The hero's terminal: loadbeam installed, a stack file made with init, a
// run that misses its goal, the same stack with two values changed, and every
// combination of two settings compared, the best one saved. Every line is the
// command's own output, abridged, and a test checks them.

/** Text, and the class that colours it ("" for the terminal's own ink). */
export type Part = readonly [string, string];
type State = "run" | "missed" | "met";

export type Step =
  | { kind: "type"; text: string; step?: string; state?: State }
  | { kind: "print"; parts: Part[]; wait: number; state?: State }
  | { kind: "clear" };

const PROMPT: Part[] = [
  ["user", "dev@terminal"],
  ["", ":"],
  ["path", "~/webapi-infra"],
  ["", "$ "],
];

const out = (wait: number, parts: Part[], state?: State): Step =>
  state
    ? { kind: "print", parts, wait, state }
    : { kind: "print", parts, wait };
const quiet = (text: string): Part => ["quiet", text];
const bad = (text: string): Part => ["bad", text];
const good = (text: string): Part => ["good", text];
const strong = (text: string): Part => ["strong", text];
const plain = (text: string): Part => ["", text];
const GOAL = quiet("Goal: recover within 60 s, and keep 99.9% availability.\n");
const WARNING = quiet(
  "Warning: 2 values in stack.yaml are defaults, not measurements: load.peak, stack.capacity (for m7g.large).\nUncomment each once you've measured it. Results may not match your service until then. See loadbeam explain load.peak.\n",
);

/** The commands the page shows, also checked against the command itself. */
export const INIT = "npx loadbeam init --failures target,zone";
/** init's questions as the page shows them, each with the answer typed. */
export const ANSWERS: readonly (readonly [string, string])[] = [
  ["Regions, the main one first [us-east-1]: ", "us-east-1, us-west-2"],
  ["Zones in each region: one number, or one for each [3]: ", ""],
  ["Requests a second on a normal day [1000]: ", "2400"],
  [
    "Customers, load.shares: worldwide, or locations with shares [worldwide]: ",
    "",
  ],
  ["Load balancer: ALB or NLB [ALB]: ", ""],
  ["Entry point: failover, latency or accelerator [failover]: ", ""],
  ["Recover within, in seconds [120]: ", "60"],
  ["Availability: 0.99, 0.999, 0.9995 or 0.9999 [0.999]: ", ""],
];
export const SET =
  "npx loadbeam run --set stack.entry=accelerator --set stack.interval=10";
export const VARY =
  "npx loadbeam run --vary stack.entry=failover,accelerator --vary stack.interval=10,30";

export const SCRIPT: Step[] = [
  {
    kind: "type",
    text: "npm install --save-dev loadbeam",
    step: "1 of 5: install",
  },
  out(500, [
    quiet("added 1 package, and audited 2 packages in 1s\n"),
    quiet("found 0 vulnerabilities\n"),
  ]),
  { kind: "type", text: INIT, step: "2 of 5: make a stack file" },
  ...ANSWERS.flatMap(([question, answer]) => [
    out(250, [plain(question)]),
    out(answer ? 450 : 250, [strong(`${answer}\n`)]),
  ]),
  out(2400, [
    plain(
      "Wrote stack.yaml: 2 regions, 2,400 requests a second, recover within 60 s at 99.9%.\n",
    ),
    plain(
      "It has 8 targets in each zone, so at peak the main region serves every customer with its targets at most 70% busy, or 90% with a zone lost.\n",
    ),
    plain(
      "2 values are defaults, commented out. Measure each and uncomment it before you rely on a result:\n",
    ),
    quiet(
      "  load.peak       The busiest hour's traffic against a normal hour's\n",
    ),
    quiet("  stack.capacity  Requests a second one target handles\n"),
    plain("Next: npx loadbeam run\n"),
  ]),
  { kind: "clear" },
  {
    kind: "type",
    text: "npx loadbeam run",
    step: "3 of 5: run",
    state: "run",
  },
  out(700, [
    WARNING,
    GOAL,
    quiet("Cost: $6,085 a month.\n"),
    plain("\n"),
    strong("1 target crashes\n"),
    quiet("   +0.0s  "),
    bad("1 target crashes begins\n"),
  ]),
  out(450, [
    quiet("  +33.0s  "),
    plain("2 targets removed in us-east-1  "),
    quiet("UnhealthyThresholdCount 2\n"),
  ]),
  out(500, [
    good(
      "  The stack recovers in 55 s, 5 s inside the goal. 11,967 failed requests: connection refused. Meets the goal.\n",
    ),
    plain("\n"),
    strong("Lose 1 zone\n"),
    quiet("   +0.0s  "),
    bad("Lose 1 zone begins\n"),
  ]),
  out(400, [
    quiet("  +30.0s  "),
    plain("us-east-1a leaves DNS  "),
    quiet("nodeFailover 30\n"),
  ]),
  out(400, [
    quiet("  +43.6s  "),
    plain("8 targets removed in us-east-1  "),
    quiet("UnhealthyThresholdCount 2\n"),
  ]),
  out(
    3600,
    [
      bad(
        "  The stack recovers in 88 s, 28 s over the goal. 97,537 failed requests: timed out. Misses the goal.\n",
      ),
      plain(
        "  Through DNS, no setting recovers from a lost zone in under about 90 s: see loadbeam explain nodeFailover. Global Accelerator doesn't wait for DNS. Try --set stack.entry=accelerator.\n",
      ),
      plain("\n"),
      bad("Misses the goal in 1 of 2: Lose 1 zone.\n"),
    ],
    "missed",
  ),
  { kind: "clear" },
  {
    kind: "type",
    text: SET,
    step: "4 of 5: try new values",
    state: "run",
  },
  out(700, [
    WARNING,
    quiet(
      "With stack.entry accelerator (failover in the file) and stack.interval 10 (30 in the file).\n",
    ),
    GOAL,
    quiet("Cost: $6,715 a month.\n"),
    plain("\n"),
    strong("1 target crashes\n"),
    quiet("   +0.0s  "),
    bad("1 target crashes begins\n"),
    quiet("  +11.0s  "),
    plain("2 targets removed in us-east-1  "),
    quiet("UnhealthyThresholdCount 2\n"),
  ]),
  out(500, [
    good(
      "  The stack recovers in 18 s, 42 s inside the goal. 1,929 failed requests: connection refused. Meets the goal.\n",
    ),
    plain("\n"),
    strong("Lose 1 zone\n"),
    quiet("   +0.0s  "),
    bad("Lose 1 zone begins\n"),
  ]),
  out(450, [
    quiet("  +17.9s  "),
    plain("8 targets removed in us-east-1  "),
    quiet("UnhealthyThresholdCount 2\n"),
    quiet("  +30.0s  "),
    plain("The load balancer stops using us-east-1a  "),
    quiet("nodeFailover 30\n"),
  ]),
  out(
    3200,
    [
      good(
        "  The stack recovers in 30 s, 30 s inside the goal. 22,030 failed requests: timed out. Meets the goal.\n",
      ),
      plain("\n"),
      good("Meets the goal in both failures tested.\n"),
    ],
    "met",
  ),
  { kind: "clear" },
  {
    kind: "type",
    text: VARY,
    step: "5 of 5: compare, keep the best",
    state: "run",
  },
  out(1200, [
    WARNING,
    plain("4 runs, each testing 2 failures.\n"),
    strong("Best: #3, the cheapest that meets the goal in every failure.\n"),
    plain("\n"),
    quiet(
      " #  entry        interval  Goal        Recovers   Failed  Per month\n",
    ),
    bad(
      " 1  failover     10        misses 1/2      82 s   68,664     $6,085\n",
    ),
    bad(
      " 2  failover     30        misses 1/2      88 s  109,504     $6,085\n",
    ),
    strong(
      " 3  accelerator  10        meets           30 s   23,959     $6,715\n",
    ),
    bad(
      " 4  accelerator  30        misses 1/2      62 s   43,288     $6,715\n",
    ),
  ]),
  out(1400, [
    plain(
      "\nSave a run to stack.yaml? Enter its number, Enter for #3 (best), or n to skip: \n",
    ),
  ]),
  out(
    5000,
    [
      good(
        "Saved run #3 to stack.yaml: stack.entry failover → accelerator, stack.interval 30 → 10.\n",
      ),
    ],
    "met",
  ),
];

const WORDS: Record<State, string> = {
  run: "Running",
  missed: "Exit 1",
  met: "Exit 0",
};
const TYPING_MS = 38;

/**
 * Plays the script in the terminal, on a loop, with a button that pauses it.
 * The same button stops the globe behind the hero, through onPause.
 */
export function playTerminal(
  root: HTMLElement,
  onPause: (paused: boolean) => void = () => {},
): void {
  const screen = root.querySelector<HTMLElement>(".cli-screen");
  const status = root.querySelector<HTMLElement>(".cli-status");
  const stepLabel = root.querySelector<HTMLElement>(".cli-step");
  const pause = root.querySelector<HTMLButtonElement>(".cli-pause");
  if (!screen || !status || !stepLabel || !pause) return;
  const still = window.matchMedia("(prefers-reduced-motion: reduce)");
  const cursor = document.createElement("span");
  cursor.className = "cli-cursor";

  const write = (parts: readonly Part[]) => {
    for (const [name, text] of parts) {
      const span = document.createElement("span");
      if (name) span.className = name;
      span.textContent = text;
      screen.append(span);
    }
  };
  const setState = (state: State) => {
    status.dataset.state = state;
    status.textContent = WORDS[state];
  };
  const end = () => {
    screen.append(cursor);
    screen.scrollTop = screen.scrollHeight;
  };

  let run = 0;
  let paused = false;
  let resume: (() => void) | null = null;
  // Waits out the time, and any pause in it. False when a newer run took over.
  const wait = async (ms: number, mine: number) => {
    await new Promise<void>((done) => window.setTimeout(done, ms));
    while (paused && mine === run) {
      await new Promise<void>((done) => {
        resume = done;
      });
    }
    return mine === run;
  };

  // Without motion, the whole session shows at once, nothing typed, and the
  // screen grows to hold it.
  const showAll = () => {
    root.classList.add("still");
    pause.hidden = true;
    screen.replaceChildren();
    for (const step of SCRIPT) {
      if (step.kind === "type") {
        write([...PROMPT, plain(`${step.text}\n`)]);
        if (step.step) stepLabel.textContent = step.step;
      } else if (step.kind === "print") {
        write(step.parts);
      }
      if (step.kind !== "clear" && step.state) setState(step.state);
    }
    write(PROMPT);
  };

  const play = async () => {
    const mine = ++run;
    root.classList.remove("still");
    pause.hidden = false;
    screen.replaceChildren();
    for (const step of SCRIPT) {
      if (mine !== run) return;
      if (step.kind === "clear") {
        screen.replaceChildren();
        continue;
      }
      if (step.kind === "type") {
        if (step.step) stepLabel.textContent = step.step;
        write(PROMPT);
        const typed = document.createElement("span");
        screen.append(typed, cursor);
        for (let shown = 1; shown <= step.text.length; shown++) {
          typed.textContent = step.text.slice(0, shown);
          screen.scrollTop = screen.scrollHeight;
          if (!(await wait(TYPING_MS, mine))) return;
        }
        cursor.remove();
        write([plain("\n")]);
        if (step.state) setState(step.state);
        if (!(await wait(300, mine))) return;
        continue;
      }
      write(step.parts);
      if (step.state) setState(step.state);
      end();
      if (!(await wait(step.wait, mine))) return;
      cursor.remove();
    }
    write(PROMPT);
    end();
    if (!(await wait(1500, mine))) return;
    // A terminal demo on a loop plays again from the start.
    void play();
  };

  pause.addEventListener("click", () => {
    paused = !paused;
    pause.setAttribute("aria-pressed", String(paused));
    pause.textContent = paused ? "Play" : "Pause";
    root.classList.toggle("paused", paused);
    onPause(paused);
    if (!paused) {
      resume?.();
      resume = null;
    }
  });

  const start = () => {
    run++;
    paused = false;
    resume?.();
    resume = null;
    pause.setAttribute("aria-pressed", "false");
    pause.textContent = "Pause";
    root.classList.remove("paused");
    onPause(false);
    if (still.matches) showAll();
    else void play();
  };
  still.addEventListener("change", start);
  start();
}
