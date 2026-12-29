import { notesAt } from "@loadbeam/cockpit/notes.ts";
import {
  INITIAL,
  ownOnScreen,
  reduce,
  type State,
} from "@loadbeam/cockpit/state.ts";
import { trafficAt } from "@loadbeam/cockpit/traffic.ts";
import { sequence, stories } from "@loadbeam/cockpit/words.ts";
import { simulate } from "@loadbeam/engine/engine/simulate.ts";
import { FAILS_AT, FAILURES } from "@loadbeam/engine/scenarios/failures.ts";
import {
  act,
  FAULTS,
  failuresFor,
  faultAt,
  MOST_BREAKS,
  NOTHING,
  OWN,
  type Own,
  ownFrom,
  ownOf,
  shift,
  strike,
  targetsOf,
} from "@loadbeam/engine/scenarios/own.ts";
import { DURATION } from "@loadbeam/engine/scenarios/setup.ts";
import { decodeLink, encodeLink } from "@loadbeam/engine/scenarios/share.ts";
import {
  BOOT,
  type Deed,
  deedsFor,
  type Place,
  samePlace,
} from "@loadbeam/engine/scenarios/targets.ts";
import { expect, test } from "vitest";
import { region, scenario, stack } from "./fixtures.ts";

const EAST = "us-east-1";
const ON = stack({}, { regions: [region(EAST, 4, 4)] });
const FIRST: Place = { region: EAST, zone: 0, target: 1 };
const toggle = (own: Own, name: string, zone: number | null, time: number) =>
  strike(own, name, zone, faultAt(own, name, zone, time) ? null : "out", time);
const hit = (deed: Deed, place = FIRST, side = "today" as const) => ({
  ...place,
  side,
  deed,
});
const at = (own: Own, time: number, place = FIRST) => {
  const one = targetsOf(own, ON, "today").find((each) =>
    samePlace(each.place, place),
  );
  if (!one) throw new Error("There is no such target.");
  return one.at(time);
};
const play = (own: Own, on = ON) =>
  simulate(
    scenario({ duration: DURATION, failures: failuresFor(OWN, own, on) }),
    on,
    60_000,
  );

test("a restart is over after the boot, and a shut down target needs a start", () => {
  const restarted = act(NOTHING, hit("restart"), 80);
  expect(at(restarted, 79).machine).toBe("ok");
  expect(at(restarted, 80).machine).toBe("booting");
  expect(at(restarted, 80 + BOOT).machine).toBe("ok");
  const off = act(NOTHING, hit("stop"), 80);
  expect(at(off, 300).machine).toBe("stopped");
  expect(deedsFor(at(off, 300))).toEqual(["restart", "terminate"]);
  expect(at(act(off, hit("restart"), 200), 200 + BOOT).machine).toBe("ok");
  expect(deedsFor(at(act(NOTHING, hit("terminate"), 80), 300))).toEqual([]);
});

test("only being put back ends a drain", () => {
  const out = act(NOTHING, hit("drain"), 80);
  expect(at(out, 100)).toEqual({ machine: "ok", drained: true });
  const again = act(out, hit("restart"), 110);
  expect(at(again, 120)).toEqual({ machine: "booting", drained: true });
  expect(at(again, 300)).toEqual({ machine: "ok", drained: true });
  expect(deedsFor(at(again, 300))).toContain("ok");
  const back = act(again, hit("ok"), 300);
  expect(at(back, 300)).toEqual({ machine: "ok", drained: false });
});

test("draining first makes a shutdown harmless", () => {
  const sudden = play(act(NOTHING, hit("stop"), 100));
  const careful = play(act(act(NOTHING, hit("drain"), 90), hit("stop"), 100));
  expect(sudden.failed).toBeGreaterThan(0);
  expect(careful.failed).toBe(0);
});

test("an action reaches one target of one stack", () => {
  const own = act(NOTHING, hit("stop"), 80);
  const failures = failuresFor(OWN, ownOf(own, "today"), ON);
  expect(failures).toEqual([
    { kind: "crash", targets: [1], mode: "hang", off: true, at: 80 },
  ]);
  const other = simulate(
    scenario({ failures: failuresFor(OWN, ownOf(own, "proposed"), ON) }),
    ON,
  );
  expect(other.failed).toBe(0);
  // A smaller stack may not have this target.
  const small = stack({}, { regions: [region(EAST, 1, 8)] });
  expect(play(own, small).failed).toBe(0);
});

