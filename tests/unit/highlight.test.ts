import { describe, expect, it } from "vitest";
import {
  escapeHtml,
  highlight,
  unescapeHtml,
} from "../../apps/site/scripts/highlight.mjs";

/**
 * What a reader, or a copy button, gets back from the HTML: the text between
 * tags. The highlighter escapes every < in the code, so each < opens a tag.
 */
function text(html: string) {
  let out = "";
  let inTag = false;
  for (const char of html) {
    if (char === "<") inTag = true;
    else if (char === ">" && inTag) inTag = false;
    else if (!inTag) out += char;
  }
  return unescapeHtml(out);
}

const SAMPLES: [string, string][] = [
  [
    "yaml",
    'name: Resilience\non: pull_request\njobs:\n  loadbeam:\n    steps:\n      - uses: actions/checkout@v7\n        with:\n          persist-credentials: false\n  targetsPerZone: 5 # Targets per zone: 1 to 5000\n  run: echo "$\u007b{ github.actor }}"\n  # ...one line for each setting',
  ],
  [
    "sh",
    "npx loadbeam stack.yaml --json | jq -r '.failures[] | select(.met | not) | .name'",
  ],
  ["json", '{ "passed": false,\n  "events": [{ "at": 30.3 }, …'],
  [
    "groovy",
    "pipeline {\n  // a comment\n  environment { npm_config_cache = \"$\u007bWORKSPACE}/.npm\" }\n  sh 'npx --yes loadbeam@0.8.0 stack.yaml'\n}",
  ],
  ["text", "Goal: recover within 60 s. <b>& more</b>"],
];

describe("highlight", () => {
  it.each(SAMPLES)(
    "keeps every character of %s, in order",
    (language, code) => {
      expect(text(highlight(code, language))).toBe(code);
    },
  );

  it.each(SAMPLES)(
    "leaves no markup from the %s sample unescaped",
    (language, code) => {
      const html = highlight(
        `${code}\n<script>alert(1)</script> "x" 'y' &`,
        language,
      );
      expect(html).not.toContain("<script");
      // Only the spans it adds are tags: nothing else opens one.
      const tags = html.match(/<[^>]*>/g) ?? [];
      for (const tag of tags)
        expect(tag).toMatch(/^<(?:span class="tok-[a-z]+"|\/span)>$/);
    },
  );

  it("marks YAML keys, values and comments", () => {
    const html = highlight("  interval: 30 # Check interval, s", "yaml");
    expect(html).toBe(
      '  <span class="tok-key">interval</span>: <span class="tok-literal">30</span> <span class="tok-comment"># Check interval, s</span>',
    );
  });

  it("finds a YAML comment only outside quotes", () => {
    expect(highlight('  run: echo "a # b" # note', "yaml")).toBe(
      '  <span class="tok-key">run</span>: echo <span class="tok-string">&quot;a # b&quot;</span> <span class="tok-comment"># note</span>',
    );
    expect(highlight("  url: http://x#y", "yaml")).not.toContain("tok-comment");
  });

  it("marks the command after a pipe, and flags and strings", () => {
    expect(highlight("npx a --json | jq -r '.x'", "sh")).toBe(
      '<span class="tok-command">npx</span> a <span class="tok-flag">--json</span> | <span class="tok-command">jq</span> <span class="tok-flag">-r</span> <span class="tok-string">&#39;.x&#39;</span>',
    );
  });

  it("tells JSON keys from string values", () => {
    expect(highlight('{ "name": "x", "met": true }', "json")).toBe(
      '{ <span class="tok-key">&quot;name&quot;</span>: <span class="tok-string">&quot;x&quot;</span>, <span class="tok-key">&quot;met&quot;</span>: <span class="tok-literal">true</span> }',
    );
  });

  it("leaves a language it does not know plain", () => {
    expect(highlight("a <b>", "markdown")).toBe(escapeHtml("a <b>"));
    expect(highlight("a", undefined)).toBe("a");
  });
});
