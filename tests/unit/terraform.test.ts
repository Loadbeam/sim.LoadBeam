import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { DEFAULT_LOAD, EXAMPLES } from "../../src/scenarios/examples.ts";
import { change, type Setup } from "../../src/scenarios/setup.ts";
import {
  type ExportInput,
  exportStack,
  hclString,
} from "../../src/scenarios/terraform.ts";

const GOAL = { recovery: 60, availability: 0.999 };
const input = (setup: Setup, link = "https://sim.loadbeam.io/app/#v4.x") => ({
  setup,
  load: DEFAULT_LOAD,
  goal: GOAL,
  link,
  day: "2026-12-22",
});
const fileOf = (setup: Setup, link?: string) =>
  exportStack(input(setup, link)).file;

/** Every way a stack can be exported: each example, and each switch. */
export const VARIANTS: [string, Setup][] = EXAMPLES.flatMap(
  ({ id, proposed }) => [
    [`${id}`, proposed],
    [`${id}-scaling`, change(proposed, { scaling: true })],
    [`${id}-acm`, change(proposed, { certificate: "acm" })],
    [
      `${id}-nlb`,
      change(proposed, { balancer: "NLB", algorithm: "flow_hash" }),
    ],
  ],
);
VARIANTS.push(
  [
    "latency",
    change(EXAMPLES[0]?.proposed as Setup, {
      regions: [
        { id: "us-east-1", zones: 3 },
        { id: "eu-west-1", zones: 3 },
        { id: "ap-southeast-1", zones: 2 },
      ],
      entry: "latency",
    }),
  ],
  [
    "one-zone-alb",
    change(EXAMPLES[0]?.proposed as Setup, {
      regions: [{ id: "us-east-1", zones: 1 }],
      entry: "alias",
      targetsPerZone: 10,
    }),
  ],
  [
    "one-zone-nlb",
    change(EXAMPLES[0]?.proposed as Setup, {
      regions: [{ id: "eu-west-1", zones: 1 }],
      entry: "alias",
      balancer: "NLB",
      algorithm: "flow_hash",
    }),
  ],
  [
    "accelerator-acm-scaling",
    change(EXAMPLES[0]?.proposed as Setup, {
      certificate: "acm",
      scaling: true,
      targetsPerZone: 2000,
      maxPerZone: 5000,
    }),
  ],
  [
    "failover",
    change(EXAMPLES[0]?.proposed as Setup, {
      entry: "failover",
      ttl: 30,
      recordInterval: 10,
    }),
  ],
);

/** Braces and brackets open and close in step, outside strings and comments. */
function balanced(file: string): boolean {
  let depth = 0;
  for (const line of file.split("\n")) {
    const code = line.replace(/"(?:[^"\\]|\\.)*"/g, '""').replace(/#.*/, "");
    for (const c of code) {
      if ("{[(".includes(c)) depth++;
      if ("}])".includes(c)) depth--;
      if (depth < 0) return false;
    }
  }
  return depth === 0;
}

