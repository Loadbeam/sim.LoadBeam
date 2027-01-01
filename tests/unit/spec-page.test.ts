import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import {
  MOVED,
  renderSpec,
  sitemap,
  splitSpec,
} from "../../apps/site/scripts/spec-page.mjs";

const TEMPLATE =
  "<title>{{spec:title}}</title><nav>{{spec:tree}}</nav><h1>{{spec:heading}}</h1>{{spec:body}}<aside>{{spec:onpage}}</aside>{{spec:pager}}";

const SAMPLE = `# Title

Status line.

## 1. One thing

Intro.

### What it means

Text

## 2. Engine

### 2.1 Approach

First sentence. Second.

#### Part

More

### 2.2 Model

| A | B |
|---|---|
| 1 | 2 |
`;

test("each section is a page, and each numbered subsection a page under it", () => {
  const { pages } = splitSpec(SAMPLE);
  expect(pages.map((page) => page.path)).toEqual([
    "/docs/",
    "/docs/engine/",
    "/docs/engine/approach/",
    "/docs/engine/model/",
  ]);
  // Old single-page anchors stay with the page that holds them.
  expect(pages[0]?.ids).toEqual(["1-one-thing", "what-it-means"]);
  expect(pages[2]?.ids).toEqual(["2-1-approach", "part"]);
});

test("a page starts at h2, lists its headings, and links its neighbours", () => {
  const pages = renderSpec(SAMPLE, TEMPLATE);
  const first = pages.get("/docs/") ?? "";
  expect(first).toContain("<p>Status line.</p>");
  expect(first).toContain('<h2 id="what-it-means">What it means</h2>');
  expect(first).toContain(
    '<a class="sub" href="#what-it-means">What it means</a>',
  );
  expect(first).not.toContain("Title");
  const approach = pages.get("/docs/engine/approach/") ?? "";
  expect(approach).toContain("<h1>2.1 Approach</h1>");
  expect(approach).toContain('<h2 id="part">Part</h2>');
  expect(approach).toContain("<title>Approach, Engine | Loadbeam docs</title>");
  expect(approach).toContain('href="/docs/engine/"><span>Previous</span>');
  expect(approach).toContain('href="/docs/engine/model/"><span>Next</span>');
});

test("a section lists its subsections, with their opening sentence", () => {
  const engine = renderSpec(SAMPLE, TEMPLATE).get("/docs/engine/") ?? "";
  expect(engine).toContain(
    '<li><a href="/docs/engine/approach/">2.1 Approach</a><p>First sentence.</p></li>',
  );
  // A table is no description.
  expect(engine).toContain(
    '<li><a href="/docs/engine/model/">2.2 Model</a></li>',
  );
});

test("the tree opens the current section and answers for its old anchors", () => {
  const pages = renderSpec(SAMPLE, TEMPLATE);
  const first = pages.get("/docs/") ?? "";
  expect(first).toContain('data-was="2-engine 2-1-approach part 2-2-model"');
  expect(first).not.toContain('href="/docs/engine/approach/"');
  const approach = pages.get("/docs/engine/approach/") ?? "";
  expect(approach).toContain(
    '<a class="sub" href="/docs/engine/approach/" aria-current="page" data-was="2-1-approach part">Approach</a>',
  );
});

test("puts each diagram in the page, without the style the policy blocks", () => {
  const page =
    renderSpec(
      "## 4. Engine\n\n![How Loadbeam runs](docs/diagrams/runs.svg)\n",
      TEMPLATE,
    ).get("/docs/") ?? "";
  expect(page).toContain('<figure class="diagram">');
  expect(page).toContain('aria-label="How Loadbeam runs"');
  expect(page).toContain("<svg");
  expect(page).not.toContain("<style>");
  expect(page).not.toContain("<img");
});

test("the real specification makes pages with unique addresses and ids", () => {
  const { pages } = splitSpec(readFileSync("SPEC.md", "utf8"));
  const paths = pages.map((page) => page.path);
  expect(new Set(paths).size).toBe(paths.length);
  expect(paths).toContain("/docs/simulation-engine/architecture/");
  for (const html of renderSpec(
    readFileSync("SPEC.md", "utf8"),
    TEMPLATE,
  ).values()) {
    const ids = [...html.matchAll(/ id="([^"]+)"/g)].map(([, id]) => id);
    expect(new Set(ids).size).toBe(ids.length);
  }
});

test("the sitemap lists the landing page, the CLI page, the blog and every docs page", () => {
  const pages = renderSpec(readFileSync("SPEC.md", "utf8"), "{{spec:url}}");
  const blog = ["/blog/", "/blog/a-post/"];
  const xml = sitemap([...pages.keys()], blog);
  const listed = [...xml.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1]);
  expect(listed).toEqual([
    "https://loadbeam.io/",
    "https://loadbeam.io/cli/",
    "https://loadbeam.io/blog/",
    "https://loadbeam.io/blog/a-post/",
    ...[...pages.keys()].map((path) => `https://loadbeam.io${path}`),
  ]);
  // Each address is also the canonical address its page declares.
  for (const [path, html] of pages) {
    expect(html).toBe(`https://loadbeam.io${path}`);
  }
});

test("every moved anchor still leads to a heading that exists", () => {
  const { pages } = splitSpec(readFileSync("SPEC.md", "utf8"));
  // A page, or a heading on one.
  const own = new Set(
    pages.flatMap((page) => page.ids).filter((id) => !MOVED.has(id)),
  );
  for (const [was, now] of MOVED) {
    expect(own.has(now), `${was} leads to ${now}`).toBe(true);
    expect(
      pages.some((page) => page.ids.includes(was)),
      `${was} is on a page`,
    ).toBe(true);
  }
});
