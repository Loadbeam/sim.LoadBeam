import { expect, test } from "vitest";
import { renderSpec } from "../../scripts/spec-page.mjs";

test("links each section of the specification", () => {
  const { body, contents } = renderSpec("# Title\n\n## 1. One thing\n\nText\n");
  expect(contents).toBe('<li><a href="#1-one-thing">1. One thing</a></li>');
  expect(body).toContain('<h2 id="1-one-thing">1. One thing</h2>');
  expect(body).not.toContain("Title");
});

test("puts each diagram in the page, without the style the policy blocks", () => {
  const { body } = renderSpec(
    "## 4. Engine\n\n![How Loadbeam runs](docs/diagrams/runs.svg)\n",
  );
  expect(body).toContain('<figure class="diagram">');
  expect(body).toContain('aria-label="How Loadbeam runs"');
  expect(body).toContain("<svg");
  expect(body).not.toContain("<style>");
  expect(body).not.toContain("<img");
});
