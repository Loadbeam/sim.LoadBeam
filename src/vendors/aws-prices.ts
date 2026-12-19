import type { Prices } from "../cost/prices.ts";
import data from "./aws-prices.json" with { type: "json" };

/** Written by scripts/update-prices.mjs. Never edit the numbers by hand. */
export const AWS_PRICES: Prices = data;
