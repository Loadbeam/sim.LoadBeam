// The required-check section: a pull request's Resilience job, as GitHub
// Actions shows it. In commit 1 the Terraform drifts from the approved
// stack.yaml and the check stops with exit code 3. In commit 2 the Terraform
// follows stack.yaml again, and the stack is broken and passes. The lines are
// the command's own output, with each value and resource on its own line: a
// test runs the failover fixture, changed as each commit changes it.

/** Text, and the class that colours it ("" for the log's own ink). */
export type Line = readonly [string, string];

export interface Commit {
  button: string;
  caption: string;
  title: string;
  /** The changed lines of terraform/main.tf, before and after. */
  from: string;
  to: string;
  note: string;
  /** The health check interval the commit's Terraform sets, in seconds. */
  interval: number;
  passes: boolean;
  log: Line[];
  /** A row's cells past the columns show under its first, in small type. */
  summary: { head: string; rest: string; columns: string[]; rows: string[][] };
  verdict: string;
  /** Under the summary. */
  after: string;
  seconds: number;
}

/** The job's steps before the Loadbeam one: name, time shown, and ms played. */
export const STEPS: readonly (readonly [string, string, number])[] = [
  ["Set up job", "1s", 300],
  ["Run actions/checkout@v7", "1s", 300],
  ["Run hashicorp/setup-terraform@v4", "3s", 400],
  ["Run terraform init -input=false", "6s", 500],
  ["Run terraform plan -input=false -out tfplan", "14s", 900],
  ["Run terraform show -json tfplan > plan.json", "1s", 300],
];
export const ACTION = "Run Loadbeam/sim.LoadBeam@v0.17.0";
const LINE_MS = 180;

const RESOURCE = "aws_lb_target_group.us_east_1";
const DIFFERS = "    10 in stack.yaml, 30 in the plan";

export const COMMITS: readonly Commit[] = [
  {
    button: "Commit 1: the Terraform drifts",
    caption:
      "stack.yaml was approved at 10 s. This change sets 30 s in the Terraform.",
    title: "Lengthen the health check interval",
    from: "-    interval            = 10",
    to: "+    interval            = 30",
    note: "And the same in us_west_2. stack.yaml, approved at 10, is not in this change.",
    interval: 30,
    passes: false,
    log: [
      [
        "stack.yaml does not match the Terraform plan: 2 of 39 settings differ.",
        "strong",
      ],
      ["  stack.interval (us-east-1)", "strong"],
      [DIFFERS, "bad"],
      [`    ${RESOURCE}, health_check.interval`, "quiet"],
      ["  stack.interval (us-west-2)", "strong"],
      [DIFFERS, "bad"],
      ["    aws_lb_target_group.us_west_2, health_check.interval", "quiet"],
      ["Change stack.yaml or the Terraform so that they agree.", ""],
      ["Error: Process completed with exit code 3.", "bad"],
    ],
    summary: {
      head: "stack.yaml does not match the Terraform plan.",
      rest: "2 of 39 settings differ. Nothing was run.",
      columns: ["Setting", "Result"],
      rows: [
        [
          "stack.interval (us-east-1)",
          "10 in stack.yaml, 30 in the plan",
          RESOURCE,
        ],
        [
          "stack.interval (us-west-2)",
          "10 in stack.yaml, 30 in the plan",
          "aws_lb_target_group.us_west_2",
        ],
      ],
    },
    verdict: "Failing: the Terraform plan does not match stack.yaml",
    after:
      "The job summary the action writes. Exit code 3: the plan is not the stack that was approved, so nothing was run.",
    seconds: 28,
  },
  {
    button: "Commit 2: the Terraform follows stack.yaml",
    caption: "The Terraform keeps the approved 10 s.",
    title: "Keep the approved health check interval",
    from: "-    interval            = 30",
    to: "+    interval            = 10",
    note: "And in us_west_2. It matches stack.yaml again, so the check goes on to break the stack.",
    interval: 10,
    passes: true,
    log: [
      ["stack.yaml matches the Terraform plan: 39 settings compared.", "good"],
      ["Goal: recover within 90 s, and keep 99.9% availability.", ""],
      ["Cost: $3,440 a month.", "quiet"],
      ["Traffic doubles", "strong"],
      ["  The stack loses no requests. Meets the goal.", ""],
      ["Lose 1 zone", "strong"],
      [
        "  The stack recovers in 82 s, 8 s inside the goal. 29,219 failed requests: timed out. Meets the goal.",
        "",
      ],
      ["Meets the goal in both failures tested.", "good"],
    ],
    summary: {
      head: "Meets the goal in every failure tested.",
      rest: "Recover within 90 s, 99.9% availability.",
      columns: ["Failure", "Goal", "Result"],
      rows: [
        ["Traffic doubles", "Meets", "No failed requests"],
        ["Lose 1 zone", "Meets", "Recovers in 82 s"],
      ],
    },
    verdict: "Successful: meets the goal in 2 of 2 failures",
    after:
      "The job summary the action writes. The full report is in the run's artifacts.",
    seconds: 30,
  },
];

type Mark = "wait" | "run" | "good" | "bad";
const GLYPH: Record<Mark, string> = { wait: "", run: "", good: "✓", bad: "×" };

const mark = (state: Mark) => {
  const span = document.createElement("span");
  setMark(span, state);
  return span;
};
// Only the state changes, so the job's own mark keeps its class.
const setMark = (span: HTMLElement, state: Mark) => {
  span.classList.remove("wait", "run", "good", "bad");
  span.classList.add("cli-mark", state);
  span.textContent = GLYPH[state];
};

/**
 * Plays a commit's job when the section comes into view, and again for the
 * commit a button picks. It plays once, in under five seconds; with reduced
 * motion, the finished job shows at once.
 */
