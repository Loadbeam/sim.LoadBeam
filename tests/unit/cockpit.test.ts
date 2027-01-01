import { LAST } from "@loadbeam/cockpit/draw-track.ts";
import { display, field, SECTIONS, tuning } from "@loadbeam/cockpit/fields.ts";
import {
  INITIAL,
  ownOnScreen,
  reduce,
  type State,
  testsAll,
} from "@loadbeam/cockpit/state.ts";
import { clientsAt, ratesAt, trafficAt } from "@loadbeam/cockpit/traffic.ts";
import {
  clock,
  finding,
  outcome,
  reasons,
  stories,
} from "@loadbeam/cockpit/words.ts";
import { assess } from "@loadbeam/engine/engine/goal.ts";
import { simulate } from "@loadbeam/engine/engine/simulate.ts";
import {
  DEFAULT_LOAD,
  EXAMPLES,
  FIRST_LOAD,
} from "@loadbeam/engine/scenarios/examples.ts";
import { FAILURES } from "@loadbeam/engine/scenarios/failures.ts";
import { DEFAULT_SETUP, type Setup } from "@loadbeam/engine/scenarios/setup.ts";
import { GLOBAL_ACCELERATOR_DEFAULTS } from "@loadbeam/engine/vendors/aws-global-accelerator.ts";
import { ROUTE53_DEFAULTS } from "@loadbeam/engine/vendors/aws-route53.ts";
import { expect, test, vi } from "vitest";
import { Playback } from "../../apps/sim/src/playback.ts";
import { keysFor } from "../../apps/sim/src/use-results.ts";
import { CRASH, region, scenario, stack } from "./fixtures.ts";

/** The fixtures send 300 requests a second, peak or not. */
const NORMAL = 300;

const TWO = [region("us-east-1", 5, 5), region("us-west-2", 5, 5)];
const LOSS = { kind: "regionLoss", region: 0, at: 60 } as const;
const GOAL = { recovery: 60, availability: 0.999 };

test("the panel has every setting exactly once", () => {
  const keys = SECTIONS.flatMap((section) => section.keys);
  expect(keys.toSorted()).toEqual(Object.keys(DEFAULT_SETUP).toSorted());
});

test("every example value is one the panel can show", () => {
  for (const { today, proposed } of EXAMPLES) {
    for (const setup of [today, proposed]) {
      for (const key of Object.keys(setup) as (keyof Setup)[]) {
        const one = field(key);
        if (one.applies && !one.applies(setup)) continue;
        const values = one.options?.(setup).map((option) => option.value);
        if (values) expect(values, key).toContain(setup[key]);
        else expect(one.range ?? one.format, key).toBeDefined();
      }
    }
  }
});

test("every failure offers settings that apply to the stack", () => {
  for (const { id } of FAILURES) {
    expect(tuning(id, DEFAULT_SETUP).length, id).toBeGreaterThan(0);
  }
  const keys = tuning("region", DEFAULT_SETUP).map(({ key }) => key);
  expect(keys).not.toContain("ttl");
  expect(display(field("interval"), DEFAULT_SETUP)).toBe("30 s");
  expect(display(field("crossZone"), DEFAULT_SETUP)).toBe("On");
});

/** These tests start with one simulation ticked, as the first example has. */
const ONE: State = { ...INITIAL, ticked: ["region"], failure: "region" };
const after = (...actions: Parameters<typeof reduce>[1][]): State =>
  actions.reduce(reduce, ONE);

test("a fresh page tests every built-in simulation, and Custom runs alone", () => {
  const ids = FAILURES.map(({ id }) => id);
  expect(INITIAL.ticked).toEqual(ids);
  expect(INITIAL.failure).toBe("target");
  const custom = reduce(INITIAL, { do: "tick", failure: "own" });
  expect(custom.ticked).toEqual(["own"]);
  expect(custom.failure).toBe("own");
  const back = reduce(custom, { do: "tick", failure: "slow" });
  expect(back.ticked).toEqual(["slow"]);
  expect(reduce(custom, { do: "tickAll" }).ticked).toEqual(ids);
  expect(reduce(INITIAL, { do: "tickAll" }).ticked).toEqual([]);
});

