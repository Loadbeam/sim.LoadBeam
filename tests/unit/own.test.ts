import { INITIAL, reduce, type State } from "@loadbeam/cockpit/state.ts";
import { sequence, stories } from "@loadbeam/cockpit/words.ts";
import { longestRecovery } from "@loadbeam/engine/engine/measure.ts";
import { simulate } from "@loadbeam/engine/engine/simulate.ts";
import type { Result } from "@loadbeam/engine/engine/types.ts";
import { EXAMPLES } from "@loadbeam/engine/scenarios/examples.ts";
import { FAILURES } from "@loadbeam/engine/scenarios/failures.ts";
import {
  type Fault,
  failuresFor,
  faultAt,
  isPossible,
  MOST_BREAKS,
  NOTHING,
  OWN,
  type Own,
  ownFrom,
  ownOf,
  shift,
  shiftAt,
  strike,
  targetsOf,
} from "@loadbeam/engine/scenarios/own.ts";
import { buildStack, DEFAULT_SETUP } from "@loadbeam/engine/scenarios/setup.ts";
import { decodeLink, encodeLink } from "@loadbeam/engine/scenarios/share.ts";
import { GLOBAL_ACCELERATOR_DEFAULTS } from "@loadbeam/engine/vendors/aws-global-accelerator.ts";
import { expect, test } from "vitest";
import { region, scenario, stack } from "./fixtures.ts";

const MAINS = ["us-east-1", "us-west-2"];
const isDown = (own: Own, name: string, zone: number | null, time: number) =>
  faultAt(own, name, zone, time) === "out";
/** What a click on a region does, and it works for a zone too. */
const toggle = (own: Own, name: string, zone: number | null, time: number) =>
  strike(own, name, zone, isDown(own, name, zone, time) ? null : "out", time);
const TWO = stack(
  {},
  {
    regions: [region("us-east-1", 3, 3, 3), region("us-west-2", 3, 3)],
    global: GLOBAL_ACCELERATOR_DEFAULTS,
  },
);
const BOTH = { today: TWO, proposed: TWO };
const play = (own: Own, on = TWO) =>
  simulate(
    scenario({ duration: 360, failures: failuresFor(OWN, own, on) }),
    on,
    60_000,
  );

test("a click takes a place down and the next one brings it back", () => {
  const down = toggle(NOTHING, "us-east-1", 1, 80);
  expect(down.breaks).toEqual([
    { region: "us-east-1", zone: 1, what: "out", at: 80, until: null },
  ]);
  expect(isDown(down, "us-east-1", 1, 79)).toBe(false);
  expect(isDown(down, "us-east-1", 1, 80)).toBe(true);
  expect(isDown(down, "us-east-1", 0, 80)).toBe(false);
  const back = toggle(down, "us-east-1", 1, 120);
  expect(back.breaks).toEqual([
    { region: "us-east-1", zone: 1, what: "out", at: 80, until: 120 },
  ]);
  expect(isDown(back, "us-east-1", 1, 120)).toBe(false);
});

test("a region takes its zones with it", () => {
  const zone = toggle(NOTHING, "us-east-1", 1, 80);
  const all = toggle(zone, "us-east-1", null, 100);
  expect(all.breaks[0]?.until).toBe(100);
  expect(isDown(all, "us-east-1", 2, 101)).toBe(true);
  expect(toggle(all, "us-east-1", 2, 110)).toBe(all);
  expect(isDown(toggle(all, "us-east-1", null, 130), "us-east-1", 1, 130)).toBe(
    false,
  );
});

test("going back in time and clicking forgets what came after", () => {
  const later = toggle(
    toggle(NOTHING, "us-east-1", 0, 80),
    "us-west-2",
    null,
    200,
  );
  expect(toggle(later, "us-east-1", 1, 100).breaks.map(({ at }) => at)).toEqual(
    [80, 100],
  );
});

test("clicking twice in one moment changes nothing", () => {
  const down = toggle(NOTHING, "us-east-1", 1, 80);
  expect(toggle(down, "us-east-1", 1, 80.04).breaks).toEqual([]);
  const back = toggle(down, "us-east-1", 1, 100.09);
  expect(back.breaks[0]?.until).toBe(100);
  expect(toggle(back, "us-east-1", 1, 100.09)).toEqual(down);
  const region = toggle(down, "us-east-1", null, 100);
  expect(toggle(region, "us-east-1", null, 100.1)).toEqual(down);
  // What the screen hands back after subtracting and adding the start again.
  const shown = (region.breaks.at(-1)?.at ?? 0) - 60 + 60;
  expect(toggle(region, "us-east-1", null, shown)).toEqual(down);
});