export function playPipeline(root: HTMLElement): void {
  const q = <T extends Element>(selector: string) =>
    root.querySelector<T>(selector);
  const buttons = [
    ...root.querySelectorAll<HTMLButtonElement>("[data-commit]"),
  ];
  const replay = q<HTMLButtonElement>(".cli-replay");
  const caption = q<HTMLElement>(".cli-caption");
  const diff = q<HTMLElement>(".cli-diff");
  const job = q<HTMLElement>(".cli-job");
  const summary = q<HTMLElement>(".cli-summary");
  const after = q<HTMLElement>(".cli-summary-note");
  if (!replay || !caption || !diff || !job || !summary || !after) return;
  const still = window.matchMedia("(prefers-reduced-motion: reduce)");
  let picked = 0;
  let run = 0;

  const text = (selector: string, words: string, within: ParentNode = root) => {
    const found = within.querySelector(selector);
    if (found) found.textContent = words;
  };

  const showCommit = (commit: Commit) => {
    for (const [i, button] of buttons.entries()) {
      button.setAttribute("aria-pressed", String(i === picked));
    }
    caption.textContent = commit.caption;
    text(".cli-diff-title", commit.title, diff);
    text(".cli-diff-from", commit.from, diff);
    text(".cli-diff-to", commit.to, diff);
    text(".cli-diff-note", commit.note, diff);
    text(".cli-summary-head", commit.summary.head, summary);
    text(".cli-summary-rest", commit.summary.rest, summary);
    text(".cli-summary-note", commit.after);
    const head = summary.querySelector("thead tr");
    const body = summary.querySelector("tbody");
    head?.replaceChildren(
      ...commit.summary.columns.map((words) => {
        const th = document.createElement("th");
        th.scope = "col";
        th.textContent = words;
        return th;
      }),
    );
    body?.replaceChildren(
      ...commit.summary.rows.map((row) => {
        const tr = document.createElement("tr");
        const width = commit.summary.columns.length;
        for (const [i, words] of row.slice(0, width).entries()) {
          const td = document.createElement("td");
          td.textContent = words;
          if (i === 0 && !commit.passes) td.className = "cli-setting";
          if (i === 1) td.className = commit.passes ? "cli-meet" : "cli-miss";
          tr.append(td);
        }
        for (const words of row.slice(width)) {
          const small = document.createElement("small");
          small.className = "cli-resource";
          small.textContent = words;
          tr.firstElementChild?.append(small);
        }
        return tr;
      }),
    );
  };

  const wait = (ms: number, mine: number) =>
    new Promise<boolean>((done) =>
      window.setTimeout(() => done(mine === run), ms),
    );

  const play = async () => {
    const mine = ++run;
    const commit = COMMITS[picked] as Commit;
    showCommit(commit);
    const motion = !still.matches;
    const top = q<HTMLElement>(".cli-job-mark");
    const verdict = q<HTMLElement>(".cli-job-verdict");
    const time = q<HTMLElement>(".cli-job-time");
    const list = q<HTMLElement>(".cli-job-steps");
    if (!top || !verdict || !time || !list) return;
    const rows = [
      ...STEPS.map(([name, shown]) => [name, shown] as const),
      [ACTION, commit.passes ? "4s" : "2s"] as const,
    ].map(([name, shown]) => {
      const li = document.createElement("li");
      li.className = "cli-job-step";
      const state = mark("wait");
      const label = document.createElement("span");
      label.className = "cli-job-name";
      label.textContent = name;
      const took = document.createElement("span");
      took.className = "cli-job-took";
      li.append(state, label, took);
      return { li, state, took, shown };
    });
    const log = document.createElement("pre");
    log.className = "cli-log";
    log.hidden = true;
    list.replaceChildren(...rows.map(({ li }) => li));
    rows.at(-1)?.li.append(log);
    summary.hidden = motion;
    after.hidden = motion;
    setMark(top, motion ? "run" : commit.passes ? "good" : "bad");
    verdict.textContent = motion ? "In progress" : commit.verdict;
    time.textContent = motion ? "" : `${commit.seconds}s`;

    const finish = (row: (typeof rows)[number], state: Mark) => {
      setMark(row.state, state);
      row.took.textContent = row.shown;
      row.li.classList.add("done");
    };
    for (const [i, row] of rows.entries()) {
      const last = i === rows.length - 1;
      if (motion) {
        setMark(row.state, "run");
        row.li.classList.add("now");
      }
      if (last) {
        log.hidden = false;
        for (const [words, tone] of commit.log) {
          const span = document.createElement("span");
          if (tone) span.className = tone;
          span.textContent = `${words}\n`;
          log.append(span);
          if (motion && !(await wait(LINE_MS, mine))) return;
        }
      } else if (motion && !(await wait(STEPS[i]?.[2] ?? 300, mine))) {
        return;
      }
      row.li.classList.remove("now");
      finish(row, last && !commit.passes ? "bad" : "good");
    }
    setMark(top, commit.passes ? "good" : "bad");
    verdict.textContent = commit.verdict;
    time.textContent = `${commit.seconds}s`;
    summary.hidden = false;
    after.hidden = false;
  };

  for (const [i, button] of buttons.entries()) {
    button.addEventListener("click", () => {
      picked = i;
      void play();
    });
  }

  replay.addEventListener("click", () => void play());
  still.addEventListener("change", () => void play());

  // It plays when it is seen, not while the visitor is still above it.
  // Without motion there is nothing to miss, so it shows finished at once.
  showCommit(COMMITS[0] as Commit);
  if (still.matches) {
    void play();
    return;
  }
  const seen = new IntersectionObserver(
    (entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      seen.disconnect();
      void play();
    },
    { threshold: 0.35 },
  );
  seen.observe(job);
}
