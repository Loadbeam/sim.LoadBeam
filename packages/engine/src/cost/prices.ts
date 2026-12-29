/** A price that falls as monthly use grows. */
export interface Tier {
  /** Where this tier ends. Null for the last one, which has no end. */
  upTo: number | null;
  price: number;
}

/** Hourly fee, and the price of one capacity unit for an hour. */
export interface LoadBalancerPrice {
  hour: number;
  unit: number;
}

export interface RegionPrices {
  /** On-demand Linux, per hour, by instance type. */
  instances: Readonly<Record<string, number>>;
  ALB: LoadBalancerPrice;
  NLB: LoadBalancerPrice;
  /** To the internet, per GB. */
  dataOut: readonly Tier[];
  /** What Global Accelerator adds per GB, by where the client is. */
  acceleratorPremium: Readonly<Record<string, number>>;
}

/** US dollars, from AWS's public price list. */
export interface Prices {
  checkedOn: string;
  regions: Readonly<Record<string, RegionPrices>>;
  /** GB a month, across all regions. */
  freeDataOut: number;
  acceleratorHour: number;
  route53: {
    hostedZone: number;
    /** Of AWS endpoints. The first tier is free. */
    healthChecks: readonly Tier[];
    /** HTTPS and fast checks are each one option. */
    healthCheckOption: number;
    /** Per query, not per million. */
    queries: readonly Tier[];
    latencyQueries: readonly Tier[];
  };
}

/** The cost of `quantity`, filling one tier after another. */
export function tiered(tiers: readonly Tier[], quantity: number): number {
  let cost = 0;
  let from = 0;
  for (const tier of tiers) {
    if (quantity <= from) break;
    const upTo = tier.upTo ?? Number.POSITIVE_INFINITY;
    cost += (Math.min(quantity, upTo) - from) * tier.price;
    from = upTo;
  }
  return cost;
}