test("a target comes back with its zone, unless it was shut down", () => {
  const zone = toggle(act(NOTHING, hit("stop"), 70), EAST, 0, 100);
  const back = toggle(zone, EAST, 0, 150);
  expect(failuresFor(OWN, back, ON)).toEqual([
    {
      kind: "crash",
      targets: [1],
      mode: "hang",
      off: true,
      at: 70,
      until: 99.9,
    },
    { kind: "crash", targets: [1], mode: "hang", off: true, at: 150.1 },
    { kind: "zoneLoss", region: 0, zone: 0, at: 100, until: 150 },
  ]);
});

test("a crashed target from the list can be started by hand", () => {
  const base = ownFrom("target", [EAST]);
  const crashed = { ...FIRST, target: 0 };
  expect(at(base, 70, crashed).machine).toBe("crashed");
  const own = act(base, hit("restart", crashed), 100);
  expect(at(own, 161, crashed).machine).toBe("ok");
  const served = (own: Own) => play(own).perTarget[0] ?? 0;
  expect(served(own)).toBeGreaterThan(served(base));
});

test("going back in time and clicking forgets later actions, of any kind", () => {
  const own = toggle(act(NOTHING, hit("stop"), 100), EAST, 1, 120);
  const early = act(own, hit("slow"), 80);
  expect(early.breaks).toEqual([]);
  expect(early.hits.map(({ deed }) => deed)).toEqual(["slow"]);
  expect(toggle(own, EAST, 1, 80).hits).toEqual([]);
});

test("whatever is done to targets and zones, the simulation can run it", () => {
  // A fixed shuffle, so that a failure here can be repeated.
  let dice = 11;
  const roll = (sides: number) => {
    dice = (dice * 48_271) % 2_147_483_647;
    return dice % sides;
  };
  const bases = [...FAILURES.map(({ id }) => id), null];
  for (const base of bases) {
    for (let run = 0; run < 6; run++) {
      let own = base === null ? NOTHING : ownFrom(base, [EAST]);
      let time = 60;
      for (let click = 0; click < 24; click++) {
        time = Math.max(60, Math.min(DURATION - 30, time + roll(40) / 2 - 2));
        const place = { region: EAST, zone: roll(2), target: roll(3) };
        const kind = roll(8);
        if (kind === 0) own = toggle(own, EAST, null, time);
        else if (kind === 1) {
          const zone = [0, 1, null][roll(3)] ?? null;
          own = shift(own, "today", EAST, zone, time);
        } else if (kind < 4) {
          const what = [...FAULTS, null][roll(5)] ?? null;
          own = strike(own, EAST, roll(2), what, time);
        } else {
          const able = deedsFor(at(own, time, place));
          const deed = able[roll(Math.max(1, able.length))];
          if (deed) own = act(own, hit(deed, place), time);
        }
      }
      const { breaks, hits, shifts } = own;
      const done = breaks.length + hits.length + shifts.length;
      expect(done).toBeLessThanOrEqual(MOST_BREAKS);
      expect(() => play(own)).not.toThrow();
      if (done === 0) continue;
      const { plan } = INITIAL;
      const shared = { ...plan, own, failure: OWN, tests: [OWN] };
      const link = encodeLink(shared);
      expect(link.length).toBeLessThan(4096);
      expect(decodeLink(link)?.own).toEqual(own);
    }
  }
});

test("draining and a shutdown at one moment both count", () => {
  const drained = act(NOTHING, hit("drain"), 100);
  const both = act(drained, hit("stop"), 100);
  expect(at(both, 101)).toEqual({ machine: "stopped", drained: true });
  // Doing the same again, or something else to the machine, replaces it.
  expect(act(both, hit("terminate"), 100).hits).toHaveLength(2);
  expect(act(both, hit("ok"), 100).hits.map(({ deed }) => deed)).toEqual([
    "ok",
  ]);
});

test("a target shut down before its zone returns at the very end stays away", () => {
  const breaks = [
    { region: EAST, zone: 0, what: "out" as const, at: 100, until: DURATION },
  ];
  const own = { ...act(NOTHING, hit("stop"), 70), breaks };
  expect(() => play(own)).not.toThrow();
});

