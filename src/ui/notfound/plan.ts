// The text of the 404 page's terraform run. No page needed, so it can be tested.
// It is the same for every address: the page never shows what was typed.

export type Ink = "text" | "quiet" | "add" | "change" | "gone";
export interface Line {
  text: string;
  ink: Ink;
  bold: boolean;
  /** How long to wait after it, in ms. */
  wait: number;
}

export const PROMPT = "$ terraform apply";

const L = (text = "", ink: Ink = "text", wait = 70, bold = false): Line => ({
  text,
  ink,
  bold,
  wait,
});
/** Terraform prints its headings and progress in bold. */
const B = (text: string, wait = 70, ink: Ink = "text") =>
  L(text, ink, wait, true);

export const SCRIPT: readonly Line[] = [
  L("", "text", 300),
  B("Initializing the backend...", 500),
  B("Initializing provider plugins...", 400),
  L(
    '- Finding hashicorp/the-page-you-wanted versions matching "~> 404"...',
    "quiet",
    700,
  ),
  L(
    "- Found 0 versions. Installing anyway. Confidence is a strategy.",
    "quiet",
    600,
  ),
  L(
    "- Installed loadbeam/vibes v0.0.404 (unverified, but it seemed nice)",
    "quiet",
    500,
  ),
  L(),
  B("Terraform will perform the following actions:", 400),
  L(),
  B("  # aws_page.the_one_you_wanted will be created", 200),
  L('  + resource "aws_page" "the_one_you_wanted" {', "add"),
  L("      + exists    = false", "add"),
  L('      + last_seen = "never"', "add"),
  L('      + owner     = "nobody, apparently"', "add"),
  L("      + tags      = {", "add"),
  L('          + "Environment" = "imaginary"', "add"),
  L('          + "CostCenter"  = "your curiosity"', "add"),
  L("        }", "add"),
  L("    }", "add", 300),
  L(),
  B("  # aws_intern.on_call will be updated in place", 200),
  L('  ~ resource "aws_intern" "on_call" {', "change"),
  L('      ~ status = "asleep" -> "very much awake"', "change"),
  L("      ~ coffee = 3 -> 7", "change"),
  L("    }", "change", 300),
  L(),
  B("  # aws_s3_bucket.backdoor will be destroyed", 200),
  L('  - resource "aws_s3_bucket" "backdoor" {', "gone"),
  L('      - name     = "definitely-not-a-backdoor"', "gone"),
  L(`      - contents = "a sticky note that says 'nice try'"`, "gone"),
  L("    }", "gone", 300),
  L(),
  B("Plan: 1 to add, 1 to change, 1 to destroy.", 500),
  L(),
  L("Changes to Outputs:"),
  L('  + excuse = "it worked on my machine"', "add", 600),
  L(),
  B("Do you want to perform these actions?", 300),
  L("  Only 'yes' will be accepted to approve."),
  L(),
  L("  Enter a value: yolo", "text", 1000),
  L("  Close enough.", "quiet", 700),
  L(),
  B("aws_intern.on_call: Modifying...", 600),
  B("aws_intern.on_call: Modifications complete after 2s [coffee=7]", 500),
  B("aws_s3_bucket.backdoor: Destroying...", 600),
  B(
    "aws_s3_bucket.backdoor: Destruction complete after 0s. There never was one.",
    500,
  ),
  B("aws_page.the_one_you_wanted: Creating...", 700),
  B("aws_page.the_one_you_wanted: Still creating... [10s elapsed]", 900),
  B("aws_page.the_one_you_wanted: Still creating... [20s elapsed]", 900),
  B(
    "aws_page.the_one_you_wanted: Still creating... [3 business days elapsed]",
    1300,
  ),
  L(),
  L("╷", "gone", 500),
  B("│ Error: creating aws_page.the_one_you_wanted: 404 Not Found", 70, "gone"),
  L("│", "gone"),
  L("│   on main.tf line 404:", "gone"),
  L("│  404:   exists = false", "gone"),
  L("│", "gone"),
  L("│ You set exists = false and then asked it to exist.", "gone"),
  L("│ We have all been there.", "gone"),
  L("╵", "gone", 600),
  L("╷", "change"),
  B('│ Warning: State lock held by "the intern" since 2019.', 70, "change"),
  L("╵", "change", 900),
];
