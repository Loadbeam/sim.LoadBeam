// The plans here are real: tests/fixtures/terraform/README.md says how each
// was made. The states are made from them until a real apply can.
import { readFileSync } from "node:fs";
import { expect, test, vi } from "vitest";
import { cli, DRIFTED, UNUSABLE } from "../../packages/cli/src/cli.ts";
import {
  check,
  checkedMarkdown,
  dnsName,
  readTerraform,
} from "../../packages/cli/src/plan.ts";
import { readStacks } from "../../packages/cli/src/stacks.ts";

vi.setConfig({ testTimeout: 30_000 });

const fixture = (path: string) =>
  readFileSync(
    new URL(`../fixtures/terraform/${path}`, import.meta.url),
    "utf8",
  );

const checked = (terraform: string, stack: string) =>
  check(
    readTerraform(fixture(terraform), terraform),
    readStacks(fixture(stack), stack),
  );

/** Runs the command with these files in memory. */
async function run(args: string[], files: Record<string, string>) {
  const disk = new Map(Object.entries(files));
  const out: string[] = [];
  const err: string[] = [];
  const code = await cli(args, {
    read: (path) => {
      const text = disk.get(path);
      if (text === undefined) throw new Error("missing");
      return text;
    },
    append: (path, text) => disk.set(path, (disk.get(path) ?? "") + text),
    write: (path, text) => disk.set(path, text),
    exists: (path) => disk.has(path),
    now: () => new Date(2026, 11, 31),
    out: (text) => out.push(text),
    err: (text) => err.push(text),
    interactive: false,
    ask: async () => null,
    paint: { quiet: (t) => t, bad: (t) => t, strong: (t) => t },
    version: "0.14.0",
    watching: false,
    keys: () => ({ wait: async () => {}, stop: () => {} }),
  });
  return { code, out: out.join(""), err: err.join(""), disk };
}

const stack = fixture("failover/stack.yaml");
const drifted = fixture("drift/plan.json");

test.each(["failover", "accelerator", "latency", "alias", "nlb", "module"])(
  "an exported %s stack matches its own plan",
  (name) => {
    const result = checked(
      `${name}/plan.json`,
      `${name === "module" ? "alias" : name}/stack.yaml`,
    );
    expect(result.differences).toEqual([]);
    expect(result.pending).toEqual([]);
    // An exported stack takes its certificate ARN and subnet IDs as variables,
    // which say neither who issued it nor what zone each subnet is in.
    for (const { setting } of result.missing) {
      expect(setting).toMatch(
        /^stack\.(?:certificate|regions)(?: \(us-(?:east-1|west-2)\))?$/,
      );
    }
    expect(result.compared).toBeGreaterThan(15);
  },
);

test("a changed plan names each difference, where it is and where it comes from", () => {
  const result = checked("drift/plan.json", "failover/stack.yaml");
  expect(result.differences).toEqual([
    {
      setting: "stack.interval (us-east-1)",
      file: 30,
      found: 10,
      where: "aws_lb_target_group.us_east_1",
      attribute: "health_check.interval",
      from: undefined,
    },
    {
      setting: "stack.targetsPerZone (us-east-1)",
      file: 4,
      found: 7,
      where: "aws_autoscaling_group.us_east_1",
      attribute: "min_size 21 over 3 zones, as in the file",
      from: undefined,
    },
    {
      setting: "stack.cpuTarget (us-east-1)",
      file: 50,
      found: 49,
      where: "aws_autoscaling_policy.us_east_1",
      attribute: "target_tracking_configuration.target_value",
      from: "data.aws_region.here",
    },
  ]);
  // Known only once the parameter it reads is created.
  expect(result.pending).toEqual([
    {
      setting: "stack.instanceType (us-east-1)",
      where: "aws_launch_template.us_east_1",
      attribute: "instance_type",
      from: "aws_ssm_parameter.type",
      created: true,
    },
  ]);
});

// States from a real terraform apply, against the AWS emulator.
test.each([
  ["alias", 18],
  ["failover", 41],
])("the %s stack matches its own applied state", (name, compared) => {
  const result = checked(`applied/${name}-state.json`, `${name}/stack.yaml`);
  expect(result.kind).toBe("state");
  expect(result.differences).toEqual([]);
  expect(result.pending).toEqual([]);
  expect(result.compared).toBe(compared);
  // Only the certificate, whose ARN came from a variable.
  for (const { setting } of result.missing) {
    expect(setting).toMatch(
      /^stack\.certificate(?: \(us-(?:east-1|west-2)\))?$/,
    );
  }
});

