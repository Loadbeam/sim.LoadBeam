// loadbeam explain: what a setting means, in the terminal. Everything comes
// from SETTINGS, so it matches what the stack file accepts.
import { COUNTRIES } from "@loadbeam/engine/scenarios/countries.ts";
import { ALB_DEFAULTS } from "@loadbeam/engine/vendors/aws-alb.ts";
import {
  didYouMean,
  findSetting,
  SECTIONS,
  SETTINGS,
  type Setting,
} from "./settings.ts";

/** Words wrapped to a terminal's usual width, each line indented. */
function wrap(text: string, indent: string, width = 76): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(" ")) {
    if (line && indent.length + line.length + 1 + word.length > width) {
      lines.push(indent + line);
      line = word;
    } else {
      line = line ? `${line} ${word}` : word;
    }
  }
  if (line) lines.push(indent + line);
  return lines;
}

/**
 * Causes a run names that are not settings: what AWS does by itself, or what
 * follows from other settings. A run's events name them, so explain has to.
 */
export interface Behaviour {
  /** As an event names it, such as nodeFailover. */
  name: string;
  label: string;
  help: string;
  /**
   * Who sets it: AWS by itself, the simulator at AWS's default where AWS
   * lets you change it, or the stack through its related settings.
   */
  setBy: "AWS" | "the simulator" | "the stack";
  related: string[];
}

const { nodeFailover, dnsTtl } = ALB_DEFAULTS;

export const BEHAVIOURS: readonly Behaviour[] = [
  {
    name: "nodeFailover",
    label: "A lost zone leaves DNS",
    help: `When a zone is lost, the address of its load balancer node leaves the load balancer's DNS name. AWS checks every node and removes a dead one, but doesn't say how fast, so the simulator takes ${nodeFailover} s. Clients that kept the address go on using it for up to ${dnsTtl} s, the TTL of the load balancer's own DNS name. So when clients find the stack through DNS, no setting recovers from a lost zone in under about ${nodeFailover + dnsTtl} s. Global Accelerator moves traffic itself, without waiting for DNS.`,
    setBy: "AWS",
    related: ["stack.entry", "stack.dnsPercent"],
  },
  {
    name: "HealthyThresholdCount",
    label: "Passes to return",
    help: `How many health checks in a row a removed target must pass before it gets requests again. The simulator keeps AWS's default, ${ALB_DEFAULTS.healthCheck.HealthyThresholdCount}.`,
    setBy: "the simulator",
    related: ["stack.unhealthy", "stack.interval"],
  },
  {
    name: "Initial health check",
    label: "A new target's first check",
    help: "A target that was just registered, such as one auto scaling launched, gets requests once it passes one health check.",
    setBy: "AWS",
    related: ["stack.interval", "stack.boot"],
  },
  {
    name: "DesiredCapacity",
    label: "Targets auto scaling wants",
    help: "How many targets the Auto Scaling group wants. Auto scaling raises it to keep the average CPU at stack.cpuTarget, up to stack.maxPerZone in each zone, and never below stack.targetsPerZone.",
    setBy: "the stack",
    related: ["stack.targetsPerZone", "stack.maxPerZone", "stack.cpuTarget"],
  },
  {
    name: "queue",
    label: "Requests a target holds waiting",
    help: "How many requests a target keeps waiting once it is busy. Past that, it turns them away, and the run counts them as target full. The simulator gives each target a queue in proportion to what it serves, stack.capacity.",
    setBy: "the stack",
    related: ["stack.capacity", "stack.targetsPerZone"],
  },
  {
    name: "dns_failover.minimum_healthy_targets.count",
    label: "DNS failover, as a count",
    help: "A zone leaves DNS when fewer than this many of its targets are healthy. The simulator keeps AWS's default, 1, and offers the threshold as a percentage instead.",
    setBy: "the simulator",
    related: ["stack.dnsPercent"],
  },
  {
    name: "unhealthy_state_routing.minimum_healthy_targets.count",
    label: "Routing failover, as a count",
    help: "When fewer than this many of a zone's targets are healthy, its node sends requests to all of them. The simulator keeps AWS's default, 1, and offers the threshold as a percentage instead.",
    setBy: "the simulator",
    related: ["stack.routingPercent"],
  },
];

const findBehaviour = (name: string) =>
  BEHAVIOURS.find((each) => each.name.toLowerCase() === name.toLowerCase());

function behaviourText(behaviour: Behaviour): string {
  return `${[
    `${behaviour.name}: ${behaviour.label}`,
    ...wrap(behaviour.help, "  "),
    "",
    behaviour.setBy === "AWS"
      ? "  Set by AWS, so it is not in a stack file."
      : behaviour.setBy === "the simulator"
        ? "  AWS lets you change it, but the simulator keeps AWS's default, so it\n  is not in a stack file."
        : "  Not in a stack file: it follows from the settings below.",
    "",
    `  Related: ${behaviour.related.join(", ")}`,
  ].join("\n")}\n`;
}

