// Compares a stack file with a Terraform plan or state, as `terraform show
// -json` writes them, so a pipeline fails when stack.yaml no longer
// describes what it deploys. Both files are untrusted: every value is checked
// for its type, and names from them are only ever used as Map keys.

import type { StackFile } from "@loadbeam/engine/scenarios/share.ts";
import { ALB_DEFAULTS } from "@loadbeam/engine/vendors/aws-alb.ts";
import { NLB_DEFAULTS } from "@loadbeam/engine/vendors/aws-nlb.ts";
import type { Value } from "./settings.ts";

/** Far more than a plan of any stack needs. */
export const LARGEST_PLAN = 64 * 1024 * 1024;

/** The tag that marks the stack's load balancers and accelerator. */
export const TAG_KEY = "loadbeam";
export const TAG_VALUE = "stack";

export class BadPlan extends Error {
  override name = "BadPlan";
}

export type Kind = "plan" | "state";

export interface Difference {
  setting: string;
  file: Value;
  found: Value;
  /** The resource and attribute the value came from. */
  where: string;
  attribute: string;
  /** A data source, module or resource the value comes from, if not a literal. */
  from?: string | undefined;
}

export interface Pending {
  setting: string;
  where: string;
  attribute: string;
  from?: string | undefined;
  /** The resource it comes from is created by this plan. */
  created: boolean;
}

export interface Checked {
  kind: Kind;
  compared: number;
  differences: Difference[];
  /** Values the plan only knows after apply. */
  pending: Pending[];
  /** Settings it found nothing to compare with, and why. */
  missing: { setting: string; why: string }[];
}

type Json = unknown;

interface Node {
  address: string;
  type: string;
  /** The module it is in, such as module.net, or "" for the root. */
  module: string;
  /** Its address in that module without an index, such as aws_lb.web. */
  base: string;
  values: Json;
  unknown: Json;
  /** The resources it refers to, each as its module, "|" and its base. */
  refs: Set<string>;
  /** Its configuration's expressions, for where a value comes from. */
  expressions: Json;
  created: boolean;
  /** A data source: read, not managed, such as data.aws_subnet.app. */
  data: boolean;
}

export interface Terraform {
  kind: Kind;
  nodes: Node[];
}

const isObject = (value: Json): value is Record<string, Json> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A property of a parsed JSON object, never one it inherited. */
function prop(value: Json, key: string): Json {
  return isObject(value) && Object.hasOwn(value, key) ? value[key] : undefined;
}

const list = (value: Json): Json[] => (Array.isArray(value) ? value : []);
const text = (value: Json): string | undefined =>
  typeof value === "string" ? value : undefined;

/** A path into a value: keys and list positions, such as health_check.0.interval. */
type Path = readonly (string | number)[];

function at(value: Json, path: Path): Json {
  let here = value;
  for (const step of path) {
    here =
      typeof step === "number"
        ? Array.isArray(here)
          ? here[step]
          : undefined
        : prop(here, step);
  }
  return here;
}

/** after_unknown marks a value, or any value that holds it, with true. */
function isUnknown(unknown: Json, path: Path): boolean {
  let here = unknown;
  for (const step of path) {
    if (here === true) return true;
    here =
      typeof step === "number"
        ? Array.isArray(here)
          ? here[step]
          : undefined
        : prop(here, step);
  }
  return here === true;
}

const attributeName = (path: Path) =>
  path.filter((step) => typeof step === "string").join(".");

/** aws_lb.web[0] and module.a["x"].aws_lb.web: the module part, and the rest without its index. */
function split(address: string): { module: string; base: string } {
  const words = address.replace(/\[[^\]]*\]/g, "").split(".");
  const rest: string[] = [];
  let module = "";
  for (let i = 0; i < words.length; i++) {
    if (words[i] === "module" && rest.length === 0 && i + 1 < words.length) {
      module = `${module}${module ? "." : ""}module.${words[i + 1] ?? ""}`;
      i++;
    } else rest.push(words[i] ?? "");
  }
  return { module, base: rest.join(".") };
}

/** A reference such as aws_lb.web.arn or data.x.y.id, as the resource it names. */
function referenced(reference: string): string | undefined {
  const parts = reference.replace(/\[[^\]]*\]/g, "").split(".");
  if (parts[0] === "data") {
    return parts.length >= 3 ? parts.slice(0, 3).join(".") : undefined;
  }
  if (parts[0] === "module") {
    return parts.length >= 2 ? parts.slice(0, 2).join(".") : undefined;
  }
  if (
    ["var", "local", "each", "count", "path", "terraform", "self"].includes(
      parts[0] ?? "",
    )
  ) {
    return undefined;
  }
  return parts.length >= 2 ? parts.slice(0, 2).join(".") : undefined;
}

