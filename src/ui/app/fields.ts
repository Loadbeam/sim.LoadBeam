import { REGION_IDS, zonesIn } from "../../scenarios/places.ts";
import { offeredTypes, RANGES, type Setup } from "../../scenarios/setup.ts";

type Value = Setup[keyof Setup];

export interface Field {
  key: keyof Setup;
  /** Short, for the panel. */
  label: string;
  /** What AWS calls it, when that differs. */
  vendor?: string;
  help: string;
  docs?: string;
  unit?: string;
  /** Numbers have a range, and everything else a list. */
  range?: { min: number; max: number; step: number };
  /** A lower maximum for this stack than the range's. */
  most?: (setup: Setup) => number;
  options?: (setup: Setup) => { value: Value; label: string }[];
  /** Left out when the setting does nothing for this stack. */
  applies?: (setup: Setup) => boolean;
}

/** The field's range, with the maximum this stack allows. */
export const rangeOf = (
  range: NonNullable<Field["range"]>,
  field: Field,
  setup: Setup,
) => ({ ...range, max: Math.min(range.max, field.most?.(setup) ?? range.max) });

const AWS = "https://docs.aws.amazon.com";
const ALB = `${AWS}/elasticloadbalancing/latest/application`;
const list =
  (...pairs: [Value, string][]) =>
  () =>
    pairs.map(([value, label]) => ({ value, label }));
const percentages = list(["off", "Off"], [25, "25%"], [50, "50%"], [75, "75%"]);
const usesRoute53 = ({ entry }: Setup) =>
  entry === "failover" || entry === "latency";
const scales = ({ scaling }: Setup) => scaling;
const SCALING = `${AWS}/autoscaling/ec2/userguide`;