test("a region or zone failure can be clicked back to life", () => {
  expect(isDown(ownFrom("region", ["us-east-1"]), "us-east-1", 2, 60)).toBe(
    true,
  );
  const back = toggle(ownFrom("region", ["us-east-1"]), "us-east-1", null, 100);
  const ended = play(back);
  const never = play(ownFrom("region", ["us-east-1"]));
  expect(ended.failed).toBeLessThan(never.failed);
});

test("whatever is clicked, the simulation can run it", () => {
  // A fixed shuffle, so that a failure here can be repeated.
  let dice = 7;
  const roll = (sides: number) => {
    dice = (dice * 48_271) % 2_147_483_647;
    return dice % sides;
  };
  const small = stack({}, { regions: [region("us-east-1", 2, 2)] });
  for (const id of ["target", "slow", "surge", "certificate", "zone"]) {
    for (let run = 0; run < 3; run++) {
      let own = ownFrom(id, ["us-east-1"]);
      let time = 60;
      for (let click = 0; click < 30; click++) {
        time = Math.max(60, Math.min(359, time + roll(30) / 2 - 2));
        own = toggle(
          own,
          MAINS[roll(2)] ?? "",
          [null, 0, 1, 2][roll(4)] ?? null,
          time,
        );
        expect(isPossible(own)).toBe(true);
      }
      expect(own.breaks.length).toBeLessThanOrEqual(MOST_BREAKS);
      for (const on of [TWO, small]) expect(() => play(own, on)).not.toThrow();
    }
  }
});

const failedBefore = (result: Result, second: number) =>
  Object.values(result.failedPerStep).map((steps) =>
    Array.from(steps.slice(0, second)),
  );

test.each(FAILURES.map(({ id }) => id))(
  "breaking something later does not change what %s already did",
  (id) => {
    const base = ownFrom(id, ["us-east-1"]);
    const before = simulate(
      scenario({ duration: 360, failures: failuresFor(id, null, TWO) }),
      TWO,
      60_000,
    );
    const after = play(toggle(base, "us-west-2", 1, 150));
    // A request still open at the break can fail, and counts when it was sent.
    expect(failedBefore(after, 115)).toEqual(failedBefore(before, 115));
    expect(after.events.filter(({ at }) => at < 150)).toEqual(
      before.events.filter(({ at }) => at < 150),
    );
  },
);

test("an outage reaches a place by name, and no stack that runs elsewhere", () => {
  const own = toggle(NOTHING, "us-west-2", null, 60);
  const here = stack({}, { regions: [region("us-west-2", 3, 3)] });
  const elsewhere = stack({}, { regions: [region("us-east-1", 3, 3)] });
  // It is the second region of one stack and the only region of the other.
  expect(failuresFor(OWN, own, TWO)).toMatchObject([{ region: 1 }]);
  expect(failuresFor(OWN, own, here)).toMatchObject([{ region: 0 }]);
  const result = play(own, elsewhere);
  expect(result.failed).toBe(0);
  expect(result.timeToRecovery).toBe(0);
  expect(stories(result, elsewhere, own)).toEqual([]);
  // A zone that only a bigger stack has.
  const third = toggle(NOTHING, "us-east-1", 2, 60);
  expect(play(third, elsewhere).failed).toBe(0);
  expect(play(third).failed).toBeGreaterThan(0);
});

test("stacks in different regions each lose their own main region", () => {
  const own = ownFrom("region", MAINS);
  expect(own.breaks.map(({ region: name }) => name)).toEqual(MAINS);
  expect(isDown(toggle(own, "us-east-1", null, 90), "us-west-2", 0, 90)).toBe(
    true,
  );
  expect(ownFrom("zone", ["us-east-1", "us-east-1"]).breaks).toHaveLength(1);
});

test("recovery is the longest of several outages", () => {
  const once = play(toggle(NOTHING, "us-east-1", 0, 60)).timeToRecovery;
  const twice = play(
    toggle(toggle(NOTHING, "us-east-1", 0, 60), "us-west-2", 1, 200),
  );
  expect(twice.startsAt).toEqual([60, 200]);
  expect(twice.timeToRecovery).not.toBeNull();
  expect(twice.timeToRecovery).toBeGreaterThanOrEqual(once ?? 0);
  expect(twice.timeToRecovery).toBeLessThan(140);
});

