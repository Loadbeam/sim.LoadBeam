// Runs the engine at build time for the landing page's cost table, so that its
// numbers are the simulator's own and follow the monthly price update.
import type { Plugin } from "vite";
import { bill } from "../src/cost/bill.ts";
import { simulate } from "../src/engine/simulate.ts";
import { DEFAULT_LOAD, EXAMPLES } from "../src/scenarios/examples.ts";
import { FAILURES } from "../src/scenarios/failures.ts";
import {
  buildScenario,
  buildStack,
  buildUsage,
  change,
  type Setup,
} from "../src/scenarios/setup.ts";
import type { LandingResults } from "../src/ui/landing/results.d.ts";
import { AWS_PRICES } from "../src/vendors/aws-prices.ts";

const ID = "virtual:landing-results";

export function landingResults(): LandingResults {
  const example = EXAMPLES.find(({ id }) => id === "first");
  const failure = FAILURES.find(({ id }) => id === "region");
  if (!example || !failure) throw new Error("The first example is missing.");
  const { today, proposed } = example;
  const option = (name: string, setup: Setup) => {
    const stack = buildStack(setup);
    const scenario = {
      ...buildScenario(DEFAULT_LOAD),
      failures: [failure.build(stack)],
    };
    const { timeToRecovery } = simulate(scenario, stack);
    const usage = buildUsage(DEFAULT_LOAD);
    return {
      name,
      recovery: timeToRecovery === null ? null : Math.round(timeToRecovery),
      cost: Math.round(
        bill(stack, setup.instanceType, usage, AWS_PRICES).total,
      ),
    };
  };
  return {
    checkedOn: AWS_PRICES.checkedOn,
    one: option("One region", today),
    dns: option(
      "Second region, Route 53 failover",
      change(proposed, { entry: "failover" }),
    ),
    accelerated: option("Second region, Global Accelerator", proposed),
    faster: option(
      "Same, with 10 s health checks",
      change(proposed, { interval: 10 }),
    ),
  };
}

export function landingResultsPlugin(): Plugin {
  return {
    name: "landing-results",
    resolveId: (id) => (id === ID ? `\0${ID}` : null),
    load: (id) =>
      id === `\0${ID}`
        ? `export default ${JSON.stringify(landingResults())};`
        : null,
  };
}
