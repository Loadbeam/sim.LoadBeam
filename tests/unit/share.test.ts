import { ENGINE_VERSION } from "@loadbeam/engine/engine/version.ts";
import { COUNTRY_IDS } from "@loadbeam/engine/scenarios/countries.ts";
import { DEFAULT_LOAD, EXAMPLES } from "@loadbeam/engine/scenarios/examples.ts";
import {
  FAILURES,
  MOST_COUNT,
  ONE,
} from "@loadbeam/engine/scenarios/failures.ts";
import { changes } from "@loadbeam/engine/scenarios/fixes.ts";
import { MOST_BREAKS, NOTHING, OWN } from "@loadbeam/engine/scenarios/own.ts";
import {
  REGION_IDS,
  type RegionId,
} from "@loadbeam/engine/scenarios/places.ts";
import {
  buildStack,
  change,
  changeFor,
} from "@loadbeam/engine/scenarios/setup.ts";
import {
  BadLink,
  decodeLink,
  encodeLink,
  type Shared,
} from "@loadbeam/engine/scenarios/share.ts";
import { expect, test } from "vitest";

const shared = (change: Partial<Shared> = {}): Shared => {
  const [example] = EXAMPLES;
  if (!example) throw new Error("missing example");
  const { today, proposed, failure } = example;
  const goal = { recovery: 60, availability: 0.999 };
  const tests = [failure];
  return {
    today,
    proposed,
    failure,
    tests,
    goal,
    own: null,
    load: DEFAULT_LOAD,
    counts: ONE,
    ...change,
  };
};
const { today } = shared();
/** Current as a link from before region lists would have it, minus the region. */
const { regions: _, ...flat } = today;
const linkOf = (value: unknown) =>
  `#v1.${Buffer.from(JSON.stringify(value)).toString("base64url")}`;
/** A link from before counts, which is when Most targets fail existed. */
const beforeCounts = (change: object) => {
  const { counts: _, ...old } = full(change);
  return old;
};
const full = (change: object = {}) => ({
  engine: ENGINE_VERSION,
  ...shared(),
  own: undefined,
  ...change,
});

test("a link gives back exactly what went in", () => {
  for (const { today, proposed, failure, counts } of EXAMPLES) {
    const given = shared({
      today,
      proposed,
      failure,
      tests: [failure],
      counts: { ...ONE, ...counts },
    });
    expect(decodeLink(encodeLink(given))).toEqual({
      ...given,
      engine: ENGINE_VERSION,
    });
  }
  expect(decodeLink("")).toBeNull();
  expect(decodeLink("#")).toBeNull();
});

test("a setup reached through any suggested fix can be shared", () => {
  const starts = EXAMPLES.flatMap(({ today, proposed }) => [today, proposed]);
  const crowded = change(today, {
    regions: [{ id: "us-east-1", zones: 1 }],
    targetsPerZone: 30,
    capacity: 80,
  });
  for (const start of [...starts, crowded]) {
    for (const fix of changes(buildStack(start), "us-west-2", true)) {
      const proposed = change(start, changeFor(start, fix));
      const opened = decodeLink(encodeLink(shared({ proposed })));
      expect(opened?.proposed).toEqual(proposed);
    }
  }
});

test("a link from before failures could be chosen had tested them all", () => {
  const { tests, ...old } = full();
  expect(tests).toEqual(["region"]);
  expect(decodeLink(linkOf(old))?.tests).toHaveLength(6);
});

test("a link from before counts keeps one of each", () => {
  const { counts: _, ...old } = full();
  expect(decodeLink(linkOf(old))?.counts).toEqual(ONE);
});

test("a link can lose every region, and no more than the count allows", () => {
  const counts = { target: 40, slow: 2, zone: 9, region: 17 };
  expect(decodeLink(linkOf(full({ counts })))?.counts).toEqual(counts);
  const over = { ...counts, region: MOST_COUNT + 1 };
  expect(() => decodeLink(linkOf(full({ counts: over })))).toThrow(BadLink);
});

// Most targets fail was 60% of the main region's targets, now a crash count.
test("an old Most targets fail link opens as that many crashing targets", () => {
  const { today: setup } = full();
  const opened = decodeLink(
    linkOf(
      beforeCounts({
        failure: "most",
        tests: ["most", "target", "zone"],
        own: { base: "most", breaks: [] },
      }),
    ),
  );
  const zones = setup.regions[0]?.zones ?? 0;
  expect(opened?.failure).toBe("target");
  expect(opened?.tests).toEqual(["target", "zone"]);
  expect(opened?.own?.base).toBe("target");
  expect(opened?.counts.target).toBe(
    Math.ceil(zones * setup.targetsPerZone * 0.6),
  );
  // The results it was shared with came from an engine without counts.
  expect(opened?.engine).toBeLessThan(ENGINE_VERSION);
});