/** Every resource reference in an expression tree, as resources. */
function referencesIn(expressions: Json, into: Set<string>) {
  if (Array.isArray(expressions)) {
    for (const item of expressions) referencesIn(item, into);
    return;
  }
  if (!isObject(expressions)) return;
  for (const [key, value] of Object.entries(expressions)) {
    if (key === "references") {
      for (const reference of list(value)) {
        const name = text(reference) && referenced(text(reference) as string);
        if (name) into.add(name);
      }
    } else if (key !== "constant_value") referencesIn(value, into);
  }
}

/** Configuration resources by module and base address. */
function configurations(module: Json, prefix: string, into: Map<string, Json>) {
  for (const resource of list(prop(module, "resources"))) {
    const address = text(prop(resource, "address"));
    if (address)
      into.set(`${prefix}|${address}`, prop(resource, "expressions"));
  }
  const calls = prop(module, "module_calls");
  if (!isObject(calls)) return;
  for (const [name, call] of Object.entries(calls)) {
    configurations(
      prop(call, "module"),
      `${prefix}${prefix ? "." : ""}module.${name}`,
      into,
    );
  }
}

function collect(module: Json, visit: (resource: Json) => void, depth = 0) {
  if (depth > 32) throw new BadPlan("The modules are nested too deeply.");
  for (const resource of list(prop(module, "resources"))) visit(resource);
  for (const child of list(prop(module, "child_modules"))) {
    collect(child, visit, depth + 1);
  }
}

/** Reads `terraform show -json` of a plan or of the state. */
export function readTerraform(source: string, file: string): Terraform {
  if (source.length > LARGEST_PLAN) {
    throw new BadPlan(`${file} is too large to read.`);
  }
  let json: Json;
  try {
    json = JSON.parse(source);
  } catch {
    throw new BadPlan(
      `${file} is not JSON. Write it with terraform show -json.`,
    );
  }
  if (!isObject(json) || text(prop(json, "format_version")) === undefined) {
    throw new BadPlan(
      `${file} is not a Terraform plan or state. Write it with terraform show -json.`,
    );
  }
  const planned = prop(json, "planned_values");
  const kind: Kind = planned === undefined ? "state" : "plan";
  const root =
    kind === "plan"
      ? prop(planned, "root_module")
      : prop(prop(json, "values"), "root_module");
  if (root === undefined) {
    throw new BadPlan(
      kind === "plan"
        ? `${file} has no planned values.`
        : `${file} is an empty state: apply the plan first, or check the plan with --plan.`,
    );
  }

  const changes = new Map<string, Json>();
  for (const change of list(prop(json, "resource_changes"))) {
    const address = text(prop(change, "address"));
    if (address) changes.set(address, prop(change, "change"));
  }
  const configured = new Map<string, Json>();
  configurations(
    prop(prop(json, "configuration"), "root_module"),
    "",
    configured,
  );

  const nodes: Node[] = [];
  const seen = new Set<string>();
  const visit = (resource: Json) => {
    const address = text(prop(resource, "address"));
    const type = text(prop(resource, "type"));
    const mode = prop(resource, "mode");
    if (!address || !type || (mode !== "managed" && mode !== "data")) return;
    if (seen.has(address)) return;
    seen.add(address);
    const { module, base } = split(address);
    const change = changes.get(address);
    const expressions = configured.get(`${module}|${base}`);
    // A plan's configuration names references within the module. A state
    // has none, so its references are found from its values below.
    const refs = new Set<string>();
    const local = new Set<string>();
    referencesIn(expressions, local);
    for (const name of local) refs.add(`${module}|${name}`);
    nodes.push({
      address,
      type,
      module,
      base,
      values: prop(resource, "values"),
      unknown: prop(change, "after_unknown"),
      refs,
      expressions,
      created: list(prop(change, "actions")).includes("create"),
      data: mode === "data",
    });
  };
  collect(root, visit);
  // Data sources read during plan are in the prior state, not the planned values.
  if (kind === "plan") {
    collect(at(json, ["prior_state", "values", "root_module"]), visit);
  }
  if (kind === "state") linkByValue(nodes);
  return { kind, nodes };
}

