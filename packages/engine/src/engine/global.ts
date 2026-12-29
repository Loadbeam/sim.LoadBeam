import type { RegionState } from "./load-balancer.ts";
import type { ClientGroup, Route53, Stack, TimelineEvent } from "./types.ts";

/** Global Accelerator tries this many regions before it fails open. */
const REGIONS_TRIED = 3;

/** Which region each client group is sent to, given what is known to be up. */
export class GlobalRouting {
  /** By client group. What DNS or the accelerator would answer now. */
  readonly choice: number[];
  private readonly up: boolean[];
  private readonly order: number[][];

  constructor(stack: Stack, clients: readonly ClientGroup[]) {
    this.up = stack.regions.map(() => true);
    this.order = clients.map(({ roundTripMs }) => {
      const order = stack.regions.map((_, id) => id);
      if (
        stack.global?.type === "Route53" &&
        stack.global.policy === "failover"
      )
        return order;
      const distance = (id: number) =>
        roundTripMs[stack.regions[id]?.name ?? ""] ?? 0;
      order.sort((a, b) => distance(a) - distance(b) || a - b);
      return stack.global?.type === "GlobalAccelerator"
        ? order.slice(0, REGIONS_TRIED)
        : order;
    });
    this.choice = this.order.map((order) => order[0] as number);
  }

  /** Returns false when nothing changed. */
  set(region: number, up: boolean): boolean {
    if (this.up[region] === up) return false;
    this.up[region] = up;
    this.order.forEach((order, group) => {
      // With nothing healthy, both services act as if everything were.
      this.choice[group] =
        order.find((id) => this.up[id]) ?? (order[0] as number);
    });
    return true;
  }
}

/** Route 53's checkers for one region. They do not coordinate. */
export class RecordHealth {
  private readonly healthy: boolean[];
  private readonly streak: number[];
  private readonly region: RegionState;
  private readonly settings: Route53;

  constructor(region: RegionState, settings: Route53) {
    this.region = region;
    this.settings = settings;
    this.healthy = Array<boolean>(settings.checkers).fill(true);
    this.streak = Array<number>(settings.checkers).fill(0);
  }

  judge(
    checker: number,
    passed: boolean,
    now: number,
    routing: GlobalRouting,
    events: TimelineEvent[],
  ): void {
    if (passed === this.healthy[checker]) {
      this.streak[checker] = 0;
      return;
    }
    const { FailureThreshold, checkers, healthyShare } = this.settings;
    this.streak[checker] = (this.streak[checker] as number) + 1;
    if ((this.streak[checker] as number) < FailureThreshold) return;
    this.healthy[checker] = passed;
    this.streak[checker] = 0;
    const share = this.healthy.filter(Boolean).length / checkers;
    const up = share > healthyShare;
    if (routing.set(this.region.id, up)) {
      events.push({
        at: now,
        kind: up ? "recordRestored" : "recordWithdrawn",
        region: this.region.id,
        node: null,
        target: null,
        setting: "FailureThreshold",
        value: FailureThreshold,
      });
    }
  }
}