const set = (interval: number) =>
  ({ do: "proposed", part: { interval } }) as const;
const drag = (interval: number) =>
  ({ do: "drag", part: { interval } }) as const;
const RUN = { do: "run" } as const;
const END = { do: "end" } as const;
const tick = (failure: string) => ({ do: "tick", failure }) as const;

test("a change to one stack never touches the other", () => {
  const keys = Object.keys(DEFAULT_SETUP) as (keyof Setup)[];
  const other = { ...DEFAULT_SETUP, ...EXAMPLES[0]?.proposed };
  for (const key of keys) {
    const part = { [key]: other[key] };
    expect(after({ do: "today", part }).plan.proposed).toBe(
      INITIAL.plan.proposed,
    );
    expect(after({ do: "proposed", part }).plan.today).toBe(INITIAL.plan.today);
  }
  const regions = [{ id: "us-east-1" as const, zones: 1 }];
  const fewer = after({ do: "today", part: { regions } }).plan;
  expect(fewer.today.regions).toEqual(regions);
  expect(fewer.proposed.regions).toEqual(INITIAL.plan.proposed.regions);
});

test("only a run adds an attempt, named after what changed", () => {
  expect(after(set(20)).attempts).toEqual([]);
  const tuned = after(RUN, drag(25), drag(20), { do: "drop" });
  expect(tuned.attempts).toHaveLength(1);
  expect(tuned.dragFrom).toBeNull();
  const state = [
    RUN,
    set(10),
    { do: "goal", goal: { recovery: 45, availability: 0.999 } } as const,
    RUN,
    { do: "copyCurrent" } as const,
    RUN,
    { do: "example", id: "slow" } as const,
    RUN,
  ].reduce(reduce, tuned);
  expect(state.attempts.map(({ label }) => label)).toEqual([
    "First run",
    "Check interval 20 s",
    "Check interval 10 s and 1 more",
    expect.stringMatching(/^Regions us-east-1, 2 zones and \d more$/),
    "A slow target and the algorithm",
  ]);
});

test("a change keeps the last run on screen until the next run", () => {
  const ended = after(RUN, END);
  expect(ended).toMatchObject({ ran: true, current: 1 });
  expect(ended.shown?.done).toEqual(["region"]);
  const { load, goal } = INITIAL.plan;
  const changes: Parameters<typeof reduce>[1][] = [
    set(10),
    drag(10),
    { do: "today", part: { interval: 10 } },
    { do: "load", load: { ...load, peak: 2 } },
    { do: "goal", goal: { ...goal, recovery: 45 } },
    { do: "copyCurrent" },
    { do: "example", id: "slow" },
  ];
  for (const action of changes) {
    const state = reduce(ended, action);
    expect(state).toMatchObject({ ran: false, current: 1 });
    expect(state.shown).toEqual(ended.shown);
    // Another failure is only what to run next.
    const only = [...state.ticked, "zone"].map(tick).reduce(reduce, state);
    expect(only.shown).toEqual(ended.shown);
    const next = reduce(only, RUN);
    expect(next.ran).toBe(true);
    expect(next.shown).toEqual({
      cut: null,
      plan: state.plan,
      failure: "zone",
      run: 2,
      replay: 0,
      done: [],
    });
  }
  expect([set(10), set(30)].reduce(reduce, ended)).toEqual(ended);
  // The same value again is not a change, and neither is another failure.
  expect(reduce(ended, set(30)).ran).toBe(true);
  expect(reduce(ended, tick("zone"))).toMatchObject({
    ran: true,
    shown: ended.shown,
  });
});