/** The locations customers can be in, by the name a stack file uses. */
export const LOCATIONS = Object.entries(COUNTRIES).map(([id, { name }]) => ({
  id,
  name,
}));

function one(setting: Setting): string {
  const rows: [string, string | undefined][] = [
    ["AWS name", setting.aws],
    ["Terraform", setting.terraform],
    ["Values", setting.values],
    ["Default", setting.default],
  ];
  const out = [
    `${setting.path}: ${setting.label}`,
    ...wrap(setting.help, "  "),
    "",
    ...rows
      .filter((row): row is [string, string] => row[1] !== undefined)
      .map(([name, value]) => `  ${name.padEnd(10)} ${value}`),
  ];
  if (setting.path === "load.shares") {
    out.push(
      "",
      `  ${LOCATIONS.length} customer locations, by the name to write for country:`,
    );
    for (const { id, name } of LOCATIONS) {
      out.push(`    ${id.padEnd(22)} ${name}`);
    }
  }
  if (setting.related && setting.related.length > 0) {
    out.push("", `  Related: ${setting.related.join(", ")}`);
  }
  return `${out.join("\n")}\n`;
}

function section(name: string, label: string): string {
  const inside = SETTINGS.filter(({ path }) => path.startsWith(`${name}.`));
  const width =
    Math.max(...inside.map(({ path }) => path.length)) - name.length;
  const out = [
    `${name}: ${label}`,
    "",
    ...inside.map(
      ({ path, label: what, values }) =>
        `  ${path.slice(name.length + 1).padEnd(width)}  ${what}: ${values}`,
    ),
    "",
    `Run loadbeam explain ${name}.<setting> for more, or loadbeam help for the commands.`,
  ];
  return `${out.join("\n")}\n`;
}

function sections(): string {
  const width = Math.max(...SECTIONS.map(({ name }) => name.length));
  return `${[
    "A stack file has these sections:",
    "",
    ...SECTIONS.map(({ name, label }) => `  ${name.padEnd(width)}  ${label}`),
    "",
    "Run loadbeam explain <section> to list its settings, or",
    "loadbeam explain <section>.<setting> for one. loadbeam help lists",
    "the commands.",
  ].join("\n")}\n`;
}

/** For scripts and agents: the same as the text, as data. */
function asJson(setting: Setting): object {
  return {
    path: setting.path,
    label: setting.label,
    help: setting.help,
    aws: setting.aws ?? null,
    terraform: setting.terraform ?? null,
    values: setting.values,
    default: setting.default ?? null,
    ...(setting.kind === "number"
      ? { min: setting.min, max: setting.max, whole: setting.whole }
      : {}),
    ...(setting.kind === "choice" ? { choices: setting.choices } : {}),
    ...(setting.path === "load.shares"
      ? {
          locations: LOCATIONS,
          // Its 0.12 name, kept for one minor release as renames are.
          places: LOCATIONS,
        }
      : {}),
    related: setting.related ?? [],
  };
}

/** What explain prints, or why it cannot. */
export function explain(
  name: string | undefined,
  json: boolean,
): { text: string } | { problem: string } {
  if (name === undefined) {
    return {
      text: json
        ? `${JSON.stringify({ sections: SECTIONS }, null, 2)}\n`
        : sections(),
    };
  }
  const part = SECTIONS.find((each) => each.name === name);
  const setting = findSetting(name);
  if (part && !setting) {
    const inside = SETTINGS.filter(({ path }) => path.startsWith(`${name}.`));
    return {
      text: json
        ? `${JSON.stringify({ section: part.name, label: part.label, settings: inside.map(asJson) }, null, 2)}\n`
        : section(part.name, part.label),
    };
  }
  const behaviour = setting ? undefined : findBehaviour(name);
  if (behaviour) {
    return {
      text: json
        ? `${JSON.stringify({ name: behaviour.name, label: behaviour.label, setting: false, setBy: behaviour.setBy, help: behaviour.help, related: behaviour.related }, null, 2)}\n`
        : behaviourText(behaviour),
    };
  }
  if (!setting) {
    return {
      problem: `A stack file has no setting ${name}.${didYouMean(name)}`,
    };
  }
  // Found by its AWS name: say what the file calls it first.
  const lead =
    setting.path === name || json
      ? ""
      : `${name} is ${setting.path} in a stack file.\n\n`;
  return {
    text: json
      ? `${JSON.stringify(asJson(setting), null, 2)}\n`
      : `${lead}${one(setting)}`,
  };
}
