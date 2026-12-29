import type { GlobalRouting } from "./global.ts";
import type { Node, RegionState } from "./load-balancer.ts";
import type { Stream } from "./random.ts";
import type { Stack } from "./types.ts";

/** Enough that one client's timing does not show in the result. */
export const CLIENTS_PER_GROUP = 1000;

/**
 * What each client remembers from DNS: a region, and the addresses of that
 * region's load balancer. It looks each up again only when it has expired.
 */
export class DnsCaches {
  private readonly region: number[];
  private readonly regionUntil: Float64Array;
  private readonly answer: (readonly Node[])[];
  private readonly answerUntil: Float64Array;
  private readonly keeps: number;
  private readonly recordTtl: number;
  private readonly addressTtl: number;
  private readonly routing: GlobalRouting;
  private readonly regions: RegionState[];

  constructor(
    stack: Stack,
    groups: number,
    ignoresTtl: number,
    routing: GlobalRouting,
    regions: RegionState[],
    random: Stream,
  ) {
    this.routing = routing;
    this.regions = regions;
    this.recordTtl =
      stack.global?.type === "Route53"
        ? stack.global.TTL
        : Number.POSITIVE_INFINITY;
    this.addressTtl = stack.loadBalancer.dnsTtl;
    this.keeps = Math.round(ignoresTtl * CLIENTS_PER_GROUP);
    const size = groups * CLIENTS_PER_GROUP;
    this.region = Array.from(
      { length: size },
      (_, i) => routing.choice[Math.floor(i / CLIENTS_PER_GROUP)] as number,
    );
    this.answer = this.region.map((id) => (regions[id] as RegionState).answer);
    // Clients looked names up at different times, so answers expire evenly.
    const expiries = (ttl: number) =>
      new Float64Array(size).map((_, i) => {
        const part = random();
        const keeps = i % CLIENTS_PER_GROUP < this.keeps;
        return keeps || ttl === Number.POSITIVE_INFINITY
          ? Number.POSITIVE_INFINITY
          : part * ttl;
      });
    this.regionUntil = expiries(this.recordTtl);
    this.answerUntil = expiries(this.addressTtl);
  }

  /** The load balancer nodes this client may connect to. */
  resolve(group: number, client: number, now: number): readonly Node[] {
    const i = group * CLIENTS_PER_GROUP + client;
    let moved = false;
    if (now >= (this.regionUntil[i] as number)) {
      this.regionUntil[i] = now + this.recordTtl;
      const region = this.routing.choice[group] as number;
      moved = region !== this.region[i];
      this.region[i] = region;
    }
    if (moved || now >= (this.answerUntil[i] as number)) {
      this.answerUntil[i] = now + this.addressTtl;
      const region = this.regions[this.region[i] as number] as RegionState;
      this.answer[i] = region.answer;
    }
    return this.answer[i] as readonly Node[];
  }
}