test("the events say what was broken", () => {
  const own = toggle(toggle(NOTHING, "us-east-1", 1, 70), "us-east-1", 1, 90);
  const texts = stories(play(own), TWO, own).map(({ at, text }) => [at, text]);
  expect(texts).toContainEqual([10, "us-east-1b goes down"]);
  expect(texts).toContainEqual([30, "us-east-1b comes back"]);
});

const after = (...actions: Parameters<typeof reduce>[1][]): State =>
  actions.reduce(reduce, INITIAL);
const RUN = { do: "run" } as const;
const END = { do: "end" } as const;
const click = (
  time: number | null,
  zone: number | null = 0,
  at = "us-east-1",
  what: Fault | null = "out",
) => ({ do: "break", region: at, zone, what, time }) as const;

const CUSTOM = { do: "tick", failure: OWN } as const;
/** Custom alone, with the example's failure unticked. */
const ALONE = [{ do: "tick", failure: "region" }, CUSTOM] as const;

test("only Custom can be clicked, and it plays alone", () => {
  expect(after(click(null))).toEqual(INITIAL);
  const ready = after(CUSTOM, click(null));
  expect(ready.ran).toBe(false);
  expect(ready.ticked).toEqual([OWN]);
  expect(reduce(ready, RUN).shown?.failure).toBe(OWN);
  const undone = reduce(ready, click(null, 0, "us-east-1", null));
  expect(undone.plan).toEqual(INITIAL.plan);
  // Custom stays ticked, with nothing broken yet.
  expect(undone.ticked).toEqual([OWN]);
  // While a built-in simulation plays, clicks change nothing.
  const playing = after(RUN);
  expect(playing.shown?.failure).toBe("target");
  expect(reduce(playing, click(40, 1))).toBe(playing);
});
test("during a run, a click carries on the same attempt from there", () => {
  const state = after(...ALONE, RUN, click(40, 1, "us-west-2"));
  expect(state.ran).toBe(true);
  expect(state.shown?.cut).toBe(40);
  expect(state.shown?.plan).toBe(state.plan);
  expect(state.attempts).toHaveLength(1);
  expect(state.attempts[0]?.plan).toBe(state.plan);
  expect(state.ticked).toEqual([OWN]);
  expect(state.plan.own?.breaks.map(({ at }) => at)).toEqual([100]);
  const done = reduce(state, END);
  expect(done.shown?.done).toEqual([OWN]);
  expect(done.attempts[0]?.tested).toEqual([OWN]);
});
test("after a run, a click keeps only what was down from the start", () => {
  const state = after(
    ...ALONE,
    click(null, null),
    RUN,
    click(40, 1, "us-west-2"),
    END,
    click(null, 0, "us-west-2"),
  );
  expect(state.ran).toBe(false);
  expect(state.plan.own?.breaks).toEqual([
    { region: "us-east-1", zone: null, what: "out", at: 60, until: null },
    { region: "us-west-2", zone: 0, what: "out", at: 60, until: null },
  ]);
  const second = reduce(reduce(state, RUN), END);
  expect(second.attempts).toHaveLength(2);
  const back = reduce(second, { do: "restore", id: 1 });
  expect(back.plan.own?.breaks).toHaveLength(2);
  expect(back.shown?.failure).toBe(OWN);
});
test("an example or an attempt without breaks has none to test", () => {
  const broken = after(RUN, END, click(null), RUN, END);
  const back = reduce(broken, { do: "restore", id: 1 });
  expect(back.plan.own).toBeNull();
  expect(back.ticked).not.toContain(OWN);
  const [, other] = EXAMPLES;
  const loaded = reduce(broken, { do: "example", id: other?.id ?? "" });
  expect(loaded.plan.own).toBeNull();
  expect(loaded.ticked).not.toContain(OWN);
});

test("every zone the form can make can be broken", () => {
  const on = buildStack({
    ...DEFAULT_SETUP,
    regions: [{ id: "us-east-1", zones: 3 }],
  });
  for (let zone = 0; zone < 3; zone++) {
    expect(
      failuresFor(OWN, toggle(NOTHING, "us-east-1", zone, 60), on),
    ).toHaveLength(1);
  }
});

test("loading the example on screen again drops what was broken", () => {
  const [example] = EXAMPLES;
  const state = after(CUSTOM, click(null), RUN, END, {
    do: "example",
    id: example?.id ?? "",
  });
  expect(state.plan.own).toBeNull();
  // The example teaches one simulation, so that one is ticked.
  expect(state.ticked).toEqual(["region"]);
});