const FIELDS = {
  region: {
    label: "Main region",
    help: "Where the stack runs, and the region the failures hit.",
    options: () => REGION_IDS.map((id) => ({ value: id, label: id })),
  },
  second: {
    label: "Second region",
    help: "A copy of the same stack in another region.",
    options: ({ region }: Setup) => [
      { value: "", label: "None" },
      ...REGION_IDS.filter((id) => id !== region).map((id) => ({
        value: id,
        label: id,
      })),
    ],
  },
  zones: {
    label: "Zones per region",
    help: "Availability zones with targets and a load balancer node. Regions have 3 to 6, and a stack can use as many as its regions have.",
    range: RANGES.zones,
    most: ({ region, second }: Setup) =>
      second === "" ? zonesIn(region) : zonesIn(region, second),
  },
  targetsPerZone: {
    label: "Targets per zone",
    help: "Instances behind the load balancer in each zone. A stack can have up to 10,000. Above 60, each one drawn stands for a group of identical targets, and a failure of one target hits its whole group.",
    range: RANGES.targetsPerZone,
  },
  capacity: {
    label: "Requests/s per target",
    help: "What one target can serve. Load test yours, because it decides whether the rest can cope when some fail. Another instance type scales it.",
    range: RANGES.capacity,
  },
  instanceType: {
    label: "Instance type",
    help: "M, C and R types of the latest two Graviton, Intel and AMD generations that every region of the stack offers. Changes the cost, and scales the requests per target with the vCPUs. That holds when the CPU is the limit and the app uses every core. If not, set the requests yourself.",
    options: (setup: Setup) =>
      offeredTypes(setup).map((type) => ({ value: type, label: type })),
  },
  scaling: {
    label: "Auto scaling",
    help: "An Auto Scaling group in each region that tracks average CPU. Targets per zone is where it starts and its minimum.",
    docs: `${SCALING}/as-scaling-target-tracking.html`,
    options: list([false, "Off"], [true, "On"]),
  },
  maxPerZone: {
    label: "Most per zone",
    vendor: "MaxSize",
    help: "The most targets it runs in one zone. AWS sets the maximum for the whole group, which is this times the zones. With large fleets it launches in groups.",
    docs: `${SCALING}/asg-capacity-limits.html`,
    range: RANGES.maxPerZone,
    applies: scales,
  },
  cpuTarget: {
    label: "CPU target",
    vendor: "TargetValue",
    unit: "%",
    help: "Average CPU to keep. After three minutes above it, the group adds targets. It removes them only after fifteen minutes below, longer than a run.",
    docs: `${SCALING}/as-scaling-target-tracking.html`,
    range: RANGES.cpuTarget,
    applies: scales,
  },
  boot: {
    label: "Boot time",
    unit: "s",
    help: "From launch until a new target answers its first health check. Measure yours: it includes starting the app.",
    docs: `${SCALING}/ec2-auto-scaling-default-instance-warmup.html`,
    range: RANGES.boot,
    applies: scales,
  },
  healthCheckType: {
    label: "Replaces",
    vendor: "HealthCheckType",
    help: "EC2 replaces instances that stop running. ELB also replaces those the load balancer finds unhealthy, after a 300 s grace period.",
    docs: `${SCALING}/ec2-auto-scaling-health-checks.html`,
    options: list(["EC2", "Stopped (EC2)"], ["ELB", "Unhealthy (ELB)"]),
    applies: scales,
  },
  certificate: {
    label: "Certificate",
    help: "ACM renews the certificates it issued. It never renews imported ones.",
    docs: `${AWS}/acm/latest/userguide/managed-renewal.html`,
    options: list(["imported", "Imported"], ["acm", "ACM issued"]),
  },
  entry: {
    label: "Entry point",
    help: "How clients find a region. Route 53 answers are cached by clients. Global Accelerator has fixed addresses, so it can move them at once.",
    docs: `${AWS}/global-accelerator/latest/dg/introduction-how-it-works.html`,
    options: ({ second }: Setup) => [
      ...(second === ""
        ? [{ value: "alias" as const, label: "Route 53" }]
        : [
            { value: "failover" as const, label: "Route 53 failover" },
            { value: "latency" as const, label: "Route 53 latency" },
          ]),
      { value: "accelerator", label: "Global Accelerator" },
    ],
  },
  balancer: {
    label: "Load balancer",
    help: "An ALB works with requests. An NLB works with connections.",
    docs: `${AWS}/elasticloadbalancing/latest/userguide/how-elastic-load-balancing-works.html`,
    options: list(["ALB", "ALB"], ["NLB", "NLB"]),
  },
  algorithm: {
    label: "Algorithm",
    vendor: "load_balancing.algorithm.type",
    help: "Round robin takes turns. Least outstanding requests prefers the target with the fewest open requests, so it avoids slow ones.",
    docs: `${ALB}/edit-target-group-attributes.html`,
    options: list(
      ["round_robin", "Round robin"],
      ["least_outstanding_requests", "Least outstanding"],
    ),
    applies: ({ balancer }: Setup) => balancer === "ALB",
  },
  crossZone: {
    label: "Cross-zone",
    vendor: "load_balancing.cross_zone.enabled",
    help: "On, every node uses targets in all zones. Off, each uses only its own zone.",
    docs: `${AWS}/elasticloadbalancing/latest/userguide/how-elastic-load-balancing-works.html`,
    options: list([true, "On"], [false, "Off"]),
  },
  interval: {
    label: "Check interval",
    vendor: "HealthCheckIntervalSeconds",
    unit: "s",
    help: "Time between health checks of a target. Shorter finds failures sooner, and makes a slow target easier to mistake for a dead one.",
    docs: `${ALB}/target-group-health-checks.html`,
    range: RANGES.interval,
  },
  timeout: {
    label: "Check timeout",
    vendor: "HealthCheckTimeoutSeconds",
    unit: "s",
    help: "How long a check waits for an answer. It must be below the interval.",
    docs: `${ALB}/target-group-health-checks.html`,
    range: RANGES.timeout,
  },
  unhealthy: {
    label: "Failures to remove",
    vendor: "UnhealthyThresholdCount",
    help: "Failed checks in a row before a target is removed.",
    docs: `${ALB}/target-group-health-checks.html`,
    range: RANGES.unhealthy,
  },
  routingPercent: {
    label: "Routing failover",
    vendor: "unhealthy_state_routing.minimum_healthy_targets.percentage",
    help: "With fewer healthy targets than this, traffic goes to unhealthy ones too.",
    docs: `${ALB}/load-balancer-target-groups.html`,
    options: percentages,
  },
  dnsPercent: {
    label: "DNS failover",
    vendor: "dns_failover.minimum_healthy_targets.percentage",
    help: "With fewer healthy targets than this, the zone leaves DNS.",
    docs: `${ALB}/load-balancer-target-groups.html`,
    options: percentages,
  },
  recordInterval: {
    label: "Route 53 interval",
    vendor: "RequestInterval",
    help: "Time between checks from each Route 53 checker. Every 10 s costs extra.",
    docs: `${AWS}/Route53/latest/DeveloperGuide/dns-failover-determining-health-of-endpoints.html`,
    options: list([30, "30 s"], [10, "10 s"]),
    applies: usesRoute53,
  },
  recordFailures: {
    label: "Route 53 failures",
    vendor: "FailureThreshold",
    help: "Failed checks in a row before a checker calls a region unhealthy.",
    docs: `${AWS}/Route53/latest/APIReference/API_HealthCheckConfig.html`,
    range: RANGES.recordFailures,
    applies: usesRoute53,
  },
  ttl: {
    label: "DNS TTL",
    vendor: "TTL",
    unit: "s",
    help: "How long clients keep an answer. After a failover they use the dead region until it runs out.",
    docs: `${AWS}/prescriptive-guidance/latest/dynamodb-global-tables/route-53-request-routing.html`,
    range: RANGES.ttl,
    applies: usesRoute53,
  },
} satisfies Record<keyof Setup, Omit<Field, "key">>;

