import { judge } from "@loadbeam/cockpit/judge.ts";
import { buildReport } from "@loadbeam/cockpit/report/report.ts";
import { escapeHtml, SvgPen } from "@loadbeam/cockpit/report/svg-pen.ts";
import { bill } from "@loadbeam/engine/cost/bill.ts";
import { assess } from "@loadbeam/engine/engine/goal.ts";
import { simulate } from "@loadbeam/engine/engine/simulate.ts";
import { DEFAULT_LOAD, EXAMPLES } from "@loadbeam/engine/scenarios/examples.ts";
import {
  type Counted,
  FAILURES,
  ONE,
} from "@loadbeam/engine/scenarios/failures.ts";
import {
  buildScenario,
  buildStack,
  buildUsage,
  type Setup,
} from "@loadbeam/engine/scenarios/setup.ts";
import { encodeLink } from "@loadbeam/engine/scenarios/share.ts";
import { AWS_PRICES } from "@loadbeam/engine/vendors/aws-prices.ts";
import { expect, test } from "vitest";

const goal = { recovery: 60, availability: 0.999 };

function make(id: string, link?: string) {
  const example = EXAMPLES.find((one) => one.id === id);
  if (!example) throw new Error("missing example");
  const { today, proposed, failure } = example;
  const counts = { ...ONE, ...example.counts };
  const tests = FAILURES.map(({ id }) => id);
  const shared = {
    today,
    proposed,
    failure,
    tests,
    goal,
    own: null,
    load: DEFAULT_LOAD,
    counts,
  };
  const side = (setup: Setup) => {
    const on = buildStack(setup);
    const runs = FAILURES.map((preset) => {
      const count = preset.counted ? counts[preset.id as Counted] : 1;
      const failures = preset.build(on, count);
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
    version: "0.1.0",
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
  expect(page.match(/class="big"/g)).toHaveLength(2 + 2 * 6);
});

test("23: the report loads nothing and runs nothing", () => {
  for (const { id } of EXAMPLES) {
    const { page } = make(id);
    expect(page).not.toMatch(/<script|<iframe|<img|<link|@import|javascript:/i);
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
  expect(part).toContain("Not tested: 1 target crashes, 1 target slows down");
  expect(part.match(/class="big"/g)).toHaveLength(2 + 2 * 2);
  // Certificates were not tested, so the key leaves that reason out.
  expect(part).not.toContain("</svg>certificate rejected</span>");
});

test("each stack is measured against the SLO, and against other targets", () => {
  const { input, page } = make("most");
  expect(page.match(/class="slo[ "]/g)).toHaveLength(2);
  expect(page).toMatch(/Meets the SLO|Breaks the SLO/);
  expect(page).toContain("SLO 99.9% a month");
  const ladder = (html: string) =>
    html.slice(
      html.indexOf('class="ladder"'),
      html.indexOf("</table>", html.indexOf('class="ladder"')),
    );
  expect(ladder(page).match(/<tr/g)).toHaveLength(1 + 4);
  expect(ladder(page)).toContain("99.9%, your goal");
  expect(ladder(page)).toContain("43 min 48 s");
  // Each other target is judged as the cockpit would judge it.
  const result = input.results.proposed.target;
  if (!result) throw new Error("missing result");
  const at = judge(result, {
    load: input.shared.load,
    today: input.shared.today,
    goal: { ...input.shared.goal, availability: 0.99 },
  });
  const row = ladder(page)
    .split("<tr")
    .find((one) => one.includes(">99%<"));
  expect(row).toContain(
    at.budgetGoneAfter === null ? "used, holds" : "Gone after",
  );
});

test("both stacks share one clock, and the first difference is marked", () => {
  const { page } = make("most");
  expect(page).toContain('class="stages"');
  expect(page).toContain('class="events"');
  expect(page).toContain('class="pin"');
  expect(page).not.toContain("What Current did");
});

test("the worst failure is named above the list", () => {
  const { page } = make("first");
  expect(page).toMatch(/Worst of 6: [^<]+\.<\/strong>/);
  expect(page).toContain("misses the 60 s recovery goal in");
});

test("costs sit side by side, and gold marks only what changes", () => {
  const { input, page } = make("dns");
  const gap = input.bills.proposed.total - input.bills.today.total;
  expect(Math.abs(gap)).toBeGreaterThan(0.005);
  expect(page).toContain(gap > 0 ? "▲" : "▼");
  expect(page).toContain(`Proposed costs $`);
  expect(page).toContain('class="trade"');
  expect(page).toContain('class="num new"');
  const same = buildReport({
    ...input,
    shared: { ...input.shared, proposed: input.shared.today },
    bills: { today: input.bills.today, proposed: input.bills.today },
  });
  expect(same).toContain("Both stacks cost the same.");
  expect(same).not.toContain('class="trade"');
  expect(same).not.toMatch(/[▲▼]\s\$/);
});

test("the logo leads home, and the footer is the landing page's", () => {
  const { page } = make("first");
  expect(page).toContain('<a class="logo" href="https://sim.loadbeam.io/">');
  expect(page).toContain("Version 0.1.0");
  expect(page).toContain(
    "Product names belong to their owners. Loadbeam is not affiliated with any vendor it simulates.",
  );
});

test("the first routing change is the engine's, and shares never round up to all", () => {
  const { input, page } = make("most");
  const stages = page.slice(
    page.indexOf('class="stages"'),
    page.indexOf("</table>", page.indexOf('class="stages"')),
  );
  for (const side of ["today", "proposed"] as const) {
    const detected = input.results[side].most?.timeToDetection;
    if (detected === null || detected === undefined) continue;
    expect(stages).toContain(`+${Math.round(detected)}s`);
  }
  expect(page).not.toMatch(/during the failure<\/dt><dd>100%/);
  for (const side of ["today", "proposed"] as const) {
    const result = input.results[side].most;
    if (result && result.failed > 0) {
      expect(page).not.toMatch(/the only failure<\/dt><dd>100%/);
    }
  }
});

test("a count larger than a stack is explained under its failure", () => {
  const { input } = make("first");
  const counts = { target: 1, slow: 1, zone: 1, region: 3 };
  const page = buildReport({
    ...input,
    shared: { ...input.shared, counts },
  });
  expect(page).toContain("<h3>Lose 3 regions</h3>");
  expect(page).toMatch(/Current has 1 region: it loses it, a full outage\./);
});

test("a failure's note stays in its row, so every row is the failure, Current and Proposed", () => {
  const { input } = make("first");
  const counts = { target: 1, slow: 10, zone: 1, region: 3 };
  const page = buildReport({
    ...input,
    shared: { ...input.shared, counts },
  });
  const tests = page.slice(page.indexOf('<div class="tests">'));
  // The name and any note close their own cell before Current's cell opens.
  const rows = tests.match(
    /<div class="what"><h3>[^<]*<\/h3>(?:<p>[^<]*<\/p>)?<\/div><div class="(?:bad)?"><span class="who">Current<\/span>/g,
  );
  expect(rows).toHaveLength(FAILURES.length);
  expect(tests).toMatch(
    /<p>Current has \d+ targets?: [^<]*slow[^<]*<\/p><\/div>/,
  );
});
