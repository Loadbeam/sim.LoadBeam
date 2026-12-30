// The hero's terminal: loadbeam installed, a stack that misses its goal, one
// line changed, and a run that meets it. The runs are the command's own output
// on tests/fixtures/cli-page.yaml, abridged, and a test checks every line.

/** Text, and the class that colours it ("" for the terminal's own ink). */
export type Part = readonly [string, string];
type State = "run" | "missed" | "met";

export type Step =
  | { kind: "type"; text: string; step?: string; state?: State }
  | { kind: "print"; parts: Part[]; wait: number; state?: State }
  | { kind: "clear" };

const PROMPT: Part[] = [
  ["user", "dev@ci"],
  ["", ":"],
  ["path", "~/payments-infra"],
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
const GOAL = quiet("Goal: recover within 60 s, and keep 99.9% availability.");

export const SCRIPT: Step[] = [
  {
    kind: "type",
    text: "npm install --save-dev loadbeam",
    step: "1 of 3: install",
  },
  out(500, [
    quiet("added 1 package, and audited 2 packages in 1s\n"),
    quiet("found 0 vulnerabilities\n"),
  ]),
  {
    kind: "type",
    text: "npx loadbeam run",
    step: "2 of 3: run",
    state: "run",
  },
  out(700, [
    GOAL,
    plain("\n"),
    quiet("Cost: $2,639 a month."),
    plain("\n\n"),
    strong("6 targets crash\n"),
  ]),
  out(350, [quiet("   +0.0s  "), bad("6 targets crash begins\n")]),
  out(450, [
    quiet("  +30.3s  "),
    plain("6 targets removed in us-east-1  "),
    quiet("UnhealthyThresholdCount 2\n"),
  ]),
  out(450, [
    quiet("  +59.3s  "),
    plain("4 targets full in us-east-1, turning requests away  "),
    quiet("queue 65\n"),
  ]),
  out(350, [
    quiet(" +184.3s  "),
    plain("1 target removed in us-east-1  "),
    quiet("UnhealthyThresholdCount 2\n"),
  ]),
  out(600, [
    bad(
      "  The stack does not recover. The month’s error budget is gone after 8 h. 94,921 failed requests: 71% target full, 29% connection refused. Misses the goal.\n\n",
    ),
  ]),
  out(400, [
    strong("Lose 1 zone\n"),
    quiet("   +0.0s  "),
    bad("Lose 1 zone begins\n"),
  ]),
  out(400, [
    quiet("  +30.0s  "),
    plain("The load balancer stops using us-east-1a  "),
    quiet("nodeFailover 30\n"),
  ]),
  out(
    600,
    [
      bad(
        "  The stack recovers in 61 s, 1 s over the goal. 34,280 failed requests: timed out. Misses the goal.\n\n",
      ),
      bad("Misses the goal in 2 of 2: 6 targets crash, Lose 1 zone.\n"),
    ],
    "missed",
  ),
  { kind: "type", text: "echo $?" },
  out(3500, [plain("1\n")]),
  { kind: "clear" },
  {
    kind: "type",
    text: "sed -i 's/targetsPerZone: 5/targetsPerZone: 6/' stack.yaml",
    step: "3 of 3: change one line, run again",
  },
  out(300, []),
  { kind: "type", text: "git diff -U0 stack.yaml" },
  out(1200, [
    quiet("@@ -18 +18 @@ stack:\n"),
    bad("-  targetsPerZone: 5 # Targets per zone: 1 to 5000\n"),
    good("+  targetsPerZone: 6 # Targets per zone: 1 to 5000\n"),
  ]),
  { kind: "type", text: "npx loadbeam run", state: "run" },
  out(600, [
    GOAL,
    plain("\n"),
    quiet("Cost: $2,877 a month."),
    plain("\n\n"),
    strong("6 targets crash\n"),
    quiet("   +0.0s  "),
    bad("6 targets crash begins\n"),
  ]),
  out(450, [
    quiet("  +30.3s  "),
    plain("6 targets removed in us-east-1  "),
    quiet("UnhealthyThresholdCount 2\n"),
  ]),
  out(500, [
    good(
      "  The stack recovers in 58 s, 2 s inside the goal. 21,816 failed requests: connection refused. Meets the goal.\n\n",
    ),
    strong("Lose 1 zone\n"),
  ]),
  out(400, [
    quiet("   +0.0s  "),
    bad("Lose 1 zone begins\n"),
    quiet("  +38.9s  "),
    plain("6 targets removed in us-east-1  "),
    quiet("UnhealthyThresholdCount 2\n"),
  ]),
  out(
    500,
    [
      good(
        "  The stack recovers in 60 s, right on the goal. 31,795 failed requests: timed out. Meets the goal.\n\n",
      ),
      good("Meets the goal in both failures tested.\n"),
    ],
    "met",
  ),
  { kind: "type", text: "echo $?" },
  out(5000, [plain("0\n")]),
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
