import { createHash } from "node:crypto";
import { expect, test } from "vitest";
import { bill } from "../../src/cost/bill.ts";
import { assess } from "../../src/engine/goal.ts";
import { simulate } from "../../src/engine/simulate.ts";
import { DEFAULT_LOAD, EXAMPLES } from "../../src/scenarios/examples.ts";
import { FAILURES } from "../../src/scenarios/failures.ts";
import {
  buildScenario,
  buildStack,
  buildUsage,
  type Setup,
} from "../../src/scenarios/setup.ts";
import { encodeLink } from "../../src/scenarios/share.ts";
import {
  buildReport,
  COPY_SCRIPT,
  COPY_SCRIPT_HASH,
} from "../../src/ui/report/report.ts";
import { escapeHtml, SvgPen } from "../../src/ui/report/svg-pen.ts";
import { AWS_PRICES } from "../../src/vendors/aws-prices.ts";

const goal = { recovery: 60, availability: 0.999 };

function make(id: string, link?: string) {
  const example = EXAMPLES.find((one) => one.id === id);
  if (!example) throw new Error("missing example");
  const { today, proposed, failure } = example;
  const tests = FAILURES.map(({ id }) => id);
  const shared = {
    today,
    proposed,
    failure,
    tests,
    goal,
    own: null,
    load: DEFAULT_LOAD,
    lost: null,
  };
  const side = (setup: Setup) => {
    const on = buildStack(setup);
    const runs = FAILURES.map((preset) => {
      const failures = [preset.build(on)];
      const given = { ...buildScenario(DEFAULT_LOAD), failures };
      const result = simulate(given, on, 60_000);
      return [preset.id, result, assess(result, given, goal, 1000)] as const;
    });
    return {
      results: Object.fromEntries(runs.map(([key, result]) => [key, result])),
      verdicts: Object.fromEntries(runs.map(([key, , v]) => [key, v])),
      bill: bill(on, setup.instanceType, buildUsage(DEFAULT_LOAD), AWS_PRICES),
    };
  };
  const [a, b] = [side(today), side(proposed)];
  const input = {
    shared,
    results: { today: a.results, proposed: b.results },
    verdicts: { today: a.verdicts, proposed: b.verdicts },
    bills: { today: a.bill, proposed: b.bill },
    link: link ?? `https://sim.loadbeam.io/app/${encodeLink(shared)}`,
    date: new Date(2026, 11, 19),
  };
  return { input, page: buildReport(input) };
}

test("23: the report's totals are the cockpit's, and its lines add up", () => {
  const { input, page } = make("first");
  for (const side of ["today", "proposed"] as const) {
    const { total, lines } = input.bills[side];
    expect(page).toContain(
      `$${Math.round(total).toLocaleString("en")} a month`,
    );
    for (const line of lines) {
      const cents = line.total.toLocaleString("en", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });
      expect(page).toContain(`>$${cents}<`);
    }
  }
  expect(page).toContain("December 19, 2026");
  expect(page.match(/class="big"/g)).toHaveLength(2 + 2 * 7 + 3);
});

test("23: the report loads nothing, and runs only its copy button", () => {
  for (const { id } of EXAMPLES) {
    const { page } = make(id);
    // One script, allowed by its hash and nothing else.
    expect(page.match(/<script/gi)).toHaveLength(1);
    expect(page).toContain(`<script>${COPY_SCRIPT}</script>`);
    expect(page).toContain(`script-src '${COPY_SCRIPT_HASH}'`);
    expect(page).not.toMatch(/<iframe|<img|<link|@import|javascript:/i);
    expect(page).not.toMatch(/\son\w+=/i);
    // Addresses appear only where a reader can choose to follow them.
    const loads = page.match(
      /(?:src|url)\s*[=(]\s*["']?(?!data:|#)[^"')\s]+/gi,
    );
    expect(loads).toBeNull();
    expect(page).toContain("default-src 'none'");
    expect(page).not.toMatch(/undefined|NaN|\[object/);
  }
});

test("the report words every outcome as the cockpit does", () => {
  const { page } = make("first");
  expect(page).toContain("Did not recover");
  expect(page).not.toContain("Never");
  // Reasons differ by name and by pattern.
  for (const name of ["timed out", "connection refused"]) {
    expect(page).toContain(`</svg>${name}</span>`);
  }
  expect(page).toContain('fill="url(#refused)"');
});

test("23: HTML in text appears as text", () => {
  const { page } = make("first", 'https://x/"><img src=x onerror=alert(1)>');
  expect(page).not.toContain("<img");
  expect(escapeHtml(`<a href="x">'&`)).toBe(
    "&#60;a href=&#34;x&#34;&#62;&#39;&#38;",
  );
  const pen = new SvgPen();
  pen.fillText("<script>", 0, 0);
  expect(String(pen)).not.toContain("<script>");
});

test("the changes read as a diff, and equal stacks say so", () => {
  const { input, page } = make("slow");
  expect(page).toContain("<del>- Algorithm  Round robin</del>");
  expect(page).toContain("<ins>+ Algorithm  Least outstanding</ins>");
  const { shared } = input;
  const same = { ...input, shared: { ...shared, proposed: shared.today } };
  expect(buildReport(same)).toContain("Nothing. Both stacks are the same.");
});

test("the report covers only what was tested, and says what was not", () => {
  const { input, page } = make("first");
  expect(page).toContain("Every failure, both stacks");
  expect(page).not.toContain("Not tested");
  const some = { ...input.shared, tests: ["zone", "region"] };
  const part = buildReport({ ...input, shared: some });
  expect(part).toContain("Failures tested, both stacks");
  expect(part).toContain("simulated through 2 failures");
  expect(part).toContain("Not tested: One target crashes, One target slows");
  expect(part.match(/class="big"/g)).toHaveLength(2 + 2 * 2 + 3);
  // Certificates were not tested, so the key leaves that reason out.
  expect(part).not.toContain("</svg>certificate rejected</span>");
});

test("the copy button's hash is the hash of its script", () => {
  const hash = createHash("sha256")
    .update(COPY_SCRIPT, "utf8")
    .digest("base64");
  expect(COPY_SCRIPT_HASH).toBe(`sha256-${hash}`);
});

test("the report holds the Proposed stack as Terraform, as text", () => {
  const { page } = make("first", 'https://x/"><b>bold</b>');
  expect(page).toContain("<h2>Deploy Proposed</h2>");
  expect(page).toContain("resource &#34;aws_lb&#34; &#34;us_west_2&#34;");
  expect(page).not.toContain("<b>bold</b>");
});

test("a stack that cannot be exported says why in the report", () => {
  const { input } = make("first");
  // Only a hand-made link could hold this; the report must still hold up.
  const proposed = { ...input.shared.proposed, instanceType: "not a type" };
  const page = buildReport({ ...input, shared: { ...input.shared, proposed } });
  expect(page).toContain("This stack cannot be exported as Terraform.");
  expect(page).toContain("Unknown instance type.");
  expect(page).not.toMatch(/<script/i);
});
