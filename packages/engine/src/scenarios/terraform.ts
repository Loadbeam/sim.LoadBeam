import type { Goal } from "../engine/goal.ts";
import { GRACE } from "../engine/scaling.ts";
import { ALB_DEFAULTS } from "../vendors/aws-alb.ts";
import { NLB_DEFAULTS } from "../vendors/aws-nlb.ts";
import { AWS_REGIONS } from "../vendors/aws-regions.ts";
import { REGION_IDS, ZONE_LETTERS } from "./places.ts";
import { type Load, RANGES, type Setup } from "./setup.ts";

/**
 * The Proposed stack as one Terraform file for the AWS provider 6. Every value
 * comes from a share link or a field, which are untrusted, so each one is
 * checked or escaped before it is written: nothing can add a resource.
 */
export interface ExportInput {
  setup: Setup;
  load: Load;
  goal: Goal;
  /** The day it was tuned, as yyyy-mm-dd. */
  day: string;
}

export interface Exported {
  file: string;
  /** What the person fills in, per region and for the whole stack. */
  fillIn: { region: string; items: string[] }[];
  fillInEverywhere: string[];
  tuned: string[];
  notInFile: string[];
}

export const FILE_NAME = "loadbeam-proposed.tf";

const ALGORITHMS = new Set(["round_robin", "least_outstanding_requests"]);
const CHECK_TYPES = new Set(["EC2", "ELB"]);
// Instance type names: a family, a dot, a size. Anything else is refused.
const INSTANCE_TYPE = /^[a-z][a-z0-9-]*\.[a-z0-9]+$/;

/** Line ends, other control characters and the Unicode line breaks. */
const isControl = (c: string) => {
  const code = c.charCodeAt(0);
  return code < 0x20 || code === 0x7f || code === 0x2028 || code === 0x2029;
};

const NAMED: Record<string, string> = { "\n": "\\n", "\r": "\\r", "\t": "\\t" };