test.each([
  ["alias", "stack.interval"],
  ["failover", "stack.interval (us-east-1)"],
])(
  "a changed health check in the applied %s state exits 3",
  async (name, setting) => {
    const result = checked(
      `applied/${name}-drifted-state.json`,
      `${name}/stack.yaml`,
    );
    expect(result.differences).toEqual([
      expect.objectContaining({ setting, file: 30, found: 10 }),
    ]);
    const { code, out } = await run(["run", "--state", "state.json"], {
      "stack.yaml": fixture(`${name}/stack.yaml`),
      "state.json": fixture(`applied/${name}-drifted-state.json`),
    });
    expect(code).toBe(DRIFTED);
    expect(out).toMatch(
      /^stack\.yaml does not match the Terraform state: 1 of \d+ settings differs\.\n/,
    );
  },
);

test("an applied state reads each subnet's zone", () => {
  const file = fixture("failover/stack.yaml").replace(
    /(id: us-west-2\n\s+zones: )3/,
    "$12",
  );
  expect(file).not.toBe(fixture("failover/stack.yaml"));
  expect(
    against(fixture("applied/failover-state.json"), file).differences,
  ).toContainEqual(
    expect.objectContaining({
      setting: "stack.regions (us-west-2)",
      file: "2 zones",
      found: "3 zones",
      attribute: "the zones of its 3 subnets",
    }),
  );
});

test("an alias record is linked to its load balancer as Route 53 writes the name", () => {
  // The emulator's load balancer is 127.0.0.1:38239, which Route 53 stores
  // as 127.0.0.1\07238239.
  const result = checked("applied/alias-state.json", "alias/stack.yaml");
  expect(result.missing.map(({ setting }) => setting)).not.toContain(
    "stack.entry",
  );
  expect(dnsName("127.0.0.1\\07238239")).toBe("127.0.0.1:38239");
  expect(dnsName("dualstack.Web-123.us-east-1.ELB.amazonaws.com.")).toBe(
    "web-123.us-east-1.elb.amazonaws.com",
  );
});

test("a region in the plan but not the file is a difference", () => {
  const result = checked("failover/plan.json", "alias/stack.yaml");
  expect(result.differences[0]).toMatchObject({
    setting: "stack.regions",
    file: "us-east-1",
    found: "us-east-1, us-west-2",
    where: "aws_lb.us_west_2",
  });
});

test("a difference exits 3 without running, and says what to change", async () => {
  const { code, out } = await run(["run", "--plan", "plan.json"], {
    "stack.yaml": stack,
    "plan.json": drifted,
  });
  expect(code).toBe(DRIFTED);
  expect(out).toContain("stack.yaml does not match the Terraform plan:");
  expect(out).toMatch(
    /stack\.interval \(us-east-1\) +30 in stack\.yaml, 10 in the plan\n +aws_lb_target_group\.us_east_1, health_check\.interval\n/,
  );
  expect(out).toContain("from aws_ssm_parameter.type, created in this plan");
  expect(out).toContain("Check these after apply with --state.");
  expect(out).not.toContain("Goal:");
});

test("with --json and --summary, a difference is in both", async () => {
  const { code, out, disk } = await run(
    ["run", "--plan", "plan.json", "--json", "--summary", "summary.md"],
    { "stack.yaml": stack, "plan.json": drifted },
  );
  expect(code).toBe(DRIFTED);
  const json = JSON.parse(out);
  expect(json.passed).toBeNull();
  expect(json.terraform.matches).toBe(false);
  expect(json.terraform.differences[0]).toEqual({
    setting: "stack.interval (us-east-1)",
    file: 30,
    found: 10,
    resource: "aws_lb_target_group.us_east_1",
    attribute: "health_check.interval",
    from: null,
  });
  expect(json.terraform.notCompared[0].reason).toBe("known only after apply");
  expect(disk.get("summary.md")).toContain(
    "| stack.interval (us-east-1) | ❌ 30 in stack.yaml, 10 in the plan | aws_lb_target_group.us_east_1, health_check.interval |",
  );
});