test("a link from before auto scaling opens without it", () => {
  const before = (setup: typeof today) => {
    const { scaling, maxPerZone, cpuTarget, boot, healthCheckType, ...old } =
      setup;
    return old;
  };
  const big = change(today, {
    regions: [{ id: "us-east-1", zones: 1 }],
    targetsPerZone: 20,
  });
  const opened = decodeLink(
    linkOf(full({ today: before(today), proposed: before(big) })),
  );
  expect(opened?.today).toEqual(today);
  expect(opened?.proposed.scaling).toBe(false);
  // Its maximum is never below what it starts with.
  expect(opened?.proposed.maxPerZone).toBe(20);
});

test("the longest possible link fits", () => {
  // Every country, each with a share as long as it gets.
  const shares = COUNTRY_IDS.map((country) => ({ country, share: 33.3 }));
  const load = {
    traffic: 999_999,
    split: "own" as const,
    shares,
    peak: 19.9,
    responseKb: 9999,
  };
  expect(encodeLink(shared({ load })).length).toBeLessThan(6000);
  expect(REGION_IDS.every((id) => id.length < 16)).toBe(true);
});

const broken = { region: "us-east-1", zone: 1, at: 80.5, until: null };
const ownLink = (part: object) =>
  linkOf(full({ own: { base: null, breaks: [{ ...broken, ...part }] } }));

test("a link carries what was broken by hand", () => {
  const breaks = Array.from({ length: MOST_BREAKS }, (_, i) => ({
    region: i % 2 === 0 ? "ap-southeast-2" : "us-west-2",
    zone: 1,
    what: "network" as const,
    at: 60.5 + i * 10,
    until: 65.5 + i * 10,
  }));
  const own = { base: "surge", breaks, hits: [], shifts: [] };
  const link = encodeLink(shared({ own, tests: ["region", OWN] }));
  expect(link.length).toBeLessThan(4096);
  expect(decodeLink(link)).toMatchObject({ own, tests: ["region", OWN] });
});

test("a link carries zonal shifts, and a break without a kind is an outage", () => {
  const shifts = Array.from({ length: MOST_BREAKS }, (_, i) => ({
    side: "proposed" as const,
    region: "ap-southeast-2" as const,
    zone: 1,
    at: 60.5 + i * 10,
    until: 65.5 + i * 10,
  }));
  const own = { base: "surge", breaks: [], hits: [], shifts };
  const link = encodeLink(shared({ own, tests: [OWN], failure: OWN }));
  expect(link.length).toBeLessThan(4096);
  expect(decodeLink(link)?.own).toEqual(own);
  const old = ownLink({});
  expect(decodeLink(old)?.own?.breaks[0]?.what).toBe("out");
});

const SHIFT = ["today", "us-east-1", 0, 80, null];
const shiftsLink = (...shifts: unknown[]) =>
  linkOf(full({ own: { base: null, breaks: [], shifts } }));

const ACTION = ["today", "us-east-1", 0, 1, "stop", 80];
const hitsLink = (...hits: unknown[]) =>
  linkOf(full({ own: { base: null, breaks: [], hits } }));
/** The same action with one part of it replaced. */
const odd = (i: number, part: string | number) =>
  hitsLink(ACTION.with(i, part));

test("a link can test Custom with nothing broken", () => {
  const link = linkOf(full({ tests: ["region", "own"] }));
  expect(decodeLink(link)?.tests).toEqual(["region", "own"]);
});

test("a link has room for the most that can be done", () => {
  const hits = Array.from({ length: MOST_BREAKS }, (_, i) => ({
    side: "proposed" as const,
    region: "ap-southeast-2",
    zone: 2,
    target: i,
    deed: "terminate" as const,
    at: 100.1 + i,
  }));
  const own = { base: "surge", breaks: [], hits, shifts: [] };
  // The longest region names, as many as a stack can have.
  const busy = change(today, {
    regions: [
      "ap-southeast-2",
      "ap-northeast-1",
      "ap-southeast-7",
      "eu-central-2",
    ].map((id) => ({ id: id as RegionId, zones: 3 })),
    entry: "latency",
  });
  const shares = COUNTRY_IDS.map((country) => ({ country, share: 33.3 }));
  const link = encodeLink({
    ...shared({ own, tests: [...FAILURES.map(({ id }) => id), OWN] }),
    today: busy,
    proposed: busy,
    load: { ...DEFAULT_LOAD, traffic: 999_999, shares },
  });
  expect(link.length).toBeLessThan(8192);
  expect(decodeLink(link)?.own).toEqual(own);
});

