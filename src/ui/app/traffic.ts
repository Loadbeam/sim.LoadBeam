import type { Result, Stack } from "../../engine/types.ts";

export interface Flow {
  /** Requests a second. */
  sent: number;
  failed: number;
}

/** What one stack is doing at one moment, in requests a second. */
export interface Traffic {
  /** From each client group to each region. */
  toRegion: Flow[][];
  /** From each region's load balancer to each of its zones. */
  toZone: Flow[][];
  total: Flow;
}

/** Averaging a few seconds keeps ribbons from flickering. */
const WINDOW = 3;

export function trafficAt(result: Result, stack: Stack, step: number): Traffic {
  const [clients, targets] = result.links;
  if (!clients || !targets) throw new Error("The result has no links.");
  const steps = clients.sent.length / (clients.from * clients.to);
  const last = Math.max(0, Math.min(steps - 1, Math.floor(step)));
  const first = Math.max(0, last - WINDOW + 1);
  const perSecond = 1 / (last - first + 1) / result.sampleRatio;

  const regionOfNode = stack.regions.flatMap(({ zones }, region) =>
    zones.map(() => region),
  );
  const placeOfTarget = stack.regions.flatMap(({ zones }, region) =>
    zones.flatMap((zone, i) =>
      Array.from({ length: zone.targets }, () => [region, i] as const),
    ),
  );
  const empty = (): Flow => ({ sent: 0, failed: 0 });
  const toRegion = Array.from({ length: clients.from }, () =>
    stack.regions.map(empty),
  );
  const toZone = stack.regions.map(({ zones }) => zones.map(empty));
  const total = empty();
  const add = (flow: Flow | undefined, link: typeof clients, i: number) => {
    if (!flow) return;
    flow.sent += (link.sent[i] ?? 0) * perSecond;
    flow.failed += (link.failed[i] ?? 0) * perSecond;
  };

  for (let at = first; at <= last; at++) {
    for (let i = 0; i < clients.from * clients.to; i++) {
      const index = at * clients.from * clients.to + i;
      const region = regionOfNode[i % clients.to] ?? 0;
      add(toRegion[Math.floor(i / clients.to)]?.[region], clients, index);
      add(total, clients, index);
    }
    for (let i = 0; i < targets.from * targets.to; i++) {
      const [region, zone] = placeOfTarget[i % targets.to] ?? [0, 0];
      const index = at * targets.from * targets.to + i;
      add(toZone[region]?.[zone], targets, index);
    }
  }
  return { toRegion, toZone, total };
}
