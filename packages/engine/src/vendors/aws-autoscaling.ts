import type { AutoScaling } from "../engine/types.ts";
import type { Behaviour } from "./behaviour.ts";

const GUIDE = "https://docs.aws.amazon.com/autoscaling/ec2/userguide";
const checkedOn = "2026-12-20";

/** What a new group gets, apart from its size. */
export const AUTO_SCALING_DEFAULTS: Omit<AutoScaling, "maxPerZone"> = {
  TargetValue: 50,
  boot: 60,
  HealthCheckType: "EC2",
};

export const AUTO_SCALING_BEHAVIOUR: readonly Behaviour[] = [
  {
    rule: "A target tracking policy adds capacity after three one-minute data points in a row above the target, and removes it only after fifteen below. A run is shorter than that, so it never scales in.",
    label: "approximated",
    source: `${GUIDE}/as-scaling-target-tracking.html`,
    checkedOn,
  },
  {
    rule: "The new capacity is the current one times the metric over the target, rounded up, and never above the maximum.",
    label: "approximated",
    source: `${GUIDE}/as-scaling-target-tracking.html`,
    checkedOn,
  },
  {
    rule: "An instance that is still warming up counts for nothing in the group's metric. We treat one as warm once the load balancer has it healthy. One that is off or hung sends no metric, and one whose process died reports the little CPU it uses.",
    label: "approximated",
    source: `${GUIDE}/as-scaling-target-tracking.html`,
    checkedOn,
  },
  {
    rule: "CPU utilisation is the share of a target's slots in use over the minute.",
    label: "approximated",
    source: `${GUIDE}/as-scaling-target-tracking.html`,
    checkedOn,
  },
  {
    rule: "The group launches in the zone with the fewest instances, and in another zone when a launch there fails.",
    label: "documented",
    source: `${GUIDE}/ec2-auto-scaling-availability-zone-balanced.html`,
    checkedOn,
  },
  {
    rule: "An unhealthy instance is replaced. With ELB health checks, that includes one the load balancer reports unhealthy.",
    label: "documented",
    source: `${GUIDE}/ec2-auto-scaling-health-checks.html`,
    checkedOn,
  },
  {
    rule: "A new instance has a 300 s grace period before ELB health checks count, the default when the console creates a group.",
    label: "documented",
    source: `${GUIDE}/health-check-grace-period.html`,
    checkedOn,
  },
  {
    rule: "The group looks at health once a minute, and replaces an instance by terminating it, then launching another.",
    label: "approximated",
    source: `${GUIDE}/ec2-auto-scaling-health-checks.html`,
    checkedOn,
  },
  {
    rule: "EC2 health checks see an instance that is stopped or terminated, not a process that died on a running one. Behind a lost zone, they see nothing.",
    label: "approximated",
    source: `${GUIDE}/ec2-auto-scaling-health-checks.html`,
    checkedOn,
  },
];