test("ticked failures play in turn, and each one ends on its own", () => {
  const two = after(tick("zone"), tick("target"));
  expect(two.ticked).toEqual(["target", "zone", "region"]);
  // From the top of the list down.
  const start = reduce(two, RUN);
  expect(start.shown).toMatchObject({ failure: "target", done: [] });
  expect([END, END].reduce(reduce, start).shown).toMatchObject({
    failure: "region",
    done: ["target", "zone"],
  });

  const other = [tick("region"), tick("region"), RUN].reduce(reduce, two);
  const second = reduce(other, END);
  expect(second.shown).toMatchObject({ failure: "zone", done: ["target"] });
  expect(second.attempts[0]?.tested).toEqual(["target"]);

  // Looking back at a finished one waits there, until Run carries on.
  const back = reduce(second, { do: "watch", failure: "target" });
  expect(back.shown?.failure).toBe("target");
  expect(reduce(back, END)).toBe(back);
  // Choosing it again plays it again.
  const again = reduce(back, { do: "watch", failure: "target" });
  expect(again.shown?.replay).toBe(2);
  expect(reduce(back, RUN).shown?.failure).toBe("zone");
  // One without a result cannot be looked at.
  expect(reduce(second, { do: "watch", failure: "region" })).toBe(second);

  const all = [END, END].reduce(reduce, second);
  expect(all.shown?.done).toEqual(["target", "zone", "region"]);
  expect(all.attempts).toHaveLength(1);
  expect(reduce(all, RUN)).toBe(all);
  // Ticking one more adds it to the same attempt.
  const more = [tick("surge"), RUN, END].reduce(reduce, all);
  expect(more.attempts).toHaveLength(1);
  expect(more.attempts[0]?.tested).toHaveLength(4);
  expect(more.shown?.run).toBe(1);
});

test("the tick boxes choose what runs", () => {
  const everything = after({ do: "tickAll" });
  expect(everything.ticked).toEqual(FAILURES.map(({ id }) => id));
  expect(everything.failure).toBe("target");
  expect(reduce(everything, { do: "tickAll" }).ticked).toEqual([]);
  const none = after(tick("region"));
  expect(none.ticked).toEqual([]);
  expect(reduce(none, RUN)).toBe(none);
  expect(after(tick("region"), tick("slow"))).toMatchObject({
    ticked: ["slow"],
    failure: "slow",
  });
});

test("a drag leaves behind only where it ended", () => {
  const state = after(RUN, drag(5), drag(20), { do: "drop" });
  expect(state.plan.proposed).toMatchObject({ interval: 20, timeout: 5 });
  const back = after(RUN, drag(20), drag(30), { do: "drop" }, RUN);
  expect(back.plan).toEqual(INITIAL.plan);
  expect(back.attempts).toHaveLength(1);
  expect(back.current).toBe(1);
});

test("the outline shows the run before this one", () => {
  const was = (state: State) => state.before?.proposed.interval;
  const three = after(RUN, set(20), RUN, set(15), set(10), RUN);
  expect(was(three)).toBe(20);
  const back = reduce(three, { do: "restore", id: 1 });
  expect(was(back)).toBe(10);
  expect(was([set(5), RUN].reduce(reduce, back))).toBe(30);
});

test("going back to an attempt shows all of it, without a copy", () => {
  const run = after(RUN, END, set(10), RUN);
  const back = reduce(run, { do: "restore", id: 1 });
  expect(back.plan).toEqual(INITIAL.plan);
  expect(back).toMatchObject({ current: 1, ran: true });
  expect(back.shown?.done).toEqual(["region"]);
  const again = [set(10), RUN].reduce(reduce, back);
  expect(again.attempts).toHaveLength(2);
  expect(again.current).toBe(2);
});