export const field = (key: keyof Setup): Field => ({ key, ...FIELDS[key] });

export const SECTIONS: { title: string; keys: (keyof Setup)[] }[] = [
  { title: "Where it runs", keys: ["region", "second", "zones"] },
  {
    title: "Stack",
    keys: [
      "entry",
      "balancer",
      "targetsPerZone",
      "instanceType",
      "capacity",
      "certificate",
    ],
  },
  {
    title: "Auto scaling",
    keys: ["scaling", "maxPerZone", "cpuTarget", "boot", "healthCheckType"],
  },
  {
    title: "Health and routing",
    keys: [
      "interval",
      "timeout",
      "unhealthy",
      "algorithm",
      "crossZone",
      "routingPercent",
      "dnsPercent",
      "recordInterval",
      "recordFailures",
      "ttl",
    ],
  },
];

/** The settings that can change how each failure ends. */
const TUNING: Record<string, (keyof Setup)[]> = {
  target: ["interval", "unhealthy"],
  slow: ["algorithm", "interval"],
  most: ["routingPercent", "targetsPerZone", "interval"],
  zone: ["zones", "targetsPerZone", "interval"],
  region: ["second", "entry", "interval", "recordInterval", "ttl"],
  surge: ["targetsPerZone", "instanceType", "scaling", "cpuTarget"],
  certificate: ["certificate"],
  own: ["zones", "second", "entry", "interval"],
};

export function tuning(failure: string, setup: Setup): Field[] {
  return (TUNING[failure] ?? [])
    .map(field)
    .filter(({ applies }) => applies?.(setup) ?? true);
}

/** A value as people read it, such as "10 s" or "Global Accelerator". */
export function display({ key, options, unit }: Field, setup: Setup): string {
  const value = setup[key];
  const named = options?.(setup).find((option) => option.value === value);
  return named?.label ?? (unit ? `${value} ${unit}` : String(value));
}