/** A string literal, with HCL's own escapes and its template markers doubled. */
export function hclString(value: string): string {
  const escaped = Array.from(
    value
      .replace(/\\/g, "\\\\")
      .replace(/"/g, '\\"')
      // A function, as "$$" in a replacement string means one "$".
      .replace(/\$\{/g, () => "$${")
      .replace(/%\{/g, () => "%%{"),
    (c) =>
      isControl(c)
        ? (NAMED[c] ?? `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`)
        : c,
  ).join("");
  return `"${escaped}"`;
}

/** A comment holds one line: anything that could end it becomes a space. */
const comment = (text: string) =>
  `# ${Array.from(text, (c) => (isControl(c) ? " " : c)).join("")}`;

function whole(value: number, least: number, most: number, what: string) {
  if (!Number.isInteger(value) || value < least || value > most) {
    throw new RangeError(
      `${what} must be a whole number from ${least} to ${most}.`,
    );
  }
  return String(value);
}

function regionOf(id: string): string {
  if (!(REGION_IDS as readonly string[]).includes(id)) {
    throw new RangeError("Unknown region.");
  }
  return id;
}

/** us-east-1 becomes us_east_1, for names inside the file. */
const label = (region: string) => region.replace(/-/g, "_");

const percentage = (value: number | "off") =>
  value === "off"
    ? hclString("off")
    : hclString(whole(value, 1, 100, "A percentage"));

const thousands = (n: number) => Math.round(n).toLocaleString("en");

export function exportStack(input: ExportInput): Exported {
  const { setup, load, goal } = input;
  const regions = setup.regions.map(({ id, zones }) => ({
    id: regionOf(id),
    name: label(id),
    zones: Number(
      whole(
        zones,
        1,
        AWS_REGIONS[id as keyof typeof AWS_REGIONS].zones,
        "Zones",
      ),
    ),
  }));
  if (regions.length === 0) throw new RangeError("A stack needs a region.");
  if (!INSTANCE_TYPE.test(setup.instanceType)) {
    throw new RangeError("Unknown instance type.");
  }
  const alb = setup.balancer === "ALB";
  if (!alb && setup.balancer !== "NLB")
    throw new RangeError("Unknown load balancer.");
  if (alb && !ALGORITHMS.has(setup.algorithm)) {
    throw new RangeError("Unknown algorithm.");
  }
  if (setup.scaling && !CHECK_TYPES.has(setup.healthCheckType)) {
    throw new RangeError("Unknown health check type.");
  }
  const perZone = Number(
    whole(
      setup.targetsPerZone,
      1,
      RANGES.targetsPerZone.max,
      "Targets per zone",
    ),
  );
  const maxPerZone = setup.scaling
    ? Number(
        whole(
          Math.max(setup.maxPerZone, perZone),
          1,
          RANGES.maxPerZone.max,
          "Most targets per zone",
        ),
      )
    : perZone;
  const acm = setup.certificate === "acm";
  const entry = setup.entry;
  if (!["alias", "failover", "latency", "accelerator"].includes(entry)) {
    throw new RangeError("Unknown entry point.");
  }
  const route53 = entry !== "accelerator";
  const needsDomain = route53 || acm;
  const base = alb ? ALB_DEFAULTS : NLB_DEFAULTS;
  const healthy = whole(
    base.healthCheck.HealthyThresholdCount,
    2,
    10,
    "Healthy threshold",
  );

  const out: string[] = [];
  const line = (text = "") => out.push(text);
  const block = (head: string, body: () => void) => {
    line(`${head} {`);
    body();
    line("}");
    line();
  };

  // The header: where it came from, and what AWS has no setting for.
  const notInFile = [
    `Traffic: ${thousands(load.traffic)} requests a second, ${load.peak} times at peak`,
    "Where your customers are",
    "How clients treat DNS",
    `The recovery goal of ${goal.recovery} s and availability of ${Number((goal.availability * 100).toPrecision(6))}%`,
  ];
  line(
    comment(`Loadbeam export: the Proposed stack, as tuned on ${input.day}.`),
  );
  line(comment("Fill in the variables, then: terraform init, plan, apply."));
  line("#");
  line(comment("Not in this file, because AWS has no setting for it:"));
  for (const text of notInFile) line(comment(`  ${text}.`));
  line("#");
  line(comment("Security groups, listener rules and tags are yours to add."));
  const optIn = regions.filter(
    ({ id }) => "optIn" in AWS_REGIONS[id as keyof typeof AWS_REGIONS],
  );
  if (optIn.length > 0) {
    line(
      comment(
        `Turn on ${optIn.map(({ id }) => id).join(", ")} in your account first.`,
      ),
    );
  }
  line();

  block("terraform", () => {
    line('  required_version = ">= 1.5"');
    line("  required_providers {");
    line('    aws = { source = "hashicorp/aws", version = "~> 6.0" }');
    line("  }");
  });

  // Global Accelerator's API is in us-west-2, whichever regions it serves.
  const providers = new Set(regions.map(({ id }) => id));
  if (entry === "accelerator") providers.add("us-west-2");
  for (const id of providers) {
    block('provider "aws"', () => {
      line(`  alias  = ${hclString(label(id))}`);
      line(`  region = ${hclString(id)}`);
    });
  }

  const fillIn = regions.map(({ id, zones }) => ({
    region: id,
    items: [
      "VPC",
      `${zones === 1 ? "subnet" : "subnets"} for ${Array.from(ZONE_LETTERS.slice(0, zones)).join(" and ")}`,
      ...(alb && zones < 2
        ? ["a second subnet in another zone, for the ALB"]
        : []),
      "image",
      ...(acm ? [] : ["certificate"]),
    ],
  }));
  const fillInEverywhere: string[] = [];

  for (const { id, name, zones } of regions) {
    block(`variable ${hclString(name)}`, () => {
      line(
        `  description = ${hclString(`Your network, image${acm ? "" : " and certificate"} in ${id}.`)}`,
      );
      line("  type = object({");
      line("    vpc_id          = string");
      line(
        `    subnet_ids      = list(string) ${comment(zones === 1 ? "1, for zone a" : `${zones}, one per zone: ${Array.from(ZONE_LETTERS.slice(0, zones)).join(", ")}`)}`,
      );
      if (alb && zones < 2) {
        line("    alb_subnet_id   = string");
      }
      line("    ami_id          = string");
      if (!acm) line("    certificate_arn = string");
      line("  })");
    });
  }
  block('variable "target_port"', () => {
    line('  description = "The port your app listens on."');
    line("  type        = number");
    line("  default     = 80");
  });
  if (alb || route53) {
    block('variable "health_check_path"', () => {
      line('  description = "The page health checks ask for."');
      line("  type        = string");
      line('  default     = "/"');
    });
  }
  if (needsDomain) {
    fillInEverywhere.push("your domain name and its Route 53 hosted zone");
    block('variable "domain"', () => {
      line(
        `  description = ${hclString(route53 ? "The name customers use, and its Route 53 hosted zone." : "The name on the certificate, and its Route 53 hosted zone.")}`,
      );
      line("  type = object({");
      line("    name    = string");
      line("    zone_id = string");
      line("  })");
    });
  }

  for (const { id, name, zones } of regions) {
    const provider = `aws.${name}`;
    if (alb && zones < 2) {
      line(
        comment(
          "An ALB needs subnets in two zones. The second only holds its node, which forwards to the targets.",
        ),
      );
    }
    block(`resource "aws_lb" ${hclString(name)}`, () => {
      line(`  provider           = ${provider}`);
      line(`  name               = ${hclString(`loadbeam-${id}`)}`);
      line(
        `  load_balancer_type = ${hclString(alb ? "application" : "network")}`,
      );
      line(
        alb && zones < 2
          ? `  subnets            = concat(var.${name}.subnet_ids, [var.${name}.alb_subnet_id])`
          : `  subnets            = var.${name}.subnet_ids`,
      );
      line();
      line(`  ${comment("loadbeam run --plan finds the stack by this tag.")}`);
      line("  tags = {");
      line('    loadbeam = "stack"');
      line("  }");
    });

    block(`resource "aws_lb_target_group" ${hclString(name)}`, () => {
      line(`  provider    = ${provider}`);
      line(`  name        = ${hclString(`loadbeam-${id}`)}`);
      line("  port        = var.target_port");
      line(`  protocol    = ${hclString(alb ? "HTTP" : "TCP")}`);
      line(`  vpc_id      = var.${name}.vpc_id`);
      line('  target_type = "instance"');
      if (alb)
        line(
          `  load_balancing_algorithm_type     = ${hclString(setup.algorithm)}`,
        );
      line(
        `  load_balancing_cross_zone_enabled = ${hclString(setup.crossZone ? "true" : "false")}`,
      );
      line();
      line("  health_check {");
      line(`    protocol            = ${hclString(alb ? "HTTP" : "TCP")}`);
      if (alb) line("    path                = var.health_check_path");
      line(
        `    interval            = ${whole(setup.interval, 5, 300, "Health check interval")}`,
      );
      line(
        `    timeout             = ${whole(setup.timeout, 2, 120, "Health check timeout")}`,
      );
      line(
        `    unhealthy_threshold = ${whole(setup.unhealthy, 2, 10, "Unhealthy threshold")}`,
      );
      line(`    healthy_threshold   = ${healthy}`);
      line("  }");
      line();
      line("  target_group_health {");
      if (entry === "accelerator") {
        line(
          "    # No DNS failover threshold: AWS says to set none behind Global Accelerator.",
        );
      } else {
        line("    dns_failover {");
        line('      minimum_healthy_targets_count      = "1"');
        line(
          `      minimum_healthy_targets_percentage = ${percentage(setup.dnsPercent)}`,
        );
        line("    }");
      }
      line("    unhealthy_state_routing {");
      line('      minimum_healthy_targets_count      = "1"');
      line(
        `      minimum_healthy_targets_percentage = ${percentage(setup.routingPercent)}`,
      );
      line("    }");
      line("  }");
    });

    if (acm) {
      block(`resource "aws_acm_certificate" ${hclString(name)}`, () => {
        line(`  provider          = ${provider}`);
        line("  domain_name       = var.domain.name");
        line('  validation_method = "DNS"');
      });
      // Every region's certificate asks for the same record, so it is made
      // once, from the main region's request, and each region waits on it.
      if (name === regions[0]?.name) {
        block('resource "aws_route53_record" "acm_validation"', () => {
          line(`  provider = ${provider}`);
          line(
            `  for_each = { for o in aws_acm_certificate.${name}.domain_validation_options : o.domain_name => o }`,
          );
          line("  zone_id  = var.domain.zone_id");
          line("  name     = each.value.resource_record_name");
          line("  type     = each.value.resource_record_type");
          line("  records  = [each.value.resource_record_value]");
          line("  ttl      = 300");
        });
      }
      block(
        `resource "aws_acm_certificate_validation" ${hclString(name)}`,
        () => {
          line(`  provider                = ${provider}`);
          line(`  certificate_arn         = aws_acm_certificate.${name}.arn`);
          line(
            "  validation_record_fqdns = [for r in aws_route53_record.acm_validation : r.fqdn]",
          );
        },
      );
    }

    block(`resource "aws_lb_listener" ${hclString(name)}`, () => {
      line(`  provider          = ${provider}`);
      line(`  load_balancer_arn = aws_lb.${name}.arn`);
      line("  port              = 443");
      line(`  protocol          = ${hclString(alb ? "HTTPS" : "TLS")}`);
      line('  ssl_policy        = "ELBSecurityPolicy-TLS13-1-2-2021-06"');
      line(
        `  certificate_arn   = ${acm ? `aws_acm_certificate_validation.${name}.certificate_arn` : `var.${name}.certificate_arn`}`,
      );
      line();
      line("  default_action {");
      line('    type             = "forward"');
      line(`    target_group_arn = aws_lb_target_group.${name}.arn`);
      line("  }");
    });

    if (setup.scaling) {
      block(`resource "aws_launch_template" ${hclString(name)}`, () => {
        line(`  provider      = ${provider}`);
        line(`  name          = ${hclString(`loadbeam-${id}`)}`);
        line(`  image_id      = var.${name}.ami_id`);
        line(`  instance_type = ${hclString(setup.instanceType)}`);
      });
      line(
        comment(
          `From ${perZone} to ${maxPerZone} targets ${zones === 1 ? "in its one zone" : `in each of ${zones} zones`}.`,
        ),
      );
      block(`resource "aws_autoscaling_group" ${hclString(name)}`, () => {
        line(`  provider                = ${provider}`);
        line(`  name                    = ${hclString(`loadbeam-${id}`)}`);
        line(`  vpc_zone_identifier     = var.${name}.subnet_ids`);
        line(`  min_size                = ${perZone * zones}`);
        line(`  desired_capacity        = ${perZone * zones}`);
        line(`  max_size                = ${maxPerZone * zones}`);
        line(`  health_check_type       = ${hclString(setup.healthCheckType)}`);
        line(`  health_check_grace_period = ${GRACE}`);
        line(
          `  default_instance_warmup = ${whole(setup.boot, 0, 3600, "Boot time")}`,
        );
        line(`  target_group_arns       = [aws_lb_target_group.${name}.arn]`);
        line();
        line("  launch_template {");
        line(`    id      = aws_launch_template.${name}.id`);
        line('    version = "$Latest"');
        line("  }");
      });
      block(`resource "aws_autoscaling_policy" ${hclString(name)}`, () => {
        line(`  provider               = ${provider}`);
        line(`  name                   = ${hclString(`loadbeam-cpu-${id}`)}`);
        line(`  autoscaling_group_name = aws_autoscaling_group.${name}.name`);
        line('  policy_type            = "TargetTrackingScaling"');
        line();
        line("  target_tracking_configuration {");
        line("    predefined_metric_specification {");
        line('      predefined_metric_type = "ASGAverageCPUUtilization"');
        line("    }");
        line(
          `    target_value = ${whole(setup.cpuTarget, 1, 100, "CPU target")}`,
        );
        line("  }");
      });
    } else {
      block(`resource "aws_instance" ${hclString(name)}`, () => {
        line(`  provider      = ${provider}`);
        line(
          `  count         = ${perZone * zones} ${comment(zones === 1 ? "all in one zone" : `${perZone} in each of ${zones} zones`)}`,
        );
        line(`  ami           = var.${name}.ami_id`);
        line(`  instance_type = ${hclString(setup.instanceType)}`);
        line(
          zones === 1
            ? `  subnet_id     = var.${name}.subnet_ids[0]`
            : `  subnet_id     = var.${name}.subnet_ids[count.index % ${zones}]`,
        );
      });
      block(
        `resource "aws_lb_target_group_attachment" ${hclString(name)}`,
        () => {
          line(`  provider         = ${provider}`);
          line(`  count            = ${perZone * zones}`);
          line(`  target_group_arn = aws_lb_target_group.${name}.arn`);
          line(`  target_id        = aws_instance.${name}[count.index].id`);
          line("  port             = var.target_port");
        },
      );
    }
  }

  if (entry === "accelerator") {
    const ga = "aws.us_west_2";
    block('resource "aws_globalaccelerator_accelerator" "proposed"', () => {
      line(`  provider        = ${ga}`);
      line('  name            = "loadbeam-proposed"');
      line('  ip_address_type = "IPV4"');
      line("  enabled         = true");
      line();
      line(`  ${comment("loadbeam run --plan finds the stack by this tag.")}`);
      line("  tags = {");
      line('    loadbeam = "stack"');
      line("  }");
    });
    block('resource "aws_globalaccelerator_listener" "https"', () => {
      line(`  provider        = ${ga}`);
      line(
        "  accelerator_arn = aws_globalaccelerator_accelerator.proposed.arn",
      );
      line('  protocol        = "TCP"');
      line();
      line("  port_range {");
      line("    from_port = 443");
      line("    to_port   = 443");
      line("  }");
    });
    for (const { id, name } of regions) {
      block(
        `resource "aws_globalaccelerator_endpoint_group" ${hclString(name)}`,
        () => {
          line(`  provider                = ${ga}`);
          line(
            "  listener_arn            = aws_globalaccelerator_listener.https.arn",
          );
          line(`  endpoint_group_region   = ${hclString(id)}`);
          line("  traffic_dial_percentage = 100");
          line();
          line("  endpoint_configuration {");
          line(`    endpoint_id = aws_lb.${name}.arn`);
          line("    weight      = 128");
          line("  }");
        },
      );
    }
    if (acm) {
      block('resource "aws_route53_record" "proposed"', () => {
        line(`  provider = ${ga}`);
        line("  zone_id  = var.domain.zone_id");
        line("  name     = var.domain.name");
        line('  type     = "A"');
        line();
        line("  alias {");
        line(
          "    name                   = aws_globalaccelerator_accelerator.proposed.dns_name",
        );
        line(
          "    zone_id                = aws_globalaccelerator_accelerator.proposed.hosted_zone_id",
        );
        line("    evaluate_target_health = true");
        line("  }");
      });
    }
    block('output "accelerator_dns_name"', () => {
      line(
        `  description = ${hclString(acm ? "The accelerator's own name. Your domain points to it." : "Point your domain here, with a CNAME or your DNS provider's alias.")}`,
      );
      line(
        "  value       = aws_globalaccelerator_accelerator.proposed.dns_name",
      );
    });
  } else if (entry === "alias") {
    const name = regions[0]?.name ?? "";
    block('resource "aws_route53_record" "proposed"', () => {
      line(`  provider = aws.${name}`);
      line("  zone_id  = var.domain.zone_id");
      line("  name     = var.domain.name");
      line('  type     = "A"');
      line();
      line("  alias {");
      line(`    name                   = aws_lb.${name}.dns_name`);
      line(`    zone_id                = aws_lb.${name}.zone_id`);
      line("    evaluate_target_health = true");
      line("  }");
    });
  } else {
    // A CNAME keeps the TTL that was tuned; an alias would use the load balancer's.
    regions.forEach(({ id, name }, i) => {
      block(`resource "aws_route53_health_check" ${hclString(name)}`, () => {
        line(`  provider          = aws.${name}`);
        line(`  fqdn              = aws_lb.${name}.dns_name`);
        line("  port              = 443");
        line('  type              = "HTTPS"');
        line("  resource_path     = var.health_check_path");
        line(
          `  request_interval  = ${setup.recordInterval === 10 ? "10" : "30"}`,
        );
        line(
          `  failure_threshold = ${whole(setup.recordFailures, 1, 10, "Failure threshold")}`,
        );
      });
      line(
        comment(
          "A CNAME cannot be the zone's own name: use one like app.example.com.",
        ),
      );
      block(`resource "aws_route53_record" ${hclString(name)}`, () => {
        line(`  provider        = aws.${name}`);
        line("  zone_id         = var.domain.zone_id");
        line("  name            = var.domain.name");
        line('  type            = "CNAME"');
        line(`  ttl             = ${whole(setup.ttl, 0, 172800, "TTL")}`);
        line(`  records         = [aws_lb.${name}.dns_name]`);
        line(`  set_identifier  = ${hclString(id)}`);
        line(`  health_check_id = aws_route53_health_check.${name}.id`);
        line();
        if (entry === "failover") {
          line("  failover_routing_policy {");
          line(`    type = ${hclString(i === 0 ? "PRIMARY" : "SECONDARY")}`);
        } else {
          line("  latency_routing_policy {");
          line(`    region = ${hclString(id)}`);
        }
        line("  }");
      });
    });
  }

  const targets = perZone * regions.reduce((sum, { zones }) => sum + zones, 0);
  const tuned = [
    `${regions.length} ${regions.length === 1 ? "region" : "regions"}: ${regions.map(({ id, zones }) => `${id} with ${zones} ${zones === 1 ? "zone" : "zones"}`).join(", ")}`,
    setup.scaling
      ? `Auto scaling from ${perZone} to ${maxPerZone} targets in each zone, ${setup.instanceType}, keeping CPU at ${setup.cpuTarget}%`
      : `${targets} targets, ${perZone} in each zone, ${setup.instanceType}`,
    alb
      ? `ALB, ${setup.algorithm.replace(/_/g, " ")}, cross-zone ${setup.crossZone ? "on" : "off"}`
      : `NLB, cross-zone ${setup.crossZone ? "on" : "off"}`,
    `Health check every ${setup.interval} s, ${setup.timeout} s timeout, out after ${setup.unhealthy} fails`,
    entry === "accelerator"
      ? acm
        ? "Global Accelerator, each client to its nearest healthy region"
        : "Global Accelerator, each client to its nearest healthy region. Point your domain at the name the file outputs"
      : entry === "alias"
        ? "Route 53 alias record"
        : `Route 53 ${entry} routing, TTL ${setup.ttl} s, checks every ${setup.recordInterval} s`,
    `${acm ? "ACM certificate" : "Imported certificate"} on ${alb ? "HTTPS" : "TLS"} 443`,
  ];

  while (out.at(-1) === "") out.pop();
  return {
    file: `${aligned(out).join("\n")}\n`,
    fillIn,
    fillInEverywhere,
    tuned,
    notInFile,
  };
}

const ATTRIBUTE = /^(\s*)([A-Za-z_][\w-]*)\s*= (.*)$/;

/**
 * Lines up the equals signs of attributes in a row, as terraform fmt does: a
 * row ends at a blank line, a comment line, a block or a value that goes on
 * over more lines, which terraform fmt leaves out of the row.
 */
function aligned(lines: string[]): string[] {
  const result = [...lines];
  let start = 0;
  while (start < result.length) {
    const first = ATTRIBUTE.exec(result[start] ?? "");
    if (!first) {
      start++;
      continue;
    }
    if (spans(first[3] ?? "")) {
      start++;
      continue;
    }
    let end = start;
    while (end + 1 < result.length) {
      const next = ATTRIBUTE.exec(result[end + 1] ?? "");
      if (!next || next[1] !== first[1] || spans(next[3] ?? "")) break;
      end++;
    }
    const rows = result
      .slice(start, end + 1)
      .map((text) => ATTRIBUTE.exec(text));
    const width = Math.max(...rows.map((row) => row?.[2]?.length ?? 0));
    rows.forEach((row, i) => {
      if (row)
        result[start + i] =
          `${row[1]}${(row[2] ?? "").padEnd(width)} = ${row[3]}`;
    });
    start = end + 1;
  }
  return result;
}

/** A value that opens more brackets than it closes goes on to later lines. */
function spans(value: string): boolean {
  let depth = 0;
  for (const c of value
    .replace(/"(?:[^"\\]|\\.)*"/g, '""')
    .replace(/#.*/, "")) {
    if ("{[(".includes(c)) depth++;
    if ("}])".includes(c)) depth--;
  }
  return depth > 0;
}
