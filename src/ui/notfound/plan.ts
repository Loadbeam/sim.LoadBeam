// The text of the 404 page's terraform run. No page needed, so it can be tested.

export type Ink = "text" | "quiet" | "add" | "warn" | "bad";
export interface Line {
  text: string;
  ink: Ink;
  bold: boolean;
  /** How long to wait after it, in ms. */
  wait: number;
}

/**
 * The address someone asked for. It comes from a stranger, so it is shown as
 * text only, decoded where it can be, without control characters, and cut short.
 */
export function pathOf(raw: string): string {
  let path = raw;
  try {
    path = decodeURIComponent(raw);
  } catch {
    // A malformed escape stays as it was typed.
  }
  // biome-ignore lint/suspicious/noControlCharactersInRegex: removing them is the point.
  path = path.replace(/[\u0000-\u001f\u007f]/g, "");
  return path.length > 60 ? `${path.slice(0, 59)}…` : path || "/";
}

/** What each well-known probe gets in the plan, beyond the usual. */
const EXTRA: Record<string, [string, Ink][]> = {
  "/.env": [
    ["      + contents     = (sensitive value)", "add"],
    ["      + secrets      = []  # there were never any", "add"],
  ],
  "/wp-login.php": [
    ['      + cms          = "wordpress"', "add"],
    ["      + plugins      = 0  # this is a static site", "add"],
  ],
  "/.git/config": [
    ['      + remote       = "origin"', "add"],
    ["      + history      = (known never)", "add"],
  ],
  "/admin": [
    ['      + role         = "admin"', "add"],
    ['      + admin        = "not you"', "add"],
  ],
};

export const PROMPT = "$ terraform apply";

/** The run, line by line, for one address. */
export function script(path: string): Line[] {
  const id = `page["${path}"]`;
  const L = (text: string, ink: Ink = "text", wait = 70, bold = false) => ({
    text,
    ink,
    bold,
    wait,
  });
  const extra = EXTRA[path] ?? [["      + backdoor     = null", "add"]];
  return [
    L("", "text", 300),
    L("Initializing the backend...", "text", 500, true),
    L("Initializing provider plugins...", "text", 400, true),
    L(
      '- Finding loadbeam/internet versions matching "~> 404.0"...',
      "quiet",
      600,
    ),
    L(
      "- Installed loadbeam/internet v404.0.0 (unsigned, like your request)",
      "quiet",
      500,
    ),
    L(""),
    L(
      "Terraform used the selected providers to generate the following execution plan.",
      "text",
      300,
    ),
    L("Resource actions are indicated with the following symbols:"),
    L("  + create", "add"),
    L(""),
    L("Terraform will perform the following actions:", "text", 400, true),
    L(""),
    L(`  # ${id} will be created`, "text", 200, true),
    L(`  + resource "page" "${path}" {`, "add"),
    L(`      + path         = "${path}"`, "add"),
    L("      + exists       = false", "add"),
    ...extra.map(([text, ink]) => L(text, ink)),
    L('      + requested_by = "you"', "add"),
    L("      + approved_by  = (known after apply)", "add"),
    L("    }", "add"),
    L(""),
    L("Plan: 1 to add, 0 to change, 0 to destroy.", "text", 600, true),
    L(""),
    L("Do you want to perform these actions?", "text", 300, true),
    L("  Only 'yes' will be accepted to approve."),
    L(""),
    L("  Enter a value: yes", "text", 1100),
    L(""),
    L(`${id}: Creating...`, "text", 700, true),
    L(`${id}: Still creating... [10s elapsed]`, "text", 900, true),
    L(`${id}: Still creating... [20s elapsed]`, "text", 900, true),
    L(`${id}: Still creating... [4m04s elapsed]`, "text", 1300, true),
    L(""),
    L("╷", "bad", 500),
    L(`│ Error: creating page "${path}": 404 Not Found`, "bad", 70, true),
    L("│", "bad"),
    L(`│   with ${id},`, "bad"),
    L(`│   on main.tf line 404, in resource "page" "${path}":`, "bad"),
    L(`│  404: resource "page" "${path}" {`, "bad"),
    L("│", "bad"),
    L(
      "│ The page does not exist. It never existed. It has now been added",
      "bad",
    ),
    L("│ to the list of things that do not exist.", "bad"),
    L("╵", "bad", 900),
  ];
}