const [share] = DEFAULT_LOAD.shares;
test.each<[string, string, string]>([
  ["too long", `#v1.${"A".repeat(9000)}`, "too long"],
  ["another address", "#collaborate", "not made by Loadbeam"],
  ["cut off", encodeLink(shared()).slice(0, 200), "damaged"],
  ["not base64", "#v1.%%%", "damaged"],
  ["not an object", linkOf([1]), "must be a group of settings"],
  ["null", linkOf(null), "must be a group of settings"],
  [
    "a field missing",
    linkOf({ ...full(), goal: undefined }),
    "the link.goal must be",
  ],
  [
    "an unknown field",
    linkOf(full({ "<script>": 1 })),
    "has an unknown field in the link.",
  ],
  [
    "an unknown field deeper down",
    linkOf(full({ today: { ...today, extra: 1 } })),
    "unknown field in the link.today",
  ],
  [
    "a number out of range",
    linkOf(
      full({ today: { ...today, regions: [{ id: "us-east-1", zones: 99 }] } }),
    ),
    "the link.today.regions.zones must be a number from 1 to 6.",
  ],
  [
    "more zones than the region has",
    linkOf(
      full({ today: { ...flat, region: "eu-west-1", second: "", zones: 6 } }),
    ),
    "the link.today.zones is 6, but its regions have 3.",
  ],
  [
    "a number as text",
    linkOf(
      full({ today: { ...today, regions: [{ id: "us-east-1", zones: "2" }] } }),
    ),
    "the link.today.regions.zones must be a number",
  ],
  [
    "a break that ends first",
    ownLink({ until: 60 }),
    "happen one after another",
  ],
  ["a break before the run", ownLink({ at: -1 }), "a number from 60 to 630"],
  [
    "a break of nowhere",
    ownLink({ region: "nowhere" }),
    "must be one of us-east-1",
  ],
  [
    "two breaks at once",
    linkOf(full({ own: { base: null, breaks: [broken, broken] } })),
    "happen one after another",
  ],
  ["an unknown fault", ownLink({ what: "<script>" }), "must be one of out"],
  [
    "a region with the fault of a zone",
    ownLink({ zone: null, what: "network" }),
    "happen one after another",
  ],
  ["a shift with more to it", shiftsLink([...SHIFT, 1]), "a list of zonal"],
  [
    "two shifts at once",
    shiftsLink(SHIFT, SHIFT.with(2, 1)),
    "happen one after another",
  ],
  ["an unknown action", odd(4, "<script>"), "must be one of restart"],
  ["an action on no target", odd(3, 99), "must be a number from 0 to"],
  ["an action too late to recover", odd(5, 631), "a number from 60 to 630"],
  ["an action with more to it", hitsLink([...ACTION, 1]), "a list of actions"],
  [
    "actions out of order",
    hitsLink(ACTION, ACTION.with(5, 70)),
    "happen one after another",
  ],
  [
    "an action on a terminated target",
    hitsLink(ACTION.with(4, "terminate"), ACTION.with(5, 90)),
    "happen one after another",
  ],
  [
    "too many actions",
    hitsLink(...Array(MOST_BREAKS + 1).fill(ACTION)),
    `a list of up to ${MOST_BREAKS}`,
  ],
  ["no failures", linkOf(full({ tests: [] })), "must be a list of failures"],
  [
    "an unknown failure",
    linkOf(full({ tests: ["region", "<b>"] })),
    "the link.tests must be a list of failures",
  ],
  [
    "a failure twice",
    linkOf(full({ tests: ["region", "region"] })),
    "must be a list of failures",
  ],
  [
    "a failure on screen that was not tested",
    linkOf(full({ tests: ["zone"] })),
    "was not tested",
  ],
  [
    "an unknown region",
    linkOf(
      full({ today: { ...flat, region: "<img src=x>", second: "", zones: 2 } }),
    ),
    "the link.today.region must be one of us-east-1",
  ],
  [
    "settings that contradict each other",
    linkOf(full({ today: { ...today, algorithm: "flow_hash" } })),
    "the link.today.algorithm is flow_hash, but an ALB uses round_robin or least_outstanding_requests",
  ],
  [
    "the same location twice",
    linkOf(full({ load: { ...DEFAULT_LOAD, shares: [share, share] } })),
    "shares must be different countries",
  ],
  [
    "no customers",
    linkOf(full({ load: { ...DEFAULT_LOAD, shares: [] } })),
    "shares must be at least one country",
  ],
  [
    "an inherited field",
    linkOf(JSON.parse('{"__proto__":{"today":1}}')),
    "The link is not valid".slice(4),
  ],
])("12: rejects %s", (_, link, message) => {
  expect(() => decodeLink(link)).toThrow(BadLink);
  expect(() => decodeLink(link)).toThrow(message);
  // Nothing from the link itself is repeated back.
  expect(() => decodeLink(link)).not.toThrow(/<script|<img/i);
});