test("a matching plan runs the stack, after saying so", async () => {
  const { code, out, disk } = await run(
    ["run", "--plan", "plan.json", "--summary", "summary.md"],
    { "stack.yaml": stack, "plan.json": fixture("failover/plan.json") },
  );
  expect(code).toBeLessThan(2);
  expect(out).toMatch(
    /^stack\.yaml matches the Terraform plan: 39 settings compared\.\nNot compared:\n/,
  );
  const summary = disk.get("summary.md") ?? "";
  expect(summary.match(/### Loadbeam/g)).toHaveLength(1);
  expect(summary).toContain("| Failure | Goal | Result |");
});

test.each([
  [
    ["--plan", "plan.json", "--set", "stack.interval=10"],
    "can't go with --set",
  ],
  [["--plan", "plan.json", "--state", "plan.json"], "not both"],
  [["--state", "plan.json"], "is a Terraform plan, not a state"],
  [["--plan", "state.json"], "is a Terraform state, not a plan"],
  [["--plan", "none.json"], "There's no none.json here"],
  [["--plan", "stack.yaml"], "is not JSON"],
])("refuses %j with exit 2", async (args, message) => {
  const { code, err } = await run(["run", ...args], {
    "stack.yaml": stack,
    "plan.json": fixture("failover/plan.json"),
    "state.json": fixture("applied/failover-state.json"),
  });
  expect(code).toBe(UNUSABLE);
  expect(err).toContain(message);
});

/** The failover plan with its load balancers changed. */
function withBalancers(change: (values: Record<string, unknown>) => void) {
  const plan = JSON.parse(fixture("failover/plan.json"));
  for (const resource of plan.planned_values.root_module.resources) {
    if (resource.type === "aws_lb") change(resource.values);
  }
  return JSON.stringify(plan);
}

test.each([
  [
    (values: Record<string, unknown>) => {
      values.tags = null;
    },
    'No load balancer in the plan has the tag loadbeam = "stack"',
  ],
  [
    (values: Record<string, unknown>) => {
      values.region = "us-east-1";
    },
    "are both tagged",
  ],
  [
    (values: Record<string, unknown>) => {
      delete values.region;
    },
    "Use version 6 or later of the AWS provider",
  ],
])("a plan it can't place exits 2", async (change, message) => {
  const { code, err } = await run(["run", "--plan", "plan.json"], {
    "stack.yaml": stack,
    "plan.json": withBalancers(change),
  });
  expect(code).toBe(UNUSABLE);
  expect(err).toContain(message);
});

test("names from the plan never reach an object's prototype", () => {
  const plan = withBalancers((values) => {
    values.tags = JSON.parse(
      '{"__proto__": {"polluted": true}, "loadbeam": "stack"}',
    );
  });
  const result = check(
    readTerraform(plan, "plan.json"),
    readStacks(stack, "stack.yaml"),
  );
  expect(result.differences).toEqual([]);
  expect(({} as Record<string, unknown>).polluted).toBeUndefined();
});

test("the summary keeps values from breaking its table", () => {
  const markdown = checkedMarkdown(
    {
      kind: "plan",
      compared: 1,
      differences: [
        {
          setting: "stack.instanceType",
          file: "m7g.large",
          found: "a|b<script>",
          where: "aws_instance.x",
          attribute: "instance_type",
        },
      ],
      pending: [],
      missing: [],
    },
    "stack.yaml",
  );
  expect(markdown).toContain("in stack.yaml, a b script  in the plan");
  const image = checkedMarkdown(
    {
      kind: "plan",
      compared: 0,
      differences: [],
      pending: [],
      missing: [
        { setting: "stack.entry", why: "![x](https://example.com/x.png)" },
      ],
    },
    "stack.yaml",
  );
  expect(image).not.toMatch(/!\[|\]\(/);
});

/** The failover plan, changed, as text. */
function changed(edit: (plan: Json) => void, name = "failover/plan.json") {
  const plan = JSON.parse(fixture(name));
  edit(plan);
  return JSON.stringify(plan);
}
// biome-ignore lint/suspicious/noExplicitAny: tests edit parsed plans in place, field by field.
type Json = any;
const resource = (plan: Json, address: string) =>
  plan.planned_values.root_module.resources.find(
    (each: Json) => each.address === address,
  );
const unknownOf = (plan: Json, address: string) =>
  plan.resource_changes.find((each: Json) => each.address === address).change
    .after_unknown;
const against = (plan: string, file = stack) =>
  check(readTerraform(plan, "plan.json"), readStacks(file, "stack.yaml"));

test("a block the Terraform leaves out is compared with AWS's default", () => {
  const plan = changed((plan) => {
    const group = resource(plan, "aws_lb_target_group.us_east_1").values;
    group.health_check = [];
    group.target_group_health = [];
  });
  const result = against(plan);
  expect(result.differences).toEqual([]);
  expect(result.compared).toBe(39);
});

test("subnets known only after apply leave the zones and per-zone counts pending", () => {
  const plan = changed((plan) => {
    unknownOf(plan, "aws_autoscaling_group.us_east_1").vpc_zone_identifier =
      true;
  });
  expect(against(plan).pending.map(({ setting }) => setting)).toEqual([
    "stack.regions (us-east-1)",
    "stack.targetsPerZone (us-east-1)",
    "stack.maxPerZone (us-east-1)",
  ]);
});

test("a value from another module names it", () => {
  const plan = changed((plan) => {
    resource(
      plan,
      "aws_lb_target_group.us_east_1",
    ).values.health_check[0].interval = 10;
    const config = plan.configuration.root_module.resources.find(
      (each: Json) => each.address === "aws_lb_target_group.us_east_1",
    );
    config.expressions.health_check[0].interval = {
      references: ["module.settings.interval", "module.settings"],
    };
  });
  expect(against(plan).differences[0]).toMatchObject({
    setting: "stack.interval (us-east-1)",
    found: 10,
    from: "module.settings",
  });
});

test("an alias record is compared with the load balancer's own TTL", () => {
  const plan = changed((plan) => {
    const record = resource(plan, "aws_route53_record.us_east_1").values;
    record.alias = [{ name: "x", zone_id: "Z", evaluate_target_health: true }];
    record.ttl = null;
  });
  const result = against(plan);
  expect(result.differences).toEqual([]);
  const file = stack.replace(/ttl: 60/, "ttl: 30");
  expect(against(plan, file).differences).toContainEqual(
    expect.objectContaining({
      setting: "stack.ttl (us-east-1)",
      found: 60,
      attribute: "alias, the load balancer's own TTL",
    }),
  );
});

test("routing and counts the simulator doesn't model are listed, not guessed", () => {
  const plan = changed((plan) => {
    const record = resource(plan, "aws_route53_record.us_east_1").values;
    record.failover_routing_policy = [];
    record.weighted_routing_policy = [{ weight: 10 }];
    resource(
      plan,
      "aws_lb_target_group.us_east_1",
    ).values.target_group_health[0].dns_failover[0].minimum_healthy_targets_count =
      "3";
  });
  const reasons = against(plan).missing.map(({ why }) => why);
  expect(reasons).toContain(
    "aws_route53_record.us_east_1 uses weighted routing, which loadbeam doesn't model",
  );
  expect(reasons).toContain(
    "aws_lb_target_group.us_east_1 sets dns_failover.minimum_healthy_targets_count to 3, but the simulator uses 1",
  );
});

test("an NLB's own cross-zone setting decides when its target group leaves it", () => {
  const plan = changed((plan) => {
    for (const region of ["us_east_1", "us_west_2"]) {
      resource(
        plan,
        `aws_lb_target_group.${region}`,
      ).values.load_balancing_cross_zone_enabled =
        "use_load_balancer_configuration";
    }
    unknownOf(plan, "aws_lb.us_east_1").enable_cross_zone_load_balancing = true;
    resource(plan, "aws_lb.us_west_2").values.enable_cross_zone_load_balancing =
      true;
  }, "nlb/plan.json");
  const result = against(plan, fixture("nlb/stack.yaml"));
  expect(result.pending).toContainEqual(
    expect.objectContaining({
      setting: "stack.crossZone (us-east-1)",
      where: "aws_lb.us_east_1",
    }),
  );
  expect(result.differences).toContainEqual(
    expect.objectContaining({
      setting: "stack.crossZone (us-west-2)",
      found: true,
      where: "aws_lb.us_west_2",
      attribute: "enable_cross_zone_load_balancing",
    }),
  );
});

test("plan text can't reach the terminal as control characters", async () => {
  const plan = changed((plan) => {
    resource(plan, "aws_launch_template.us_east_1").values.instance_type =
      "m7g.large\u001b[2J";
  });
  const { code, out } = await run(["run", "--plan", "plan.json"], {
    "stack.yaml": stack,
    "plan.json": plan,
  });
  expect(code).toBe(DRIFTED);
  expect(out).not.toContain("\u001b");
});

test.each([
  [
    ["--plan", "plan.json", "--vary", "stack.interval=10,30"],
    "can't go with --set, --vary or --save",
  ],
  [["--plan", "plan.json", "--save"], "can't go with --set, --vary or --save"],
  [["--state", "empty.json"], "is an empty state"],
  [["--plan", "two.json"], "2 accelerators have the tag"],
])("also refuses %j with exit 2", async (args, message) => {
  const two = changed((plan) => {
    const accelerator = resource(
      plan,
      "aws_globalaccelerator_accelerator.proposed",
    );
    plan.planned_values.root_module.resources.push({
      ...accelerator,
      address: "aws_globalaccelerator_accelerator.second",
      name: "second",
    });
  }, "accelerator/plan.json");
  const { code, err } = await run(["run", ...args], {
    "stack.yaml": stack,
    "plan.json": fixture("failover/plan.json"),
    "empty.json": JSON.stringify({ format_version: "1.0" }),
    "two.json": two,
  });
  expect(code).toBe(UNUSABLE);
  expect(err).toContain(message);
});

/** The failover plan with us-east-1's group in six subnets, two in each zone. */
function twoSubnetsAZone(as: "resources" | "data") {
  return changed((plan) => {
    const zones = ["a", "a", "b", "b", "c", "c"];
    const subnets = zones.map((zone, index) => ({
      address:
        as === "data"
          ? `data.aws_subnet.app[${index}]`
          : `aws_subnet.app[${index}]`,
      mode: as === "data" ? "data" : "managed",
      type: "aws_subnet",
      name: "app",
      index,
      values: { availability_zone: `us-east-1${zone}`, region: "us-east-1" },
    }));
    if (as === "data") {
      plan.prior_state = { values: { root_module: { resources: subnets } } };
    } else plan.planned_values.root_module.resources.push(...subnets);
    const config = plan.configuration.root_module.resources.find(
      (each: Json) => each.address === "aws_autoscaling_group.us_east_1",
    );
    const name = as === "data" ? "data.aws_subnet.app" : "aws_subnet.app";
    config.expressions.vpc_zone_identifier = {
      references: [`${name}[*].id`, name],
    };
    const group = resource(plan, "aws_autoscaling_group.us_east_1").values;
    group.vpc_zone_identifier = zones.map((_, index) => `subnet-${index}`);
  });
}

test.each(["resources", "data"] as const)(
  "two subnets in each zone count as one zone, from the subnets' %s",
  (as) => {
    const result = against(twoSubnetsAZone(as));
    expect(result.differences).toEqual([]);
    expect(result.missing.map(({ setting }) => setting)).not.toContain(
      "stack.regions (us-east-1)",
    );
    // The file's 4 a zone, from 12 over the subnets' 3 zones, not 6 subnets.
    const file = stack.replace("targetsPerZone: 4", "targetsPerZone: 2");
    expect(against(twoSubnetsAZone(as), file).differences).toContainEqual(
      expect.objectContaining({
        setting: "stack.targetsPerZone (us-east-1)",
        found: 4,
        attribute: "min_size 12 over 3 zones",
      }),
    );
  },
);

test("subnets from outside the plan leave the zones uncompared, but not the total", () => {
  const result = checked("failover/plan.json", "failover/stack.yaml");
  expect(result.missing).toContainEqual({
    setting: "stack.regions (us-east-1)",
    why: "aws_autoscaling_group.us_east_1 takes its subnets from outside the plan, which doesn't say what zone each is in",
  });
  const file = stack.replace("targetsPerZone: 4", "targetsPerZone: 5");
  expect(
    against(fixture("failover/plan.json"), file).differences,
  ).toContainEqual(
    expect.objectContaining({
      setting: "stack.targetsPerZone (us-east-1)",
      found: 4,
      attribute: "min_size 12 over 3 zones, as in the file",
    }),
  );
});