test("a break with a result is kept when something else breaks", () => {
  const first = after(...ALONE, RUN, click(40, null), END);
  expect(first.shown?.failure).toBe(OWN);
  const second = reduce(first, click(50, 1, "us-west-2"));
  expect(second.attempts).toHaveLength(2);
  expect(second.attempts[0]).toEqual(first.attempts[0]);
  expect(second.current).toBe(second.attempts[1]?.id);
  expect(second.attempts[1]?.tested).toEqual([]);
});

test("reset keeps only the stacks", () => {
  const stacks = { do: "proposed", part: { targetsPerZone: 7 } } as const;
  const busy = after(stacks, ...ALONE, RUN, click(40, 1), END);
  const fresh = reduce(busy, { do: "reset" });
  expect(fresh).toEqual({
    ...INITIAL,
    plan: { ...busy.plan, own: null },
  });
  expect(fresh.plan.proposed.targetsPerZone).toBe(7);
  // Every built-in simulation is ticked again, and Custom can be instead.
  expect(reduce(reduce(fresh, CUSTOM), RUN).shown?.failure).toBe(OWN);
});

test("Custom with nothing broken runs as normal traffic", () => {
  const result = play(NOTHING);
  expect(result.failed).toBe(0);
});
const NLB = stack(
  { type: "NLB", algorithm: "flow_hash", crossZone: false },
  { regions: [region("us-east-1", 3, 3)] },
);
const dns = (own: Own) =>
  play(own, NLB)
    .events.filter(({ kind }) => kind.startsWith("record"))
    .map(({ kind, at }) => [kind, Math.floor(at)]);

test("a zone is back in DNS once its region is", () => {
  const zone = toggle(NOTHING, "us-east-1", 0, 60);
  const all = toggle(
    toggle(zone, "us-east-1", null, 100),
    "us-east-1",
    null,
    160,
  );
  // Its targets still have to pass their health checks first.
  expect(dns(all)).toEqual([
    ["recordWithdrawn", 90],
    ["recordRestored", 297],
  ]);
});

test("a zone that fails twice leaves DNS after the second failure", () => {
  const twice = [60, 80, 85].reduce(
    (own, time) => toggle(own, "us-east-1", 0, time),
    NOTHING,
  );
  expect(dns(twice)).toEqual([["recordWithdrawn", 115]]);
});

test("a failure that does no harm has nothing to recover from", () => {
  const sent = Array.from({ length: 360 }, () => 100);
  const errors = (from: number, to: number) =>
    sent.map((_, step) => (step >= from && step < to ? 50 : 0));
  // It starts too late to prove anything, but nothing fails either.
  expect(longestRecovery(sent, errors(60, 100), [60, 340])).toBe(40);
  // The first does no harm, so the second counts from its own start.
  expect(longestRecovery(sent, errors(80, 100), [60, 80])).toBe(20);
  // The first is not over when the second starts.
  expect(longestRecovery(sent, errors(60, 100), [60, 80])).toBe(40);
  expect(longestRecovery(sent, errors(340, 360), [60, 340])).toBeNull();
});

test("what was broken reads as one line, with the failure under it", () => {
  const own = toggle(ownFrom("target", ["us-east-1"]), "us-east-1", 1, 100);
  expect(sequence(own, BOTH)).toBe(
    "+0s 1 target crashes, +40s us-east-1b goes down",
  );
});

const faults = (own: Own, time: number) =>
  ["us-east-1", "us-west-2"].map((name) => faultAt(own, name, 0, time));

test("a zone has one fault at a time, and another one replaces it", () => {
  const lossy = strike(NOTHING, "us-east-1", 0, "network", 80);
  const out = strike(lossy, "us-east-1", 0, "out", 120);
  expect(faults(out, 100)).toEqual(["network", null]);
  expect(faults(out, 130)).toEqual(["out", null]);
  expect(isPossible(out)).toBe(true);
  expect(() => play(out)).not.toThrow();
  // The same again changes nothing, and at the same moment the last one counts.
  expect(strike(lossy, "us-east-1", 0, "network", 90)).toBe(lossy);
  const twice = strike(lossy, "us-east-1", 0, "partial", 80);
  expect(twice.breaks.map(({ what }) => what)).toEqual(["partial"]);
  const fine = strike(out, "us-east-1", 0, null, 150);
  expect(faults(fine, 150)).toEqual([null, null]);
});