test("a link from before countries opens with the same traffic", () => {
  const old = {
    customers: [
      { location: "us-east", rate: 600 },
      { location: "west-europe", rate: 200 },
      { location: "india", rate: 200 },
    ],
    peak: 1.3,
    responseKb: 5,
  };
  const opened = decodeLink(linkOf(full({ load: old })));
  expect(opened?.load).toEqual({
    traffic: 1000,
    split: "own",
    shares: [
      { country: "us-east", share: 60 },
      { country: "germany", share: 20 },
      { country: "india-south", share: 20 },
    ],
    peak: 1.3,
    responseKb: 5,
  });
});

test("a link from before countries says its results may differ", () => {
  const old = {
    customers: [{ location: "india", rate: 100 }],
    peak: 1.3,
    responseKb: 5,
  };
  expect(decodeLink(linkOf(full({ load: old })))?.engine).toBeLessThan(
    ENGINE_VERSION,
  );
  expect(decodeLink(encodeLink(shared()))?.engine).toBe(ENGINE_VERSION);
});

test("a link from before region lists opens with the same stacks", () => {
  const old = (setup: typeof today, second: string, zones: number) => {
    const { regions, ...rest } = setup;
    return { ...rest, region: regions[0]?.id, second, zones };
  };
  const two = change(today, {
    regions: [
      { id: "us-east-1", zones: 3 },
      { id: "us-west-2", zones: 3 },
    ],
  });
  const opened = decodeLink(
    linkOf(
      full({
        today: old(today, "", 2),
        proposed: old(two, "us-west-2", 3),
      }),
    ),
  );
  expect(opened?.today).toEqual(today);
  expect(opened?.proposed).toEqual(two);
});

test.each<[string, unknown, string]>([
  ["no regions", [], "a list of 1 to 4 regions"],
  [
    "a region twice",
    [
      { id: "us-east-1", zones: 2 },
      { id: "us-east-1", zones: 2 },
    ],
    "different regions",
  ],
  [
    "more zones than the region has",
    [{ id: "eu-west-1", zones: 6 }],
    "has 6 zones in eu-west-1, which has 3",
  ],
])("rejects a region list with %s", (_, regions, message) => {
  expect(() =>
    decodeLink(linkOf(full({ today: { ...today, regions } }))),
  ).toThrow(message);
});

// Custom loses any region now, so the choice went.
test("a link that chose a region to lose opens, saying results may differ", () => {
  expect(decodeLink(linkOf(full({ lost: null })))?.engine).toBe(ENGINE_VERSION);
  const chose = decodeLink(linkOf(full({ lost: "us-west-2" })));
  expect(chose).not.toHaveProperty("lost");
  expect(chose?.engine).toBeLessThan(ENGINE_VERSION);
});

test.each<[string, unknown]>([
  [
    "five regions",
    Array.from({ length: 5 }, (_, i) => ({
      id: ["us-east-1", "us-east-2", "us-west-1", "us-west-2", "eu-west-1"][i],
      zones: 1,
    })),
  ],
])("rejects a region list with %s", (_, regions) => {
  expect(() =>
    decodeLink(linkOf(full({ today: { ...today, regions } }))),
  ).toThrow("a list of 1 to 4 regions");
});

test("rejects a setup with both kinds of region, or a strange region to lose", () => {
  const both = { ...today, region: "us-east-1", second: "", zones: 2 };
  expect(() => decodeLink(linkOf(full({ today: both })))).toThrow(
    "both kinds of region",
  );
  expect(() => decodeLink(linkOf(full({ lost: "<img>" })))).toThrow(
    "the link.lost must be one of",
  );
  expect(() => decodeLink(linkOf(full({ lost: 3 })))).toThrow(
    "the link.lost must be one of",
  );
});

test("an old Custom run on Most targets fail keeps as many crashing", () => {
  const { today: setup } = full();
  const opened = decodeLink(
    linkOf(
      beforeCounts({
        failure: OWN,
        tests: [OWN],
        own: { base: "most", breaks: [] },
      }),
    ),
  );
  const zones = setup.regions[0]?.zones ?? 0;
  expect(opened?.own).toMatchObject({
    base: "target",
    count: Math.ceil(zones * setup.targetsPerZone * 0.6),
  });
  const shared = { ...full(), own: { ...NOTHING, base: "target", count: 4 } };
  expect(decodeLink(encodeLink(shared))?.own?.count).toBe(4);
});

test("an old link is not ours when it has counts too, or a test twice", () => {
  const both = full({ failure: "most", tests: ["most"] });
  expect(() => decodeLink(linkOf(both))).toThrow(BadLink);
  const { counts: _, ...old } = full({ failure: "most" });
  expect(() => decodeLink(linkOf({ ...old, tests: ["most", "most"] }))).toThrow(
    BadLink,
  );
  expect(() =>
    decodeLink(linkOf(full({ own: { base: null, breaks: [], count: 3 } }))),
  ).toThrow(BadLink);
});
