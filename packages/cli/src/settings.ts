// Every setting in a stack file, by its path, for explain, --set and --vary.
// The stack's settings come from the simulator's own fields, so the command
// line describes them in the same words the panel does.
import { field, SECTIONS as PANEL } from "@loadbeam/cockpit/fields.ts";
import { DEFAULT_LOAD } from "@loadbeam/engine/scenarios/examples.ts";
import { FAILURES, MOST_COUNT } from "@loadbeam/engine/scenarios/failures.ts";
import { DEFAULT_SETUP, type Setup } from "@loadbeam/engine/scenarios/setup.ts";
import { AWS_PRICES } from "@loadbeam/engine/vendors/aws-prices.ts";

export type Value = string | number | boolean;

export interface Setting {
  /** Where it sits in the file, such as stack.interval. */
  path: string;
  label: string;
  help: string;
  /** What AWS calls it. */
  aws?: string | undefined;
  /** The Terraform resource and argument that hold it. */
  terraform?: string | undefined;
  /** Values it takes, as people read them. */
  values: string;
  default?: string;
  related?: string[] | undefined;
  /** A number, one of a list, or something only the file can hold. */
  kind: "number" | "choice" | "file";
  min?: number;
  max?: number;
  whole?: boolean;
  choices?: readonly Value[] | undefined;
}

const TG = "aws_lb_target_group";
const ASG = "aws_autoscaling_group";
/** The Terraform the simulator's export writes for each setting. */
const TERRAFORM: Partial<Record<keyof Setup, string>> = {
  regions: "the provider's region, and a subnet in each zone",
  targetsPerZone: `${ASG}, min_size and desired_capacity, this times the zones`,
  instanceType: "aws_launch_template, instance_type",
  scaling: "aws_autoscaling_policy, policy_type TargetTrackingScaling",
  maxPerZone: `${ASG}, max_size, this times the zones`,
  cpuTarget:
    "aws_autoscaling_policy, target_tracking_configuration.target_value",
  boot: `${ASG}, default_instance_warmup`,
  healthCheckType: `${ASG}, health_check_type`,
  certificate: "aws_acm_certificate, or the listener's certificate_arn",
  entry:
    "aws_route53_record routing policy, or aws_globalaccelerator_accelerator",
  balancer: "aws_lb, load_balancer_type",
  algorithm: `${TG}, load_balancing_algorithm_type`,
  crossZone: `${TG}, load_balancing_cross_zone_enabled`,
  interval: `${TG}, health_check.interval`,
  timeout: `${TG}, health_check.timeout`,
  unhealthy: `${TG}, health_check.unhealthy_threshold`,
  routingPercent: `${TG}, target_group_health.unhealthy_state_routing.minimum_healthy_targets_percentage`,
  dnsPercent: `${TG}, target_group_health.dns_failover.minimum_healthy_targets_percentage`,
  recordInterval: "aws_route53_health_check, request_interval",
  recordFailures: "aws_route53_health_check, failure_threshold",
  ttl: "aws_route53_record, ttl",
};

/** Settings that act together, so changing one is worth checking the others. */
const RELATED: Partial<Record<keyof Setup, (keyof Setup)[]>> = {
  targetsPerZone: ["capacity", "scaling"],
  capacity: ["targetsPerZone", "instanceType"],
  instanceType: ["capacity"],
  scaling: ["maxPerZone", "cpuTarget", "boot"],
  maxPerZone: ["scaling", "targetsPerZone"],
  cpuTarget: ["scaling", "boot"],
  boot: ["scaling", "cpuTarget"],
  healthCheckType: ["scaling", "interval"],
  entry: ["ttl", "recordInterval"],
  balancer: ["algorithm", "crossZone"],
  algorithm: ["balancer"],
  interval: ["unhealthy", "timeout"],
  timeout: ["interval"],
  unhealthy: ["interval"],
  routingPercent: ["dnsPercent"],
  dnsPercent: ["routingPercent", "entry"],
  recordInterval: ["recordFailures", "ttl"],
  recordFailures: ["recordInterval"],
  ttl: ["entry", "recordInterval"],
};

/** What each choice may be, as the stack file's reader accepts it. */
const CHOICES: Partial<Record<keyof Setup, readonly Value[]>> = {
  instanceType: Object.keys(AWS_PRICES.regions["us-east-1"]?.instances ?? {}),
  scaling: [false, true],
  healthCheckType: ["EC2", "ELB"],
  certificate: ["imported", "acm"],
  entry: ["alias", "failover", "latency", "accelerator"],
  balancer: ["ALB", "NLB"],
  algorithm: ["round_robin", "least_outstanding_requests", "flow_hash"],
  crossZone: [true, false],
  routingPercent: ["off", 25, 50, 75],
  dnsPercent: ["off", 25, 50, 75],
  recordInterval: [30, 10],
};