test("a partial outage takes every other target, and the others serve", () => {
  const own = strike(NOTHING, "us-east-1", 0, "partial", 80);
  const subjects = targetsOf(own, TWO, "today");
  expect(subjects.slice(0, 4).map(({ lost }) => lost(90))).toEqual([
    true,
    false,
    true,
    false,
  ]);
  expect(failuresFor(OWN, own, TWO)).toEqual([
    { kind: "crash", targets: [0, 2], mode: "hang", at: 80 },
  ]);
  expect(play(own).timeToRecovery).not.toBeNull();
});

test("health checks mostly miss a bad network, and a zonal shift ends it", () => {
  const lossy = strike(NOTHING, "us-east-1", 0, "network", 80);
  expect(play(lossy).timeToRecovery).toBeNull();
  const shifted = shift(lossy, "today", "us-east-1", 0, 110);
  expect(play(shifted).timeToRecovery).toBeLessThan(100);
  // It is one load balancer's response, so the other stack keeps failing.
  expect(play(ownOf(shifted, "today")).failed).toBeLessThan(
    play(ownOf(shifted, "proposed")).failed,
  );
});

test("a stack shifts away from one zone at a time", () => {
  const one = shift(NOTHING, "today", "us-east-1", 0, 80);
  expect(shift(one, "today", "us-east-1", 1, 90)).toBe(one);
  expect(shiftAt(one, "today", "us-east-1", 90)).toBe(0);
  expect(shiftAt(one, "proposed", "us-east-1", 90)).toBeNull();
  const ended = shift(one, "today", "us-east-1", null, 120);
  expect(shiftAt(ended, "today", "us-east-1", 120)).toBeNull();
  const again = shift(ended, "today", "us-east-1", 1, 120);
  expect(shiftAt(again, "today", "us-east-1", 121)).toBe(1);
  expect(() => play(again)).not.toThrow();
  // With a single zone there is nowhere to go, so nothing happens.
  const single = stack({}, { regions: [region("us-east-1", 4)] });
  expect(play(one, single).failed).toBe(0);
  expect(stories(play(one, single), single, one)).toEqual([]);
});

test("no capacity fails nothing by itself, but keeps targets from starting", () => {
  const own = strike(NOTHING, "us-east-1", 0, "capacity", 80);
  expect(play(own).failed).toBe(0);
  const [inZone] = targetsOf(own, TWO, "today");
  const elsewhere = targetsOf(own, TWO, "today")[3];
  expect(inZone?.startable(70)).toBe(true);
  expect(inZone?.startable(90)).toBe(false);
  expect(elsewhere?.startable(90)).toBe(true);
});

test("faults and shifts read as what happened", () => {
  const lossy = strike(NOTHING, "us-east-1", 0, "network", 80);
  const shifted = shift(lossy, "proposed", "us-east-1", 0, 110);
  expect(sequence(strike(shifted, "us-east-1", 0, null, 200), BOTH)).toBe(
    "+20s us-east-1a starts losing requests, +50s Proposed: traffic shifts away from us-east-1a, +140s us-east-1a has a good network again",
  );
});

test("a fault changed at the last moment still makes a link that opens", () => {
  const lossy = strike(NOTHING, "us-east-1", 0, "network", 100);
  const out = strike(lossy, "us-east-1", 0, "out", 330);
  const one = shift(NOTHING, "today", "us-west-2", 0, 100);
  const ended = shift(one, "today", "us-west-2", null, 330);
  const moved = shift(ended, "today", "us-west-2", 1, 330);
  expect(out.breaks.at(-1)?.at).toBe(330.1);
  expect(moved.shifts.at(-1)?.at).toBe(330.1);
  for (const own of [out, moved]) {
    const shared = { ...INITIAL.plan, own, failure: OWN, tests: [OWN] };
    expect(decodeLink(encodeLink(shared))?.own).toEqual(own);
  }
});

test("a planned shift is dropped from a stack that has one zone", () => {
  const own = shift(NOTHING, "today", "us-east-1", 0, 60);
  const single = stack({}, { regions: [region("us-east-1", 4)] });
  expect(sequence(own, { ...BOTH, today: single })).toBe("");
  const [first] = targetsOf(own, single, "today");
  expect(first?.shifted(70)).toBe(false);
});

test("Custom keeps the count of the crash it started from", () => {
  const on = stack();
  const own = { ...ownFrom("target", ["us-east-1"]), count: 3 };
  const crashed = (given: Own) =>
    failuresFor(OWN, given, on).flatMap((one) =>
      one.kind === "crash" ? one.targets : [],
    );
  expect(crashed(own)).toEqual([0, 5, 1]);
  expect(crashed(ownFrom("target", ["us-east-1"]))).toEqual([0]);
});