/**
 * A DNS name as Route 53 compares it. Route 53 writes some characters as
 * \DDD in octal, may end a name with a dot, ignores case, and puts
 * dualstack. before an ALB's name in an alias record.
 */
export function dnsName(name: string): string {
  const decoded = name.replace(/\\([0-7]{3})/g, (_, octal: string) =>
    String.fromCharCode(Number.parseInt(octal, 8)),
  );
  return decoded
    .toLowerCase()
    .replace(/\.$/, "")
    .replace(/^dualstack\./, "");
}

/**
 * In a state, one resource refers to another by holding its ARN, ID or DNS
 * name, or an Auto Scaling group's name. A load balancer's DNS name is also
 * matched as Route 53 writes it. depends_on may also list resources it only
 * reaches through others, so it isn't used.
 */
function linkByValue(nodes: Node[]) {
  const owners = new Map<string, Node>();
  for (const node of nodes) {
    const keys = ["arn", "id", "dns_name"];
    if (node.type === "aws_autoscaling_group") keys.push("name");
    for (const key of keys) {
      const value = text(prop(node.values, key));
      if (value && !owners.has(value)) owners.set(value, node);
    }
    const name = text(prop(node.values, "dns_name"));
    if (name && !owners.has(dnsName(name))) owners.set(dnsName(name), node);
  }
  const visit = (value: Json, node: Node, depth: number) => {
    if (depth > 12) return;
    if (typeof value === "string") {
      const owner = owners.get(value) ?? owners.get(dnsName(value));
      if (owner && owner !== node)
        node.refs.add(`${owner.module}|${owner.base}`);
    } else if (Array.isArray(value)) {
      for (const item of value) visit(item, node, depth + 1);
    } else if (isObject(value)) {
      for (const item of Object.values(value)) visit(item, node, depth + 1);
    }
  };
  for (const node of nodes) visit(node.values, node, 0);
}

/** One value read from the plan: known, or only known after apply. */
type Reading =
  | {
      known: true;
      value: Json;
      where: string;
      attribute: string;
      from?: string | undefined;
    }
  | {
      known: false;
      where: string;
      attribute: string;
      from?: string | undefined;
      created: boolean;
    };