test("the clock reveals a run only as far as it has played", () => {
  const clock = new Playback();
  clock.seek(100);
  expect(clock).toMatchObject({ time: -30, reached: -30, finished: false });
  vi.stubGlobal("requestAnimationFrame", () => 0);
  vi.stubGlobal("cancelAnimationFrame", () => {});
  clock.begin(false);
  clock.seek(100);
  clock.seek(20);
  expect(clock).toMatchObject({ time: 20, reached: 100, finished: false });
  clock.skip();
  expect(clock).toMatchObject({ reached: LAST, finished: true });
  clock.reset();
  expect(clock).toMatchObject({ reached: -30, finished: false });
  clock.begin(true);
  expect(clock.finished).toBe(true);
  vi.unstubAllGlobals();
});

test("Skip pressed while a result is worked out skips once the run can", () => {
  vi.stubGlobal("requestAnimationFrame", () => 0);
  vi.stubGlobal("cancelAnimationFrame", () => {});
  // The next failure's results have not all arrived, so no run has begun.
  const waiting = new Playback();
  waiting.skip();
  expect(waiting.finished).toBe(false);
  waiting.begin(false);
  expect(waiting).toMatchObject({
    reached: LAST,
    finished: true,
    playing: false,
  });
  // Something broke mid-run, and what follows is being worked out.
  const held = new Playback();
  held.begin(false);
  held.cut(40);
  held.skip();
  expect(held).toMatchObject({ reached: 40, finished: false });
  held.release(false);
  expect(held).toMatchObject({ reached: LAST, finished: true, playing: false });
  // Reset forgets it, so the next run plays.
  const reset = new Playback();
  reset.skip();
  reset.reset();
  reset.begin(false);
  expect(reset).toMatchObject({ finished: false, playing: true });
  vi.unstubAllGlobals();
});

// Failover routing sends all 300 requests/s to one region.
const RATES = [200, 100];
test("traffic is what clients send, whatever the sample", () => {
  const on = stack({}, { global: ROUTE53_DEFAULTS, regions: TWO });
  const given = scenario({ failures: [LOSS] });
  for (const limit of [300_000, 30_000]) {
    const result = simulate(given, on, limit);
    const before = trafficAt(result, on, 50, RATES);
    expect(before.total.sent).toBeCloseTo(300, 6);
    expect(before.toRegion[0]?.[0]?.sent).toBeCloseTo(200, 6);
    expect(before.toRegion[0]?.[1]?.sent).toBe(0);
    const served = before.toTarget[0]?.flat() ?? [];
    expect(served).toHaveLength(10);
    const all = served.reduce((sum, { sent }) => sum + sent, 0);
    expect(all).toBeCloseTo(300, 6);
    // In a dead region requests stop at the load balancer.
    const during = trafficAt(result, on, 70, RATES);
    expect(during.total.failed).toBeCloseTo(300, 6);
    const none = { sent: 0, failed: 0 };
    expect(during.toTarget[0]?.flat()).toEqual(Array(10).fill(none));
    const end = trafficAt(result, on, 9999, RATES);
    expect(end.toRegion[0]?.[0]?.sent).toBe(0);
    expect(end.total.failed).toBe(0);
  }
});

test("ribbons hold still until something happens, then change at once", () => {
  const on = stack({}, { global: GLOBAL_ACCELERATOR_DEFAULTS, regions: TWO });
  const result = simulate(scenario({ failures: [LOSS] }), on);
  const left = result.events.find(({ kind }) => kind === "endpointUnhealthy");
  const moved = left?.at ?? 0;
  const widths = (time: number) => {
    const { toRegion, toTarget } = trafficAt(result, on, time, RATES);
    return [...toRegion.flat(), ...toTarget.flat(2)].flatMap(
      ({ sent, failed }) => [sent, failed],
    );
  };
  // The most any ribbon moves between two frames, as a share of all traffic.
  const jump = (time: number) => {
    const next = widths(time + 0.05);
    return (
      Math.max(...widths(time).map((w, i) => Math.abs(w - (next[i] ?? 0)))) /
      300
    );
  };
  for (let time = 5; time < 300; time += 0.05) {
    const real = [60, moved].some((at) => time < at && time + 0.05 >= at);
    if (!real) expect(jump(time), `${time}`).toBeLessThan(0.002);
  }
  expect(jump(59.97)).toBeGreaterThan(0.5);
  expect(jump(moved - 0.01)).toBeGreaterThan(0.5);
});