/**
 * What the simulator's form does for you, a stack file leaves to you. These
 * say so, after the form's own help.
 */
const FILE_NOTES: Partial<Record<keyof Setup, string>> = {
  entry:
    " With one region, alias. With two, failover or latency. With more, latency. Any number can use accelerator.",
  capacity:
    " It is per target on stack.instanceType, and it doesn't change when you edit the type by hand. Change both together, or run loadbeam run --set stack.instanceType=<type> --save, which scales it by the vCPUs.",
  instanceType:
    " Editing it by hand leaves stack.capacity as it is: see loadbeam explain stack.capacity.",
};

/** 1000000 as 1,000,000. */
const big = (value: number) => value.toLocaleString("en");

function stackSetting(key: keyof Setup): Setting {
  const about = field(key);
  const path = `stack.${key}`;
  const common = {
    path,
    label: about.label,
    // The form rescales capacity with the type; a file leaves that to you.
    help: `${key === "capacity" ? about.help.replace(" Another instance type scales it.", "") : about.help}${FILE_NOTES[key] ?? ""}`,
    aws: about.vendor,
    terraform: TERRAFORM[key],
    related: RELATED[key]?.map((other) => `stack.${other}`),
  };
  const fallback = DEFAULT_SETUP[key];
  if (key === "regions") {
    return {
      ...common,
      values:
        "a list of 1 to 4 regions, each with its id and zones, the main one first",
      default: "us-east-1, 2 zones",
      kind: "file",
    };
  }
  if (key === "algorithm") {
    return {
      ...common,
      values:
        "round_robin, least_outstanding_requests (ALB); flow_hash (NLB, set for you)",
      default: String(fallback),
      kind: "choice",
      choices: CHOICES.algorithm,
    };
  }
  if (about.range) {
    const { min, max } = about.range;
    return {
      ...common,
      values: `${big(min)} to ${big(max)}${about.unit ? `, ${about.unit === "%" ? "%" : `in ${about.unit === "s" ? "seconds" : about.unit}`}` : ""}`,
      default: typeof fallback === "number" ? big(fallback) : String(fallback),
      kind: "number",
      min,
      max,
      whole: true,
    };
  }
  const choices = CHOICES[key] ?? [];
  return {
    ...common,
    values:
      key === "instanceType"
        ? "an EC2 type that every region of the stack offers, such as m7g.large"
        : choices.map(String).join(", "),
    default: String(fallback),
    kind: "choice",
    choices,
  };
}

const ranged = (
  path: string,
  label: string,
  help: string,
  min: number,
  max: number,
  fallback: number,
  whole = true,
  unit = "",
): Setting => ({
  path,
  label,
  help,
  values: `${big(min)} to ${big(max)}${unit}`,
  default: big(fallback),
  kind: "number",
  min,
  max,
  whole,
});

const COUNTED = (kind: string) =>
  `How many ${kind} the failure breaks at once.`;

const OTHERS: Setting[] = [
  ranged(
    "load.traffic",
    "Traffic",
    "Requests a second on a normal day. Find it in CloudWatch: the load balancer's RequestCount on a normal weekday, divided by the seconds in the period. Each failure simulates up to 600,000 requests one by one. With more over the run, traffic and capacity are scaled down together, so targets stay as busy and the results hold, and failed requests are scaled back up.",
    1,
    1_000_000,
    DEFAULT_LOAD.traffic,
  ),
  {
    path: "load.split",
    label: "Where customers are",
    help: "worldwide spreads customers by internet users in each location. own uses the locations and shares in load.shares.",
    values: "worldwide, own",
    default: "worldwide",
    kind: "choice",
    choices: ["worldwide", "own"],
  },
  {
    path: "load.shares",
    label: "Customer locations",
    help: "With split: own, the locations customers are in, each with a share. Shares are proportions, so they need not add up to 100. Each country is one of the locations listed below, also in Customer locations in section 6.4 of the docs.",
    values:
      "a list of locations, each with a country and a share from 0 to 100",
    kind: "file",
    related: ["load.split"],
  },
  ranged(
    "load.peak",
    "Peak",
    "The busiest hour's traffic as a multiple of a normal hour's. Surge failures start from it.",
    1,
    20,
    DEFAULT_LOAD.peak,
    false,
  ),
  ranged(
    "load.responseKb",
    "Response size",
    "The average response, in kilobytes. It changes only the cost, through data transfer: the simulator doesn't slow targets or links for bigger responses.",
    1,
    10_000,
    DEFAULT_LOAD.responseKb,
    true,
    " KB",
  ),
  ranged(
    "goal.recovery",
    "Recover within",
    "Seconds from the failure until errors are back under 1%. A failure that takes longer misses the goal.",
    1,
    270,
    60,
    true,
    " seconds",
  ),
  {
    path: "goal.availability",
    label: "Availability",
    help: "The SLO for the month. The report shows how much of its error budget each failure uses.",
    values: "0.99, 0.999, 0.9995, 0.9999",
    default: "0.999",
    kind: "choice",
    choices: [0.99, 0.999, 0.9995, 0.9999],
  },
  {
    path: "failures",
    label: "Failures",
    help: "The failures to test, each run on its own against the goal.",
    values: `any of ${FAILURES.map(({ id }) => id).join(", ")}, each once, run in the order listed`,
    kind: "file",
    related: ["counts.target", "counts.zone", "counts.region"],
  },
  ranged(
    "counts.target",
    "Targets that crash",
    COUNTED("targets"),
    1,
    MOST_COUNT,
    1,
  ),
  ranged(
    "counts.slow",
    "Targets that slow down",
    COUNTED("targets"),
    1,
    MOST_COUNT,
    1,
  ),
  ranged("counts.zone", "Zones lost", COUNTED("zones"), 1, MOST_COUNT, 1),
  ranged("counts.region", "Regions lost", COUNTED("regions"), 1, MOST_COUNT, 1),
  {
    path: "assumed",
    label: "Assumed values",
    help: "From 0.12 files: settings nobody had measured. Files now leave such values commented out with their defaults instead, as load.traffic, load.peak, stack.capacity and stack.boot may be. Either way, every run warns that its results may not match your service until each is measured and set.",
    values: "a list of setting paths, such as stack.capacity",
    kind: "file",
  },
  {
    path: "engine",
    label: "Engine",
    help: "The simulator engine the results were checked on. A newer loadbeam warns when its engine differs, and --save sets it.",
    values: "a whole number",
    kind: "file",
  },
  {
    path: "apiVersion",
    label: "API version",
    help: "The shape of the file. Later releases keep reading it.",
    values: "loadbeam/v1",
    kind: "file",
  },
];