test("an action on a target the stack does not have is not told", () => {
  const own = act(NOTHING, hit("stop", { ...FIRST, target: 3 }), 80);
  const small = stack({}, { regions: [region(EAST, 2, 2)] });
  expect(stories(play(own, small), small, own)).toEqual([]);
});

test("what was done reads as one line, and each stack tells its own part", () => {
  const own = act(
    act(NOTHING, hit("drain"), 90),
    { ...hit("stop"), side: "proposed" },
    100,
  );
  expect(sequence(own, { today: ON, proposed: ON })).toBe(
    "+30s Current: target 2 in us-east-1a stops getting new requests, +40s Proposed: target 2 in us-east-1a shuts down",
  );
  const [first] = stories(play(own), ON, ownOf(own, "today"));
  expect(first?.text).toBe("Target 2 in us-east-1a stops getting new requests");
});

const after = (...actions: Parameters<typeof reduce>[1][]): State =>
  actions.reduce(reduce, INITIAL);
const RUN = { do: "run" } as const;
const CUSTOM = { do: "tick", failure: OWN } as const;
const ALONE = [{ do: "tick", failure: "region" }, CUSTOM] as const;
const click = (deed: Deed, time: number | null) =>
  ({ do: "act", hit: hit(deed), time }) as const;

test("before a run, an action waits for Run, and leaving it alone undoes it", () => {
  const ready = after(CUSTOM, click("stop", null));
  expect(ready.ran).toBe(false);
  expect(ready.ticked).toContain(OWN);
  expect(reduce(ready, RUN).shown?.failure).toBe(OWN);
  expect(reduce(ready, click("ok", null)).plan).toEqual(INITIAL.plan);
  expect(after(click("stop", null))).toEqual(INITIAL);
});

test("during a run, an action carries on from that moment", () => {
  const state = after(...ALONE, RUN, click("restart", 40));
  expect(state.ran).toBe(true);
  expect(state.shown?.cut).toBe(40);
  expect(state.plan.own?.hits).toEqual([{ ...hit("restart"), at: 100 }]);
  expect(state.attempts).toHaveLength(1);
});

test("the last 30 s and the lead-in are closed", () => {
  const ran = after(...ALONE, RUN);
  const last = DURATION - FAILS_AT - 30;
  expect(reduce(ran, click("stop", last + 1))).toBe(ran);
  expect(reduce(ran, click("stop", -5))).toBe(ran);
  expect(reduce(ran, click("stop", last))).not.toBe(ran);
});

const textsAt = (own: Own, time: number, on = ON) => {
  const result = play(own, on);
  const traffic = trafficAt(result, on, time, [300]);
  return notesAt(targetsOf(own, on, "today"), result, traffic, time)
    .flat(2)
    .map((note) => note?.text ?? "");
};

test("a target says why it is not serving, from what the load balancer did", () => {
  const own = act(NOTHING, hit("drain"), 80);
  expect(textsAt(own, 70).join("")).toBe("");
  expect(textsAt(own, 90)[1]).toBe("Drained");
  // Put back, it waits for its first check.
  const back = act(own, hit("ok"), 120);
  expect(textsAt(back, 120.2)[1]).toBe("Unhealthy");
  expect(textsAt(back, 160).join("")).toBe("");
  // Restarted, it runs again before the load balancer trusts it.
  const booted = act(NOTHING, hit("restart"), 80);
  expect(textsAt(booted, 100)[1]).toBe("Restarting");
  expect(textsAt(booted, 145)[1]).toBe("Unhealthy");
});

test("a healthy target without traffic is not called unhealthy", () => {
  // Its zone left DNS, because the others there are gone.
  const alone = {
    crossZone: false,
    dns_failover: { count: 2, percentage: "off" },
  } as const;
  const on = stack(alone, { regions: [region(EAST, 2, 4)] });
  const own = act(NOTHING, hit("terminate", { ...FIRST, target: 0 }), 60);
  expect(textsAt(own, 330, on).slice(0, 2)).toEqual(["Terminated", ""]);
});

test("each stack loses its own main region only", () => {
  const { plan } = INITIAL;
  const today = { ...plan.today, region: EAST, second: "us-west-2" } as const;
  const proposed = { ...plan.proposed, region: "us-west-2" } as const;
  const own = ownOnScreen("region", { ...plan, today, proposed }, "today");
  expect(own.breaks.map(({ region }) => region)).toEqual([EAST]);
});