test("a target that fails keeps its failures to itself", () => {
  const on = stack();
  const result = simulate(scenario(), on);
  const all = trafficAt(result, on, 66, RATES).toTarget.flat(2);
  const failing = all.filter(({ failed }) => failed > 0);
  expect(failing).toHaveLength(1);
  expect(failing[0]?.failed).toBeCloseTo(failing[0]?.sent ?? 0, 6);
  const [first, ...rest] = all.filter(({ failed }) => failed === 0);
  for (const one of rest) expect(one.sent).toBeCloseTo(first?.sent ?? 0, 0);
});

test("removing a target shows at once, and nothing fails early", () => {
  const on = stack();
  const result = simulate(scenario(), on);
  const [first] = result.events.filter(({ kind }) => kind === "targetRemoved");
  const removed = first?.at ?? 0;
  expect(removed).toBeGreaterThan(80);
  const failed = (time: number) =>
    trafficAt(result, on, time, RATES).total.failed;
  for (const time of [50, 57, 59.9]) expect(failed(time)).toBe(0);
  expect(failed(60.1)).toBeGreaterThan(0);
  // Only seconds from the same side of the removal count.
  const before = [1, 2, 3, 4].map((ago) => failed(removed - ago));
  const usual = failed(75);
  for (const share of before) {
    expect(share / usual).toBeGreaterThan(0.7);
  }
});

test("a fresh page's customers are worldwide", () => {
  expect(INITIAL.plan.load).toEqual({ ...DEFAULT_LOAD, split: "worldwide" });
  expect(FIRST_LOAD).toEqual(INITIAL.plan.load);
});

test("a surge doubles what clients send", () => {
  const load = DEFAULT_LOAD;
  expect(ratesAt(load, "surge", 59)).toEqual([650, 325, 325]);
  expect(ratesAt(load, "surge", 60)).toEqual([1300, 650, 650]);
  expect(ratesAt(load, "region", 60)).toEqual([650, 325, 325]);
  const sum = (failure: string, time: number, peak = load.peak) =>
    clientsAt({ ...load, peak }, failure, time)[0]?.sum;
  expect(sum("surge", 60)).toBe("500 × 1.3 peak × 2 surge");
  expect(sum("surge", 59)).toBe("500 × 1.3 peak");
  expect(sum("region", 60, 1)).toBe("");
});

test("the words come from the results", () => {
  const given = scenario({ failures: [LOSS] });
  const on = stack({}, { global: ROUTE53_DEFAULTS, regions: TWO });
  const result = simulate(given, on);
  const seconds = Math.round(result.timeToRecovery ?? 0);
  expect(outcome(result)).toBe(`Recovers in ${seconds} s`);
  const verdict = assess(result, given, GOAL, NORMAL);
  expect(finding("Proposed", result, verdict, 60)).toBe(
    `Proposed recovers in ${seconds} s, ${seconds - 60} s over the goal.`,
  );
  expect(finding("Proposed", result, verdict, seconds)).toContain("right on");
  expect(reasons(result)).toBe("Every failed request: timed out.");

  const alone = simulate(given, stack());
  expect(outcome(alone)).toBe("Did not recover");
  // 0.1% of a 730 h month is 2,628 s, or 44 min.
  expect(
    finding("Current", alone, assess(alone, given, GOAL, NORMAL), 60),
  ).toMatch(
    /^Current does not recover\. The month’s error budget is gone after 4[34] min\.$/,
  );
  const expired = scenario({
    failures: [{ kind: "certificateExpiry", at: 60 }],
  });
  const safe = simulate(expired, stack());
  expect(outcome(safe)).toBe("Can’t happen");
  expect(clock(-12.2)).toBe("−13s");
  expect(clock(4.9)).toBe("+4s");
});

