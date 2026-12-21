import { GlobalRouting } from "../engine/global.ts";
import type { ClientGroup, Region, Stack } from "../engine/types.ts";
import { CAPACITY_UNIT } from "../vendors/aws-pricing.ts";
import { type Prices, type RegionPrices, tiered } from "./prices.ts";

/** AWS bills a month as this many hours. */
export const MONTH_HOURS = 730;
const GB_IN_KB = 1024 * 1024;

/** A normal month, not the peak that failures are tested at. */
export interface Usage {
  clients: readonly (ClientGroup & {
    /** Where they are, as Global Accelerator's price table names it. */
    edge: string;
  })[];
  responseKb: number;
  requestsPerConnection: number;
  connectionSeconds: number;
  /** DNS resolvers that ask for the name, per client group. */
  resolvers: number;
  hours: number;
}

/** AWS does not sell this there, or our list does not have it. */
export class MissingPrice extends Error {
  override name = "MissingPrice";
}

export interface BillItem {
  quantity: number;
  unit: string;
  /** Per unit. An average when the price has tiers. */
  price: number;
}

export interface BillLine {
  part: "targets" | "loadBalancer" | "accelerator" | "dns" | "dataOut";
  /** Null when the line covers every region. */
  region: string | null;
  items: BillItem[];
  total: number;
  /** Set for load balancers: what AWS's calculator asks for. */
  traffic?: { newPerSecond: number; gbPerHour: number };
}

export interface Bill {
  lines: BillLine[];
  total: number;
}

/** AWS charges for whichever dimension needs the most units. */
export function capacityUnits(
  type: "ALB" | "NLB",
  newPerSecond: number,
  active: number,
  gbPerHour: number,
): number {
  const unit = CAPACITY_UNIT[type];
  return Math.max(
    newPerSecond / unit.newPerSecond,
    active / unit.active,
    gbPerHour / unit.gbPerHour,
  );
}

function line(
  part: BillLine["part"],
  region: string | null,
  items: BillItem[],
): BillLine {
  const total = items.reduce((sum, i) => sum + i.quantity * i.price, 0);
  return { part, region, items, total };
}

export function bill(
  stack: Stack,
  instanceType: string,
  usage: Usage,
  prices: Prices,
): Bill {
  const { hours, clients } = usage;
  const { loadBalancer, global } = stack;
  const pricesIn = ({ name }: Region): RegionPrices => {
    const found = prices.regions[name];
    if (!found) throw new MissingPrice(`No prices for ${name}.`);
    return found;
  };

  // With everything healthy, this is where each client group is served.
  const { choice } = new GlobalRouting(stack, clients);
  const groups = clients.map((group, i) => ({
    ...group,
    region: choice[i] as number,
    gb: (group.requestsPerSecond * 3600 * hours * usage.responseKb) / GB_IN_KB,
  }));
  const totalGb = groups.reduce((sum, { gb }) => sum + gb, 0);

  const lines: BillLine[] = [];
  stack.regions.forEach((region, id) => {
    const own = pricesIn(region);
    const price = own.instances[instanceType];
    if (price === undefined) {
      throw new MissingPrice(`No price for ${instanceType} in ${region.name}.`);
    }
    const simulated = region.zones.reduce((sum, zone) => sum + zone.targets, 0);
    const targets = Math.round(simulated * (stack.represents ?? 1));
    lines.push(
      line("targets", region.name, [
        { quantity: targets * hours, unit: "instance hours", price },
      ]),
    );

    const here = groups.filter((group) => group.region === id);
    const requests = here.reduce((sum, g) => sum + g.requestsPerSecond, 0);
    const gb = here.reduce((sum, group) => sum + group.gb, 0);
    const opened = requests / usage.requestsPerConnection;
    const units = capacityUnits(
      loadBalancer.type,
      opened,
      opened * usage.connectionSeconds,
      gb / hours,
    );
    const fee = own[loadBalancer.type];
    lines.push({
      traffic: { newPerSecond: opened, gbPerHour: gb / hours },
      ...line("loadBalancer", region.name, [
        { quantity: hours, unit: "hours", price: fee.hour },
        {
          quantity: units * hours,
          unit: "capacity unit hours",
          price: fee.unit,
        },
      ]),
    });
  });

  if (global?.type === "GlobalAccelerator") {
    const premium = groups.map(({ edge, gb, region }) => {
      const served = stack.regions[region] as Region;
      const price = pricesIn(served).acceleratorPremium[edge];
      if (price === undefined) {
        throw new MissingPrice(
          `No accelerator price from ${served.name} to ${edge}.`,
        );
      }
      return { quantity: gb, unit: `GB to ${edge}`, price };
    });
    lines.push(
      line("accelerator", null, [
        { quantity: hours, unit: "hours", price: prices.acceleratorHour },
        ...premium,
      ]),
    );
  }

  const dns = prices.route53;
  const dnsItems = [
    { quantity: 1, unit: "hosted zone", price: dns.hostedZone },
  ];
  // Without Route 53 routing, the name is an alias, and AWS answers those free.
  if (global?.type === "Route53") {
    const checks = stack.regions.length;
    const options = global.RequestInterval === 10 ? 2 : 1;
    dnsItems.push(
      {
        quantity: checks,
        unit: "health checks",
        price: tiered(dns.healthChecks, checks) / checks,
      },
      {
        quantity: checks * options,
        unit: "health check options",
        price: dns.healthCheckOption,
      },
    );
    const seconds = hours * 3600;
    const queries = groups.reduce((sum, { requestsPerSecond }) => {
      const asked = (usage.resolvers * seconds) / global.TTL;
      return sum + Math.min(asked, requestsPerSecond * seconds);
    }, 0);
    const tiers =
      global.policy === "latency" ? dns.latencyQueries : dns.queries;
    dnsItems.push({
      quantity: queries,
      unit: "queries",
      price: queries === 0 ? 0 : tiered(tiers, queries) / queries,
    });
  }
  lines.push(line("dns", null, dnsItems));

  const paidGb = Math.max(0, totalGb - prices.freeDataOut);
  stack.regions.forEach((region, id) => {
    const gb = groups
      .filter((group) => group.region === id)
      .reduce((sum, group) => sum + group.gb, 0);
    if (gb === 0 || paidGb === 0) return;
    // The free allowance and the tiers cover all regions together, so each
    // region pays its own rates on its share of the whole.
    const price = tiered(pricesIn(region).dataOut, paidGb) / paidGb;
    const quantity = (paidGb * gb) / totalGb;
    lines.push(line("dataOut", region.name, [{ quantity, unit: "GB", price }]));
  });

  return { lines, total: lines.reduce((sum, { total }) => sum + total, 0) };
}
