// Writes the state that `terraform show -json` would give after applying a
// plan, until these fixtures can come from a real apply. Every value is known:
// one the plan didn't know gets a made-up value, the same as the attribute it
// refers to, so resources still point at each other as they would in AWS.
// node tests/fixtures/terraform/state-from-plan.mjs plan.json > state.json
import { readFileSync } from "node:fs";

/** @typedef {any} Json A value from the plan, as JSON.parse gives it. */

/** @type {Json} */
const plan = JSON.parse(readFileSync(String(process.argv[2]), "utf8"));
const config = new Map(
  plan.configuration.root_module.resources.map((/** @type {Json} */ r) => [
    r.address,
    r.expressions ?? {},
  ]),
);
const unknown = new Map(
  plan.resource_changes.map((/** @type {Json} */ c) => [
    c.address,
    c.change.after_unknown ?? {},
  ]),
);
/** Attributes that hold a list of what they refer to. */
const LISTS = new Set(["records", "target_group_arns", "security_groups"]);

/**
 * The expression at a path, a block being a list of one.
 * @param {Json} expressions
 * @param {string[]} path
 * @returns {Json}
 */
function expressionAt(expressions, path) {
  let here = expressions;
  for (const step of path) {
    const next = here?.[step];
    here = Array.isArray(next) ? next[0] : next;
  }
  return here;
}

/**
 * @param {Json} value
 * @param {Json} marks
 * @param {string} resource
 * @param {Json} expressions
 * @param {string[]} path
 * @returns {Json}
 */
function fill(value, marks, resource, expressions, path) {
  if (marks === true) {
    const [reference] = expressionAt(expressions, path)?.references ?? [];
    const made =
      reference && reference.split(".").length >= 3
        ? `made-up:${reference.replace(/\[[^\]]*\]/g, "")}`
        : `made-up:${resource}.${path.join(".")}`;
    return LISTS.has(path.at(-1) ?? "") ? [made] : made;
  }
  if (Array.isArray(marks) && Array.isArray(value)) {
    return value.map((/** @type {Json} */ item, /** @type {number} */ i) =>
      fill(item, marks[i] ?? false, resource, expressions, path),
    );
  }
  if (marks && typeof marks === "object") {
    const out = { ...(value ?? {}) };
    for (const [key, mark] of Object.entries(marks)) {
      out[key] = fill(value?.[key], mark, resource, expressions, [
        ...path,
        key,
      ]);
    }
    return out;
  }
  return value;
}

const resources = plan.planned_values.root_module.resources.map(
  (/** @type {Json} */ resource) => {
    const base = resource.address.replace(/\[[^\]]*\]/g, "");
    return {
      ...resource,
      values: fill(
        resource.values,
        unknown.get(resource.address),
        base,
        config.get(base),
        [],
      ),
    };
  },
);
process.stdout.write(
  `${JSON.stringify({ format_version: "1.0", terraform_version: plan.terraform_version, values: { root_module: { resources } } })}\n`,
);