test("the story names the cause, the setting and its value", () => {
  const on = stack({}, { global: ROUTE53_DEFAULTS, regions: TWO });
  const lost = stories(simulate(scenario({ failures: [LOSS] }), on), on);
  expect(lost.at(-1)).toMatchObject({
    text: "Route 53 stops sending clients to us-east-1",
    because: "FailureThreshold 3",
  });
  // Two load balancer nodes remove the same target seconds apart.
  const crashed = stories(simulate(scenario(), stack()), stack());
  expect(crashed).toHaveLength(1);
  expect(crashed[0]).toMatchObject({
    text: "1 target removed in us-east-1",
    because: "UnhealthyThresholdCount 2",
  });
  expect(crashed[0]?.at).toBeGreaterThan(30);
  const zone = scenario({
    failures: [{ kind: "zoneLoss", region: 1, zone: 1, at: 60 }],
  });
  const texts = stories(simulate(zone, on), on).map(({ text }) => text);
  expect(texts).toContain("us-west-2b leaves DNS");
  expect(CRASH.at).toBe(60);
});

test("the diagram breaks as many places as the engine does", () => {
  const plan = {
    ...INITIAL.plan,
    proposed: {
      ...INITIAL.plan.proposed,
      regions: [
        { id: "us-east-1" as const, zones: 2 },
        { id: "eu-west-1" as const, zones: 2 },
      ],
    },
    counts: { target: 3, slow: 1, zone: 3, region: 2 },
  };
  const places = (failure: string) =>
    ownOnScreen(failure, plan, "proposed").breaks.map(
      ({ region: id, zone }) => `${id} ${zone}`,
    );
  expect(places("zone")).toEqual(["us-east-1 0", "us-east-1 1", "eu-west-1 0"]);
  expect(places("region")).toEqual(["us-east-1 null", "eu-west-1 null"]);
  expect(ownOnScreen("target", plan)).toMatchObject({
    base: "target",
    count: 3,
  });
  expect(ownOnScreen("slow", plan)).not.toHaveProperty("count");
});

test("a count comes down to all that the larger stack has", () => {
  const counted = after({ do: "count", failure: "region", count: 9 });
  const most = Math.max(
    INITIAL.plan.today.regions.length,
    INITIAL.plan.proposed.regions.length,
  );
  expect(counted.plan.counts.region).toBe(most);
  // A stack that shrinks takes the count down with it.
  const two = counted.plan.proposed.regions.length;
  const shrunk = reduce(counted, {
    do: "proposed",
    part: { regions: counted.plan.proposed.regions.slice(0, 1) },
  });
  expect(two).toBe(2);
  expect(shrunk.plan.counts.region).toBe(1);
});

test("another count asks for a new result, for that failure only", () => {
  const plan = INITIAL.plan;
  const other = { ...plan, counts: { ...plan.counts, region: 2 } };
  expect(keysFor(plan, "proposed").region).not.toBe(
    keysFor(other, "proposed").region,
  );
  expect(keysFor(plan, "proposed").target).toBe(
    keysFor(other, "proposed").target,
  );
});

test("a held result stays on screen until the run moves on", () => {
  const two = after({ do: "tick", failure: "target" }, { do: "run" });
  const first = two.failure;
  const held = reduce(two, { do: "end", hold: true });
  expect(held.failure).toBe(first);
  expect(held.shown?.done).toContain(first);
  // Moving on from another failure, such as one watched since, does nothing.
  expect(reduce(held, { do: "next", from: "zone" })).toBe(held);
  const moved = reduce(held, { do: "next", from: first });
  expect(moved.failure).not.toBe(first);
  expect(reduce(two, { do: "end" }).failure).not.toBe(first);
});

test("Test all is every built-in simulation, without Custom", () => {
  expect(testsAll(INITIAL.ticked)).toBe(true);
  expect(testsAll(after({ do: "tick", failure: "zone" }).ticked)).toBe(false);
});