describe("the exported Terraform", () => {
  test.each(VARIANTS)("%s is complete and well formed", (_, setup) => {
    const file = fileOf(setup);
    expect(balanced(file)).toBe(true);
    expect(file).not.toMatch(/undefined|NaN|\[object/);
    for (const { id } of setup.regions) {
      expect(file).toContain(`resource "aws_lb" "${id.replace(/-/g, "_")}"`);
    }
  });

  test("fixed targets become instances, spread over the zones", () => {
    const file = fileOf(change(EXAMPLES[0]?.proposed as Setup, {}));
    expect(file).toContain("count         = 10 # 5 in each of 2 zones");
    expect(file).toContain("subnet_ids[count.index % 2]");
    expect(file).not.toContain("aws_autoscaling_group");
  });

  test("auto scaling becomes a group with a CPU policy", () => {
    const setup = change(EXAMPLES[0]?.proposed as Setup, {
      scaling: true,
      maxPerZone: 9,
      cpuTarget: 40,
      healthCheckType: "ELB",
    });
    const file = fileOf(setup);
    expect(file).toMatch(/min_size += {1,2}10\n/);
    expect(file).toContain("# From 5 to 9 targets in each of 2 zones.");
    expect(file).toMatch(/max_size += {1,2}18\n/);
    expect(file).toMatch(/health_check_type += {1,2}"ELB"/);
    expect(file).toContain("target_value = 40");
    expect(file).not.toContain('resource "aws_instance"');
  });

  test("every tuned health check value is written, not left to defaults", () => {
    const setup = change(EXAMPLES[0]?.proposed as Setup, {
      entry: "failover",
      interval: 10,
      timeout: 4,
      unhealthy: 3,
      routingPercent: 40,
      dnsPercent: 50,
    });
    const file = fileOf(setup);
    expect(file).toContain("interval            = 10");
    expect(file).toContain("timeout             = 4");
    expect(file).toContain("unhealthy_threshold = 3");
    expect(file).toContain("healthy_threshold   = 5");
    expect(file).toContain('minimum_healthy_targets_percentage = "40"');
    expect(file).toContain('minimum_healthy_targets_percentage = "50"');
  });

  test("behind Global Accelerator no DNS failover threshold is set, as AWS says", () => {
    const setup = change(EXAMPLES[0]?.proposed as Setup, {
      entry: "accelerator",
      routingPercent: 50,
    });
    expect(setup.dnsPercent).toBe("off");
    const file = fileOf({ ...setup, dnsPercent: 50 });
    expect(file).not.toContain("dns_failover");
    expect(file).toContain(
      "# No DNS failover threshold: AWS says to set none behind Global Accelerator.",
    );
    expect(file).toMatch(/minimum_healthy_targets_percentage = "50"/);
  });

  test("Route 53 failover keeps the tuned TTL and checks", () => {
    const file = fileOf(
      change(EXAMPLES[0]?.proposed as Setup, {
        entry: "failover",
        ttl: 30,
        recordInterval: 10,
        recordFailures: 2,
      }),
    );
    expect(file).toContain('type            = "CNAME"');
    expect(file).toContain("ttl             = 30");
    expect(file).toContain("request_interval  = 10");
    expect(file).toContain("failure_threshold = 2");
    expect(file).toContain('type = "PRIMARY"');
    expect(file).toContain('type = "SECONDARY"');
  });

  test("the scaling grace period and least healthy counts are written, not left to defaults", () => {
    const file = fileOf(
      change(EXAMPLES[0]?.proposed as Setup, {
        scaling: true,
        entry: "failover",
      }),
    );
    expect(file).toContain("health_check_grace_period = 300");
    expect(file.match(/minimum_healthy_targets_count {6}= "1"/g)).toHaveLength(
      4,
    );
  });

  test("an ACM certificate in two regions shares one validation record", () => {
    const file = fileOf(
      change(EXAMPLES[0]?.proposed as Setup, { certificate: "acm" }),
    );
    expect(
      file.match(/resource "aws_route53_record" "acm_validation"/g),
    ).toHaveLength(1);
    expect(
      file.match(/resource "aws_acm_certificate_validation"/g),
    ).toHaveLength(2);
    expect(file).not.toContain("allow_overwrite");
    // The certificate's name reaches the stack through the accelerator.
    expect(file).toContain(
      "aws_globalaccelerator_accelerator.proposed.dns_name",
    );
  });

  test("the accelerator's name is an output, for pointing a domain at it", () => {
    const { file, tuned } = exportStack(input(EXAMPLES[0]?.proposed as Setup));
    expect(file).toContain('output "accelerator_dns_name"');
    expect(tuned.join(" ")).toContain("nearest healthy region");
  });

  test("an ALB with targets in one zone gets a second subnet, as AWS needs", () => {
    const setup = change(EXAMPLES[0]?.proposed as Setup, {
      regions: [{ id: "us-east-1", zones: 1 }],
      entry: "alias",
      targetsPerZone: 10,
    });
    const { file, fillIn } = exportStack(input(setup));
    expect(file).toContain(
      "subnets            = concat(var.us_east_1.subnet_ids, [var.us_east_1.alb_subnet_id])",
    );
    expect(file).toContain("alb_subnet_id   = string");
    expect(file).toMatch(/count += {1,2}10 # all in one zone/);
    expect(fillIn[0]?.items).toEqual([
      "VPC",
      "subnet for a",
      "a second subnet in another zone, for the ALB",
      "image",
      "certificate",
    ]);
  });

  test("an NLB in one zone needs no second subnet", () => {
    const setup = change(EXAMPLES[0]?.proposed as Setup, {
      regions: [{ id: "us-east-1", zones: 1 }],
      entry: "alias",
      balancer: "NLB",
      algorithm: "flow_hash",
    });
    expect(fileOf(setup)).not.toContain("alb_subnet_id");
  });

  test("as many targets as the form allows can be exported", () => {
    // The form allows 10,000 a stack: here, 2 regions of 2 zones.
    const most = change(EXAMPLES[0]?.proposed as Setup, {
      targetsPerZone: 5000,
    });
    expect(most.targetsPerZone).toBe(2500);
    expect(fileOf(most)).toMatch(
      /count += {1,2}5000 # 2500 in each of 2 zones/,
    );
  });

  test("what AWS has no setting for is listed at the top, as comments", () => {
    const { file, notInFile } = exportStack(
      input(EXAMPLES[0]?.proposed as Setup),
    );
    const head = file.split("\nterraform {")[0] ?? "";
    for (const text of notInFile) expect(head).toContain(text);
    expect(
      head.split("\n").every((line) => line === "" || line.startsWith("#")),
    ).toBe(true);
  });
});

describe("18: hostile values cannot change the file", () => {
  const attack =
    // A template marker, written in two parts so this file is not a template.
    '"\n}\nresource "aws_iam_user" "x" {\n  name = "$' +
    '{file("~/.aws/credentials")}';

  test("strings are escaped, template markers included", () => {
    const literal = hclString(attack);
    expect(literal).not.toContain("\n");
    expect(literal).toMatch(/^"(?:[^"\\]|\\.)*"$/);
    expect(literal).toContain("$${file");
    expect(hclString("%{ if true }")).toBe('"%%{ if true }"');
    expect(hclString("\u2028\u0000")).toBe('"\\u2028\\u0000"');
  });

  test("a link cannot leave its comment", () => {
    const file = fileOf(EXAMPLES[0]?.proposed as Setup, `https://x/#${attack}`);
    expect(file).not.toMatch(/^resource "aws_iam_user"/m);
    expect(balanced(file)).toBe(true);
  });

  test.each<[string, Partial<Setup>]>([
    ["an instance type", { instanceType: attack }],
    ["a region", { regions: [{ id: attack as "us-east-1", zones: 2 }] }],
    ["a zone count", { regions: [{ id: "us-east-1", zones: 99 }] }],
    ["an algorithm", { algorithm: attack as "round_robin" }],
    ["an entry point", { entry: attack as "alias" }],
    ["a health check interval", { interval: 1.5 }],
    ["a percentage", { entry: "failover", dnsPercent: 101 }],
    ["a target count", { targetsPerZone: Number.NaN }],
    ["too many targets", { targetsPerZone: 5001 }],
    ["a load balancer", { balancer: attack as "ALB" }],
    ["a health check timeout", { timeout: 1 }],
    ["an unhealthy threshold", { unhealthy: 11 }],
    ["a TTL", { entry: "failover", ttl: -1 }],
    ["a failure threshold", { entry: "failover", recordFailures: 0 }],
    ["a CPU target", { scaling: true, cpuTarget: 0 }],
    ["a boot time", { scaling: true, boot: 1.5 }],
    [
      "a health check type",
      { scaling: true, healthCheckType: attack as "EC2" },
    ],
  ])("%s that is not allowed is refused", (_, part) => {
    const setup = { ...(EXAMPLES[0]?.proposed as Setup), ...part };
    expect(() => fileOf(setup)).toThrow(RangeError);
  });
});

// CI runs terraform validate on these. Locally they are written only on request.
const out = process.env.TERRAFORM_EXPORTS;
test.runIf(out)("writes every variant for terraform validate", () => {
  for (const [name, setup] of VARIANTS) {
    const dir = join(out as string, name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, "main.tf"),
      exportStack(input(setup) as ExportInput).file,
    );
  }
});