export function check(terraform: Terraform, file: StackFile): Checked {
  const { nodes, kind } = terraform;
  const byAddress = new Map(
    nodes.map((node) => [`${node.module}|${node.base}`, node]),
  );

  /** Whether `from` refers to `to`, directly. */
  const refersTo = (from: Node, to: Node) =>
    from.refs.has(`${to.module}|${to.base}`);
  const pointingAt = (to: Node, type: string) =>
    nodes.filter(
      (node) => !node.data && node.type === type && refersTo(node, to),
    );
  const pointedAtBy = (from: Node, type: string) =>
    nodes.filter(
      (node) => !node.data && node.type === type && refersTo(from, node),
    );

  /** Where a configured value comes from, when it isn't a literal or variable. */
  const origin = (
    node: Node,
    path: Path,
  ): { from?: string; created: boolean } => {
    // Configuration nests a block as a list of one; positions don't matter here.
    let expression: Json = node.expressions;
    for (const step of path) {
      if (typeof step === "number") continue;
      const next = prop(expression, step);
      expression = Array.isArray(next) ? next[0] : next;
    }
    const refs = new Set<string>();
    referencesIn(expression, refs);
    const [first] = [...refs];
    if (first === undefined) return { created: false };
    const source = byAddress.get(`${node.module}|${first}`);
    const prefix = node.module ? `${node.module}.` : "";
    return { from: `${prefix}${first}`, created: source?.created ?? false };
  };

  const read = (node: Node, path: Path): Reading => {
    const where = node.address;
    const attribute = attributeName(path);
    const { from, created } = origin(node, path);
    if (isUnknown(node.unknown, path)) {
      return { known: false, where, attribute, from, created };
    }
    return {
      known: true,
      value: at(node.values, path),
      where,
      attribute,
      from,
    };
  };

  const tagged = (node: Node) =>
    at(node.values, ["tags", TAG_KEY]) === TAG_VALUE;
  const balancers = nodes.filter(
    (node) =>
      !node.data &&
      (node.type === "aws_lb" || node.type === "aws_alb") &&
      tagged(node),
  );
  const accelerators = nodes.filter(
    (node) =>
      !node.data &&
      node.type === "aws_globalaccelerator_accelerator" &&
      tagged(node),
  );
  if (balancers.length === 0) {
    throw new BadPlan(
      `No load balancer in the ${kind} has the tag ${TAG_KEY} = "${TAG_VALUE}". Tag the stack's aws_lb in each region.`,
    );
  }
  if (accelerators.length > 1) {
    throw new BadPlan(
      `${accelerators.length} accelerators have the tag ${TAG_KEY} = "${TAG_VALUE}". Tag only the stack's.`,
    );
  }

  const byRegion = new Map<string, Node>();
  for (const balancer of balancers) {
    const region = text(at(balancer.values, ["region"]));
    if (region === undefined) {
      throw new BadPlan(
        `${balancer.address} has no region in the ${kind}. Use version 6 or later of the AWS provider, which writes it.`,
      );
    }
    const other = byRegion.get(region);
    if (other) {
      throw new BadPlan(
        `${other.address} and ${balancer.address} are both tagged ${TAG_KEY} = "${TAG_VALUE}" in ${region}. Tag one load balancer in each region.`,
      );
    }
    byRegion.set(region, balancer);
  }

  const { stack } = file;
  const result: Checked = {
    kind,
    compared: 0,
    differences: [],
    pending: [],
    missing: [],
  };
  const noted = new Set<string>();
  const miss = (setting: string, why: string) => {
    if (noted.has(`${setting}|${why}`)) return;
    noted.add(`${setting}|${why}`);
    result.missing.push({ setting, why });
  };

  /** Compares one reading, turned into the file's terms, with the file's value. */
  const compare = (
    setting: string,
    fileValue: Value,
    reading: Reading | undefined,
    convert: (value: Json) => Value | undefined,
    why = "",
  ) => {
    if (reading === undefined) {
      if (why) miss(setting, why);
      return;
    }
    if (!reading.known) {
      result.pending.push({
        setting,
        where: reading.where,
        attribute: reading.attribute,
        from: reading.from,
        created: reading.created,
      });
      return;
    }
    const found = convert(reading.value);
    if (found === undefined) {
      miss(
        setting,
        reading.value === null || reading.value === undefined
          ? `${reading.where} doesn't set ${reading.attribute}`
          : `${reading.where} has a ${reading.attribute} that loadbeam doesn't model`,
      );
      return;
    }
    result.compared++;
    if (found !== fileValue) {
      result.differences.push({
        setting,
        file: fileValue,
        found,
        where: reading.where,
        attribute: reading.attribute,
        from: reading.from,
      });
    }
  };

  // Regions: the file's and the tagged load balancers' must be the same.
  const fileRegions: string[] = stack.regions.map(({ id }) => id);
  const foundRegions = [...byRegion.keys()];
  result.compared++;
  const sameRegions =
    fileRegions.length === foundRegions.length &&
    fileRegions.every((id) => byRegion.has(id));
  if (!sameRegions) {
    const extra = foundRegions.find((id) => !fileRegions.includes(id));
    result.differences.push({
      setting: "stack.regions",
      file: fileRegions.join(", "),
      found: foundRegions.join(", "),
      where: extra ? (byRegion.get(extra) as Node).address : "aws_lb",
      attribute: "region",
    });
  }

  const number = (value: Json) =>
    typeof value === "number"
      ? value
      : typeof value === "string" && /^\d+(\.\d+)?$/.test(value)
        ? Number(value)
        : undefined;
  const percent = (value: Json): Value | undefined =>
    value === "off" || value === null || value === undefined
      ? "off"
      : number(value);

  const nlb = stack.balancer === "NLB";
  const defaults = nlb ? NLB_DEFAULTS : ALB_DEFAULTS;
  const constant = (node: Node, value: Json, attribute: string): Reading => ({
    known: true,
    value,
    where: node.address,
    attribute,
  });
  const pend = (setting: string, reading: Reading & { known: false }) =>
    result.pending.push({
      setting,
      where: reading.where,
      attribute: reading.attribute,
      from: reading.from,
      created: reading.created,
    });

  for (const region of stack.regions) {
    const balancer = byRegion.get(region.id);
    if (!balancer) continue;
    const label = (setting: string) =>
      stack.regions.length > 1 ? `${setting} (${region.id})` : setting;

    compare(
      label("stack.balancer"),
      stack.balancer,
      read(balancer, ["load_balancer_type"]),
      (value) =>
        value === "application"
          ? "ALB"
          : value === "network"
            ? "NLB"
            : undefined,
    );

    const listeners = [
      ...pointingAt(balancer, "aws_lb_listener"),
      ...pointingAt(balancer, "aws_alb_listener"),
    ];
    const groups = [
      ...new Set(
        listeners.flatMap((listener) => [
          ...pointedAtBy(listener, "aws_lb_target_group"),
          ...pointedAtBy(listener, "aws_alb_target_group"),
        ]),
      ),
    ];
    const [group] = groups;
    if (!group) {
      miss(
        label("stack.interval"),
        `no listener on ${balancer.address} forwards to a target group`,
      );
    } else {
      if (groups.length > 1) {
        miss(
          label("target groups"),
          `${balancer.address} forwards to ${groups.length} target groups, so only ${group.address} is compared`,
        );
      }
      const hasCheck = list(at(group.values, ["health_check"])).length > 0;
      const check = (key: string, fallback: number): Reading =>
        hasCheck
          ? read(group, ["health_check", 0, key])
          : constant(group, fallback, `health_check.${key}`);
      compare(
        label("stack.interval"),
        stack.interval,
        check("interval", defaults.healthCheck.HealthCheckIntervalSeconds),
        number,
      );
      compare(
        label("stack.timeout"),
        stack.timeout,
        check("timeout", defaults.healthCheck.HealthCheckTimeoutSeconds),
        number,
      );
      compare(
        label("stack.unhealthy"),
        stack.unhealthy,
        check(
          "unhealthy_threshold",
          defaults.healthCheck.UnhealthyThresholdCount,
        ),
        number,
      );
      if (!nlb) {
        compare(
          label("stack.algorithm"),
          stack.algorithm,
          read(group, ["load_balancing_algorithm_type"]),
          (value) =>
            value === null || value === undefined ? "round_robin" : text(value),
        );
      }
      // The target group decides, or leaves it to the load balancer: an ALB
      // always crosses zones, an NLB only when its own setting says so.
      const crossing = read(group, ["load_balancing_cross_zone_enabled"]);
      const decided =
        !crossing.known ||
        crossing.value === "true" ||
        crossing.value === "false";
      compare(
        label("stack.crossZone"),
        stack.crossZone,
        decided
          ? crossing
          : nlb
            ? read(balancer, ["enable_cross_zone_load_balancing"])
            : constant(group, true, crossing.attribute),
        (value) =>
          value === "true" || value === true
            ? true
            : value === "false" || value === false || value === null
              ? false
              : undefined,
      );
      const threshold = (block: string, setting: string, fileValue: Value) => {
        const base: Path = ["target_group_health", 0, block, 0];
        const percentage: Path = [
          ...base,
          "minimum_healthy_targets_percentage",
        ];
        const absent =
          at(group.values, base) === undefined &&
          !isUnknown(group.unknown, percentage);
        compare(
          label(setting),
          fileValue,
          absent
            ? constant(group, "off", attributeName(percentage))
            : read(group, percentage),
          percent,
        );
        const count = absent
          ? undefined
          : read(group, [...base, "minimum_healthy_targets_count"]);
        if (count?.known && ![undefined, 1].includes(number(count.value))) {
          miss(
            label(setting),
            `${group.address} sets ${block}.minimum_healthy_targets_count to ${String(count.value)}, but the simulator uses 1`,
          );
        }
      };
      threshold(
        "unhealthy_state_routing",
        "stack.routingPercent",
        stack.routingPercent,
      );
      if (stack.entry !== "accelerator") {
        threshold("dns_failover", "stack.dnsPercent", stack.dnsPercent);
      }
    }

    // Issued by ACM, or imported: only the certificate resource itself says.
    const tls = listeners.find((listener) =>
      ["HTTPS", "TLS"].includes(text(at(listener.values, ["protocol"])) ?? ""),
    );
    if (!tls) {
      miss(
        label("stack.certificate"),
        `no listener on ${balancer.address} uses HTTPS or TLS`,
      );
    } else {
      const certificate = pointedAtBy(tls, "aws_acm_certificate")[0];
      const validated = pointedAtBy(tls, "aws_acm_certificate_validation")[0];
      const issued = validated
        ? constant(validated, "acm", "certificate_arn")
        : certificate
          ? constant(
              certificate,
              at(certificate.values, ["certificate_body"]) ? "imported" : "acm",
              "certificate_body",
            )
          : undefined;
      if (issued)
        compare(label("stack.certificate"), stack.certificate, issued, text);
      else {
        const { from } = origin(tls, ["certificate_arn"]);
        miss(
          label("stack.certificate"),
          `${tls.address} gets its certificate_arn from ${from ?? "a variable or a literal ARN"}, which doesn't say whether ACM issued the certificate`,
        );
      }
    }

    // The targets: an Auto Scaling group, or instances attached to the group.
    const asg = group
      ? [
          ...pointingAt(group, "aws_autoscaling_group"),
          ...pointingAt(group, "aws_autoscaling_attachment").flatMap(
            (attachment) => pointedAtBy(attachment, "aws_autoscaling_group"),
          ),
        ][0]
      : undefined;
    const instances = group
      ? [
          ...new Map(
            pointingAt(group, "aws_lb_target_group_attachment")
              .flatMap((attachment) => pointedAtBy(attachment, "aws_instance"))
              .map((node) => [node.address, node]),
          ).values(),
        ]
      : [];
    const [instance] = instances;
    if (!asg && !instance) {
      miss(
        label("stack.targetsPerZone"),
        `no Auto Scaling group or instance is attached to ${group?.address ?? "a target group"}`,
      );
    }

    // A plan holds subnet IDs, not their zones. Zones come from the subnets
    // themselves where the plan has them, created or read as data, or from
    // the group's availability_zones. Otherwise they aren't compared, and the
    // per-zone counts use the file's zones, so a changed total still shows.
    const subnetZones = (owners: Node[]): Reading | undefined => {
      const subnets = nodes.filter(
        (each) =>
          each.type === "aws_subnet" &&
          owners.some((owner) => refersTo(owner, each)),
      );
      const [first] = owners;
      if (subnets.length === 0 || !first) return undefined;
      const readings = subnets.map((each) => read(each, ["availability_zone"]));
      const unknown = readings.find((each) => !each.known);
      if (unknown) return unknown;
      return constant(
        first,
        new Set(readings.map((each) => (each.known ? each.value : undefined)))
          .size,
        `the zones of its ${subnets.length === 1 ? "subnet" : `${subnets.length} subnets`}`,
      );
    };
    let zones: Reading | undefined;
    let unread = "";
    if (asg) {
      const named = read(asg, ["availability_zones"]);
      const subnets = read(asg, ["vpc_zone_identifier"]);
      const fromSubnets = subnetZones([asg]);
      if (fromSubnets) zones = fromSubnets;
      else if (named.known && list(named.value).length > 0) {
        zones = { ...named, value: new Set(list(named.value)).size };
      } else if (!subnets.known) zones = subnets;
      else {
        unread = `${asg.address} takes its subnets from outside the plan, which doesn't say what zone each is in`;
      }
    } else if (instance) {
      const fromSubnets = subnetZones(instances);
      const unknown = instances
        .map((node) => read(node, ["subnet_id"]))
        .find((each) => !each.known);
      if (fromSubnets) zones = fromSubnets;
      else if (unknown) zones = unknown;
      else {
        unread = `${instance.address} takes its subnet from outside the plan, which doesn't say what zone it is in`;
      }
    }
    const zoneCount = zones?.known ? number(zones.value) : undefined;
    if (zones?.known && zoneCount) {
      compare(
        label("stack.regions"),
        `${region.zones} zones`,
        { ...zones, value: `${zoneCount} zones` },
        text,
      );
    } else if (zones && !zones.known) pend(label("stack.regions"), zones);
    else if (unread) miss(label("stack.regions"), unread);
    /** A total over the zones, as the file counts per zone. */
    const perZone = (setting: string, fileValue: number, total: Reading) => {
      if (zones && !zones.known) return pend(setting, zones);
      const over = zoneCount ?? region.zones;
      if (!total.known) return compare(setting, fileValue, total, number);
      const count = number(total.value);
      compare(
        setting,
        fileValue,
        {
          ...total,
          value:
            count === undefined
              ? undefined
              : Math.round((count / over) * 100) / 100,
          attribute: `${total.attribute} ${String(count)} over ${over} ${over === 1 ? "zone" : "zones"}${zoneCount === undefined ? ", as in the file" : ""}`,
        },
        number,
      );
    };

    const policies = asg
      ? pointingAt(asg, "aws_autoscaling_policy").filter(
          (policy) =>
            at(policy.values, ["policy_type"]) === "TargetTrackingScaling",
        )
      : [];
    const scaling = policies.length > 0;
    if (asg || instance) {
      compare(
        label("stack.scaling"),
        stack.scaling,
        constant(
          (asg ?? instance) as Node,
          scaling,
          asg ? "a target-tracking aws_autoscaling_policy" : "aws_instance",
        ),
        (value) => value === true,
      );
    }
    if (asg) {
      perZone(
        label("stack.targetsPerZone"),
        stack.targetsPerZone,
        read(asg, ["min_size"]),
      );
    } else if (instance) {
      perZone(
        label("stack.targetsPerZone"),
        stack.targetsPerZone,
        constant(instance, instances.length, "instances"),
      );
    }
    const [policy] = policies;
    if (asg && policy && stack.scaling) {
      perZone(
        label("stack.maxPerZone"),
        stack.maxPerZone,
        read(asg, ["max_size"]),
      );
      compare(
        label("stack.boot"),
        stack.boot,
        read(asg, ["default_instance_warmup"]),
        number,
      );
      compare(
        label("stack.healthCheckType"),
        stack.healthCheckType,
        read(asg, ["health_check_type"]),
        text,
      );
      compare(
        label("stack.cpuTarget"),
        stack.cpuTarget,
        read(policy, ["target_tracking_configuration", 0, "target_value"]),
        number,
      );
    }
    const template = asg
      ? pointedAtBy(asg, "aws_launch_template")[0]
      : undefined;
    if (template || instance) {
      compare(
        label("stack.instanceType"),
        stack.instanceType,
        read((template ?? instance) as Node, ["instance_type"]),
        text,
      );
    } else if (asg) {
      miss(
        label("stack.instanceType"),
        `${asg.address} has no aws_launch_template, so its instance type isn't read`,
      );
    }

    // How customers reach it: the records and health checks that point to it.
    if (accelerators.length === 0) {
      const record = pointingAt(balancer, "aws_route53_record")[0];
      if (!record) {
        miss(
          label("stack.entry"),
          `no Route 53 record points to ${balancer.address}`,
        );
      } else {
        const policy = [
          "failover",
          "latency",
          "weighted",
          "geolocation",
          "geoproximity",
          "cidr",
          "multivalue_answer",
        ].find(
          (kind) =>
            list(at(record.values, [`${kind}_routing_policy`])).length > 0 ||
            (kind === "multivalue_answer" &&
              at(record.values, ["multivalue_answer_routing_policy"]) === true),
        );
        if (policy && policy !== "failover" && policy !== "latency") {
          miss(
            label("stack.entry"),
            `${record.address} uses ${policy} routing, which loadbeam doesn't model`,
          );
        } else {
          const entry = policy ?? "alias";
          compare(
            label("stack.entry"),
            stack.entry,
            constant(
              record,
              entry,
              policy
                ? `${policy}_routing_policy`
                : "a record with no routing policy",
            ),
            text,
          );
          if (policy && stack.entry === entry) {
            // An alias record has no TTL of its own: clients keep the load
            // balancer's name for its TTL.
            compare(
              label("stack.ttl"),
              stack.ttl,
              list(at(record.values, ["alias"])).length > 0
                ? constant(
                    record,
                    defaults.dnsTtl,
                    "alias, the load balancer's own TTL",
                  )
                : read(record, ["ttl"]),
              number,
            );
          }
        }
      }
      if (stack.entry === "failover" || stack.entry === "latency") {
        const healthCheck = pointingAt(balancer, "aws_route53_health_check")[0];
        if (!healthCheck) {
          miss(
            label("stack.recordInterval"),
            `no Route 53 health check points to ${balancer.address}`,
          );
        } else {
          compare(
            label("stack.recordInterval"),
            stack.recordInterval,
            read(healthCheck, ["request_interval"]),
            number,
          );
          compare(
            label("stack.recordFailures"),
            stack.recordFailures,
            read(healthCheck, ["failure_threshold"]),
            number,
          );
        }
      }
    }
  }
  if (accelerators.length === 1) {
    compare(
      "stack.entry",
      stack.entry,
      constant(accelerators[0] as Node, "accelerator", `tags.${TAG_KEY}`),
      text,
    );
  }
  return result;
}

