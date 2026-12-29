import type { Panel } from "@loadbeam/cockpit/state.ts";
import type { FinishView } from "./Finish.tsx";

export interface Step {
  title: string;
  body: string;
  /** What it points at. Several matches are outlined together. */
  target: string;
  /** The tab that holds the target on a narrow screen. */
  panel?: Panel;
  /** The finished sample, at the window this step explains. */
  finish?: FinishView;
}

export const STEPS: readonly Step[] = [
  {
    title: "Your goal",
    body: "How fast a stack must recover, and the availability you promise. Every result is judged against these two.",
    target: ".bar .goal",
  },
  {
    title: "Two stacks",
    body: "Current is what you run today. Proposed is the change you are weighing. Gold marks where they differ. Short on time? Pick an Example.",
    // A folded panel is outlined as its rail.
    target: "section.stacks, .rail.left",
    panel: "stacks",
  },
  {
    title: "What breaks",
    body: "Select the failures to test and how many. Custom lets you break a target, zone or region yourself by clicking the diagram.",
    target: "section.failures, .rail.right",
    panel: "failures",
  },
  {
    title: "Watch the traffic",
    body: "Each dot is requests moving through the stack. When something fails you see where the traffic goes, and Events explains each change in order.",
    target: "section.live",
    panel: "live",
  },
  {
    title: "Run it",
    body: "Both stacks face the same failure at the same moment. The timeline shows each outage against your goal, and the bar under it says whether Proposed meets it.",
    target: "footer.deck",
    panel: "live",
  },
  {
    title: "Finish",
    body: "After a run, Finish in the top bar sums it up: whether Proposed meets the goal, what to change and what it costs. This is a finished sample, so your own setup stays as it is.",
    target: '[data-tour="finish"]',
    finish: "summary",
  },
  {
    title: "Export stack",
    body: "Proposed as Terraform, exactly as you tuned it. Fill in the few values it lists, then download the file. Every example passes terraform validate.",
    target: '[data-tour="terraform"]',
    finish: "export",
  },
  {
    title: "View report",
    body: "Opens the full report for the run, right here. Copy link shares the run itself.",
    target: '[data-tour="view-report"]',
    finish: "summary",
  },
  {
    title: "The report",
    body: "Which SLO each stack can promise, where the traffic goes, what each stack did in every failure, what to change, the full configuration and what it costs.",
    target: '[data-tour="report"]',
    finish: "report",
  },
  {
    title: "Download report",
    body: "Keep it as one HTML file that opens offline. Attach it to a design review, or keep it with the change it argues for.",
    target: '[data-tour="download"]',
    finish: "report",
  },
];

const KEY = "loadbeam.toured";

// Storage can be missing or refused, as in some private windows. Then the
// welcome shows on each visit rather than never.
export function toured(): boolean {
  try {
    return localStorage.getItem(KEY) !== null;
  } catch {
    return false;
  }
}

export function markToured(): void {
  try {
    localStorage.setItem(KEY, "1");
  } catch {
    // Nothing to remember it in.
  }
}
