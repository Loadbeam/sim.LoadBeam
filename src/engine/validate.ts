import type { Scenario, Stack } from "./types.ts";

/** A configuration the engine will not run. The message is shown to users. */
export class InvalidScenario extends Error {
  override name = "InvalidScenario";
}

export const LIMITS = { zones: 3, targets: 60, duration: 20 * 60 };

function range(
  name: string,
  value: number,
  min: number,
  max: number,
  kind: "whole" | "any" = "any",
) {
  const valid =
    kind === "whole" ? Number.isInteger(value) : !Number.isNaN(value);
  if (!valid || value < min || value > max) {
    const number = kind === "whole" ? "a whole number" : "a number";
    throw new InvalidScenario(
      `${name} must be ${number} from ${min} to ${max}, not ${value}.`,
    );
  }
}

export function validate(scenario: Scenario, stack: Stack): void {
  const { loadBalancer, zones, target } = stack;
  range("Seed", scenario.seed, 0, 0xffffffff, "whole");
  range("Duration in seconds", scenario.duration, 1, LIMITS.duration, "whole");
  range("Number of client groups", scenario.clients.length, 1, 20, "whole");
  for (const { name, requestsPerSecond } of scenario.clients) {
    range(`Requests per second from ${name}`, requestsPerSecond, 0.1, 1e6);
  }

  range("Number of zones", zones.length, 1, LIMITS.zones, "whole");
  for (const zone of zones) {
    range(`Targets in ${zone.name}`, zone.targets, 0, LIMITS.targets, "whole");
  }
  const targets = zones.reduce((sum, zone) => sum + zone.targets, 0);
  range("Number of targets", targets, 1, LIMITS.targets, "whole");
  range("Slots per target", target.slots, 1, 10_000, "whole");
  range("Queue per target", target.queue, 0, 100_000, "whole");
  range("Median service time in ms", target.medianMs, 0.1, 60_000);
  range("p99 service time in ms", target.p99Ms, target.medianMs, 600_000);

  // Ranges from the ALB documentation, linked in src/vendors/aws-alb.ts.
  const check = loadBalancer.healthCheck;
  const whole = (name: keyof typeof check, min: number, max: number) =>
    range(name, check[name], min, max, "whole");
  whole("HealthCheckIntervalSeconds", 5, 300);
  whole("HealthCheckTimeoutSeconds", 2, 120);
  whole("UnhealthyThresholdCount", 2, 10);
  whole("HealthyThresholdCount", 2, 10);
  if (check.HealthCheckTimeoutSeconds >= check.HealthCheckIntervalSeconds) {
    throw new InvalidScenario(
      `HealthCheckTimeoutSeconds must be below HealthCheckIntervalSeconds, so that checks do not overlap. They are ${check.HealthCheckTimeoutSeconds} and ${check.HealthCheckIntervalSeconds}.`,
    );
  }
  range("Idle timeout in seconds", loadBalancer.idleTimeout, 1, 4000, "whole");
  range("Connect timeout in seconds", loadBalancer.connectTimeout, 1, 60);

  const downUntil = new Map<number, number>();
  for (const { at, until, targets: hit } of [...scenario.failures].sort(
    (a, b) => a.at - b.at,
  )) {
    range("Failure start", at, 0, scenario.duration);
    if (until !== undefined && !(until > at)) {
      throw new InvalidScenario(
        `A failure must end after it starts, not at ${until} when it starts at ${at}.`,
      );
    }
    for (const index of hit) {
      range("Failed target", index, 0, targets - 1, "whole");
      if (at <= (downUntil.get(index) ?? -1)) {
        throw new InvalidScenario(
          `Target ${index} fails again at ${at} s while it is still down.`,
        );
      }
      downUntil.set(index, until ?? Number.POSITIVE_INFINITY);
    }
  }
}