interface Paint {
  quiet(text: string): string;
  bad(text: string): string;
}

const where = (kind: Kind) => (kind === "plan" ? "the plan" : "the state");
const terraformName = (kind: Kind) =>
  kind === "plan" ? "the Terraform plan" : "the Terraform state";

/**
 * Text from a plan, safe for a terminal: no control characters, so a value
 * can't move the cursor or change the colours.
 */
const safe = (value: Value | undefined): string =>
  Array.from(String(value ?? ""), (c) => {
    const code = c.charCodeAt(0);
    return code < 32 || (code >= 127 && code < 160) ? " " : c;
  }).join("");

/** How many of the settings compared differ, such as "1 of 17 settings differs." */
const differing = ({ differences, compared }: Checked) =>
  `${differences.length} of ${compared} ${compared === 1 ? "setting" : "settings"} ${differences.length === 1 ? "differs" : "differ"}.`;

/** What a run prints first: the differences, or that the file matches. */
export function checkedText(
  checked: Checked,
  file: string,
  paint: Paint,
): string {
  const { kind, differences, pending, missing } = checked;
  const width =
    Math.max(
      0,
      ...[...differences, ...pending, ...missing].map(
        ({ setting }) => safe(setting).length,
      ),
    ) + 3;
  const indent = " ".repeat(width + 2);
  const name = (setting: string) => safe(setting).padEnd(width);
  const lines: string[] = [];
  if (differences.length > 0) {
    lines.push(
      paint.bad(
        `${file} does not match ${terraformName(kind)}: ${differing(checked)}`,
      ),
    );
    for (const difference of differences) {
      lines.push(
        `  ${name(difference.setting)}${safe(difference.file)} in ${file}, ${safe(difference.found)} in ${where(kind)}`,
        paint.quiet(
          `${indent}${safe(difference.where)}, ${safe(difference.attribute)}`,
        ),
      );
      if (difference.from) {
        lines.push(paint.quiet(`${indent}from ${safe(difference.from)}`));
      }
    }
    lines.push(`Change ${file} or the Terraform so that they agree.`);
  } else {
    lines.push(
      `${file} matches ${terraformName(kind)}: ${checked.compared} ${checked.compared === 1 ? "setting" : "settings"} compared.`,
    );
  }
  if (pending.length > 0) {
    lines.push("Not compared, known only after apply:");
    for (const item of pending) {
      lines.push(
        `  ${name(item.setting)}${safe(item.where)}, ${safe(item.attribute)}`,
      );
      if (item.from) {
        lines.push(
          paint.quiet(
            `${indent}from ${safe(item.from)}${item.created ? ", created in this plan" : ""}`,
          ),
        );
      }
    }
    lines.push("Check these after apply with --state.");
  }
  if (missing.length > 0) {
    lines.push("Not compared:");
    for (const item of missing) {
      lines.push(`  ${name(item.setting)}${safe(item.why)}`);
    }
  }
  return `${lines.join("\n")}\n`;
}
export const checkedJson = (checked: Checked): object => ({
  source: checked.kind,
  matches: checked.differences.length === 0,
  compared: checked.compared,
  differences: checked.differences.map((difference) => ({
    setting: difference.setting,
    file: difference.file,
    found: difference.found,
    resource: difference.where,
    attribute: difference.attribute,
    from: difference.from ?? null,
  })),
  notCompared: [
    ...checked.pending.map((item) => ({
      setting: item.setting,
      reason: "known only after apply",
      resource: item.where,
      attribute: item.attribute,
      from: item.from ?? null,
    })),
    ...checked.missing.map((item) => ({
      setting: item.setting,
      reason: item.why,
      resource: null,
      attribute: null,
      from: null,
    })),
  ],
});