/** Every setting: the stack's in the panel's order, then the rest. */
export const SETTINGS: readonly Setting[] = [
  ...PANEL.flatMap(({ keys }) => keys).map(stackSetting),
  ...OTHERS,
];

/** The sections of the file, for explain with nothing after it. */
export const SECTIONS: { name: string; label: string }[] = [
  { name: "stack", label: "The stack to test" },
  { name: "load", label: "The traffic, and where customers are" },
  { name: "goal", label: "How fast the stack must recover, and the SLO" },
  { name: "failures", label: "The failures to test" },
  { name: "counts", label: "How many targets, zones or regions each breaks" },
  { name: "assumed", label: "Settings nobody has measured yet" },
  { name: "engine", label: "The engine the results were checked on" },
  { name: "apiVersion", label: "The shape of the file" },
];

/** Letters and digits only, in lower case, so names match however written. */
const plain = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "");

/** The setting a name means: its path, or its AWS name. */
export function findSetting(name: string): Setting | undefined {
  const wanted = plain(name);
  return (
    SETTINGS.find(({ path }) => path === name) ??
    SETTINGS.find(({ path }) => plain(path) === wanted) ??
    SETTINGS.find(({ aws }) => aws !== undefined && plain(aws) === wanted)
  );
}

/** Edits needed to turn one word into the other. */
export function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(
        (row[j] ?? 0) + 1,
        (next[j - 1] ?? 0) + 1,
        (row[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    row = next;
  }
  return row[b.length] ?? 0;
}

/** Up to three settings a mistyped name may have meant, nearest first. */
export function nearest(name: string): Setting[] {
  const wanted = plain(name);
  if (wanted === "") return [];
  const key = (setting: Setting) => plain(setting.path.split(".").at(-1) ?? "");
  // A word inside the AWS name or the label, such as healthcheck, finds it.
  const inside = SETTINGS.filter(
    (setting) =>
      (setting.aws !== undefined && plain(setting.aws).includes(wanted)) ||
      plain(setting.label).includes(wanted) ||
      (wanted.length > 3 && key(setting).includes(wanted)),
  );
  if (inside.length > 0) return inside.slice(0, 3);
  return SETTINGS.map((setting) => ({
    setting,
    away: Math.min(
      distance(wanted, key(setting)),
      distance(wanted, plain(setting.path)),
    ),
  }))
    .filter(({ away }) => away <= Math.max(2, Math.floor(wanted.length / 3)))
    .sort((a, b) => a.away - b.away)
    .slice(0, 3)
    .map(({ setting }) => setting);
}

/** "Did you mean …?" for a name that is no setting, or nothing to add. */
export function didYouMean(name: string): string {
  const near = nearest(name);
  if (near.length === 0) return "";
  const named = near.map(({ path, aws }) => (aws ? `${path} (${aws})` : path));
  const list =
    named.length === 1
      ? named[0]
      : `${named.slice(0, -1).join(", ")} or ${named.at(-1)}`;
  return ` Did you mean ${list}?`;
}