/**
 * Markdown has no way to escape everything, so a cell keeps only characters
 * that can't start a link, an image, HTML or another column.
 */
const cell = (value: Value | undefined) =>
  safe(value).replace(/[^\w .,:=/()"'-]/g, " ");

export function checkedMarkdown(checked: Checked, file: string): string {
  const { kind, differences, pending, missing } = checked;
  const lines = [
    "### Loadbeam",
    "",
    differences.length > 0
      ? `**${cell(file)} does not match ${terraformName(kind)}.** ${differing(checked)} Nothing was run.`
      : `${cell(file)} matches ${terraformName(kind)}: ${checked.compared} settings compared.`,
    "",
  ];
  const rows = [
    ...differences.map(
      (difference) =>
        `| ${cell(difference.setting)} | ❌ ${cell(difference.file)} in ${cell(file)}, ${cell(difference.found)} in ${where(kind)} | ${cell(difference.where)}, ${cell(difference.attribute)} |`,
    ),
    ...pending.map(
      (item) =>
        `| ${cell(item.setting)} | Not compared: known only after apply | ${cell(item.where)}, ${cell(item.attribute)} |`,
    ),
    ...missing.map(
      (item) => `| ${cell(item.setting)} | Not compared: ${cell(item.why)} | |`,
    ),
  ];
  if (rows.length > 0) {
    lines.push("| Setting | Result | Resource |", "|---|---|---|", ...rows, "");
  }
  return lines.join("\n");
}
