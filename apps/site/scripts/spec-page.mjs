// Turns SPEC.md into the docs pages at build time. SPEC.md stays one file;
// each numbered section becomes a page, and each numbered subsection of it
// (4.2, say) a page of its own under it.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Marked } from "marked";
import { highlight } from "./highlight.mjs";

const EDIT = "https://github.com/Loadbeam/sim.LoadBeam/edit/main/SPEC.md";
/** The repository's root, where SPEC.md and its diagrams live. */
const ROOT = join(import.meta.dirname, "../../..");

/** @param {string} text */
const slug = (text) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

/** @param {string} text */
const safe = (text) =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll('"', "&quot;");

/**
 * A diagram in SPEC.md is an image, so GitHub shows it. The docs page puts the
 * SVG itself in the page instead, so its classes take the site's light or dark
 * colours. Its own <style> is for GitHub; the page's policy would block it.
 * @param {string} file
 * @param {string} alt
 */
const diagram = (file, alt) => {
  const svg = readFileSync(join(ROOT, file), "utf8").replace(
    /<style>[\s\S]*?<\/style>\n?/,
    "",
  );
  return `<figure class="diagram"><div class="scroll" role="region" aria-label="${alt}" tabindex="0">${svg}</div><button type="button" class="enlarge outline">View larger</button></figure>`;
};

/**
 * Anchors that have moved: the command line became section 6, which moved the
 * sections after it down one, its CI pages merged, and new pages moved the
 * later ones down. Old links still find their pages.
 */
export const MOVED = new Map([
  ["5-5-command-line", "6-command-line"],
  ["6-acceptance-tests", "7-acceptance-tests"],
  ["7-engineering", "8-engineering"],
  ["8-release-and-deployment", "9-release-and-deployment"],
  ["9-phases", "10-phases"],
  ["10-decisions", "11-decisions"],
  ["11-roadmap", "12-roadmap"],
  // Every anchor section 6 has had, pointing at where that page is now. The
  // list is read once, so each points at a final anchor, never another old one.
  ["6-1-quick-start", "6-1-quickstart-for-the-command-line"],
  ["6-2-stack-file", "6-4-stack-file"],
  ["6-2-creating-a-stack-file", "6-3-creating-a-stack-file"],
  ["6-3-stack-file", "6-4-stack-file"],
  ["6-3-options-and-reports", "6-7-options-and-reports"],
  ["6-4-explaining-a-setting", "6-2-explaining-a-setting"],
  ["6-4-exit-codes", "6-8-exit-codes"],
  ["6-5-github-actions", "6-10-ci-cd-pipelines"],
  ["6-5-ci-cd-pipelines", "6-10-ci-cd-pipelines"],
  ["6-5-testing-changes-to-a-stack", "6-6-comparing-settings"],
  ["6-6-other-ci", "6-10-ci-cd-pipelines"],
  ["6-6-coding-agents", "6-11-coding-agents"],
  ["6-6-options-and-reports", "6-7-options-and-reports"],
  ["6-7-coding-agents", "6-11-coding-agents"],
  ["6-7-upgrades", "6-12-upgrades"],
  ["6-7-exit-codes", "6-8-exit-codes"],
  ["6-8-upgrades", "6-12-upgrades"],
  ["6-8-when-a-file-is-refused", "6-13-when-a-file-is-refused"],
  ["6-8-ci-cd-pipelines", "6-10-ci-cd-pipelines"],
  ["6-9-when-a-file-is-refused", "6-13-when-a-file-is-refused"],
  ["6-9-coding-agents", "6-11-coding-agents"],
  ["6-10-upgrades", "6-12-upgrades"],
  ["6-11-when-a-file-is-refused", "6-13-when-a-file-is-refused"],
  // Checking the Terraform plan became 6.9, after Exit codes.
  ["6-9-ci-cd-pipelines", "6-10-ci-cd-pipelines"],
  ["6-10-coding-agents", "6-11-coding-agents"],
  ["6-11-upgrades", "6-12-upgrades"],
  ["6-12-when-a-file-is-refused", "6-13-when-a-file-is-refused"],
  // Places became customer locations, an infrastructure term.
  ["customer-places", "customer-locations"],
  // Testing changes split into Overriding a setting and Comparing settings.
  ["about-testing-changes", "about-comparing-settings"],
  ["running-with-changed-values", "running-with-a-different-value"],
  ["comparing-several-values", "comparing-values"],
  // The Quickstart now leaves comparing and saving to Comparing settings.
  ["comparing-other-values", "comparing-values"],
  ["saving-a-run", "saving-a-run-in-a-script-or-ci"],
]);

/**
 * @typedef {object} Page
 * @property {string} path The address, such as /docs/simulation-engine/.
 * @property {string} title The heading as written, such as "4. Simulation engine".
 * @property {number} depth 2 for a section, 3 for a subsection.
 * @property {import("marked").Token[]} tokens
 * @property {string[]} ids The single page's anchors that now lead here.
 * @property {Page | null} parent
 * @property {Page[]} children
 */

/**
 * Cuts the specification into pages, in reading order.
 * @param {string} markdown
 */
export function splitSpec(markdown) {
  const tokens = new Marked().lexer(markdown);
  /** @type {import("marked").Token[]} */
  const status = [];
  /** @type {Page[]} */
  const pages = [];
  /** @type {Page | null} */
  let section = null;
  /** @type {Page | null} */
  let current = null;
  for (const token of tokens) {
    if (token.type === "heading" && token.depth === 1) continue;
    if (token.type === "heading" && token.depth === 2) {
      const name = slug(token.text.replace(/^\d+\.\s*/, ""));
      section = {
        path: pages.length === 0 ? "/docs/" : `/docs/${name}/`,
        title: token.text,
        depth: 2,
        tokens: [],
        ids: [slug(token.text)],
        parent: null,
        children: [],
      };
      pages.push(section);
      current = section;
      continue;
    }
    if (
      token.type === "heading" &&
      token.depth === 3 &&
      section &&
      /^\d+\.\d+\s/.test(token.text)
    ) {
      const name = slug(token.text.replace(/^\d+\.\d+\s*/, ""));
      current = {
        path: `${section.path}${name}/`,
        title: token.text,
        depth: 3,
        tokens: [],
        ids: [slug(token.text)],
        parent: section,
        children: [],
      };
      section.children.push(current);
      pages.push(current);
      continue;
    }
    if (!current) {
      status.push(token);
      continue;
    }
    if (token.type === "heading") current.ids.push(slug(token.text));
    current.tokens.push(token);
  }
  for (const page of pages) {
    for (const [was, now] of MOVED)
      if (page.ids.includes(now)) page.ids.push(was);
  }
  // Sections first, each followed by its subsections, as the tree reads.
  const ordered = pages
    .filter((page) => page.depth === 2)
    .flatMap((page) => [page, ...page.children]);
  return { status, pages: ordered };
}

/**
 * The body of one page, with its headings moved up so the page starts at h2,
 * and the list of headings for "On this page".
 * @param {Page} page
 * @param {import("marked").Token[]} before
 */
function renderBody(page, before) {
  /** @type {Array<{ id: string, html: string }>} */
  const headings = [];
  let tables = 0;
  const lift = page.depth === 2 ? 1 : 2;
  const marked = new Marked({
    renderer: {
      code({ text, lang }) {
        const language = lang?.match(/^[a-z]+$/)?.[0];
        const name = language ? ` class="language-${language}"` : "";
        return `<pre><code${name}>${highlight(text, language)}</code></pre>\n`;
      },
      // GitHub shows "> [!NOTE]" as a note, so the docs do too.
      blockquote({ tokens }) {
        const html = this.parser.parse(tokens);
        const note = /^<p>\[!NOTE\]\s*/i;
        return note.test(html)
          ? `<aside class="note"><p class="note-title">Note</p><p>${html.replace(note, "")}</aside>\n`
          : `<blockquote>${html}</blockquote>\n`;
      },
      heading({ tokens, depth, text }) {
        const html = this.parser.parseInline(tokens);
        const id = slug(text);
        const level = Math.max(2, depth - lift);
        if (level === 2) headings.push({ id, html });
        // A renamed heading keeps its old anchor, so old links still scroll
        // to it.
        const was = [...MOVED]
          .filter(([old, now]) => now === id && !/^\d/.test(old))
          .map(([old]) => `<span id="${old}"></span>`)
          .join("");
        return `<h${level} id="${id}">${was}${html}</h${level}>\n`;
      },
    },
  });
  const list = /** @type {import("marked").TokensList} */ (
    Object.assign([...before, ...page.tokens], { links: {} })
  );
  const body = String(marked.parser(list))
    .replaceAll("<table>", () => {
      tables += 1;
      return `<div class="scroll" role="region" aria-label="Table ${tables}" tabindex="0"><table>`;
    })
    .replaceAll("</table>", "</table></div>")
    .replace(
      /<p><img src="(docs\/diagrams\/[a-z-]+\.svg)" alt="([^"]*)"><\/p>/g,
      (_, file, alt) => diagram(file, alt),
    )
    // Keyboard users can only scroll what they can focus.
    .replaceAll("<pre>", '<pre tabindex="0">');
  return { body, headings };
}

/** The first sentence of a page, for its description and its parent's list. @param {Page} page */
function firstSentence(page) {
  // Only an opening paragraph describes the page; one after a table does not.
  const paragraph = page.tokens.find((token) => token.type !== "space");
  if (paragraph?.type !== "paragraph") return "";
  const text = paragraph.text
    .replace(/\*\*|`|\[|\]\([^)]*\)/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const sentence = text.match(/^.*?[.:](?=\s|$)/)?.[0] ?? text;
  return sentence.replace(/:$/, ".");
}

/** @param {Page[]} pages @param {Page} here */
function tree(pages, here) {
  const open = here.parent ?? here;
  return pages
    .filter((page) => page.depth === 2)
    .map((page) => {
      // A section also answers for its subsections, which the tree may hide.
      const ids = [page.ids, ...page.children.map((child) => child.ids)].flat();
      const was = ` data-was="${ids.join(" ")}"`;
      const current = page === here ? ' aria-current="page"' : "";
      const fold = page.children.length
        ? `<span aria-hidden="true">${page === open ? "▾" : "▸"}</span>`
        : "";
      const link = `<a class="section" href="${page.path}"${current}${was}>${safe(page.title)}${fold}</a>`;
      if (page !== open || page.children.length === 0)
        return `<li>${link}</li>`;
      const children = page.children
        .map((child) => {
          const on = child === here ? ' aria-current="page"' : "";
          const name = child.title.replace(/^\d+\.\d+\s*/, "");
          return `<li><a class="sub" href="${child.path}"${on} data-was="${child.ids.join(" ")}">${safe(name)}</a></li>`;
        })
        .join("");
      return `<li>${link}<ol>${children}</ol></li>`;
    })
    .join("\n");
}

/**
 * @param {Page[]} pages
 * @param {Page} page
 * @param {import("marked").Token[]} status
 */
function renderPage(pages, page, status) {
  const { body, headings } = renderBody(page, page === pages[0] ? status : []);
  const list = page.children.length
    ? `<ul class="subpages">${page.children
        .map(
          (child) =>
            `<li><a href="${child.path}">${safe(child.title)}</a>${
              firstSentence(child) ? `<p>${safe(firstSentence(child))}</p>` : ""
            }</li>`,
        )
        .join("")}</ul>`
    : "";
  const trail = [
    `<li><a href="/docs/">Docs</a></li>`,
    ...(page.parent
      ? [
          `<li><a href="${page.parent.path}">${safe(page.parent.title)}</a></li>`,
        ]
      : []),
    `<li aria-current="page">${safe(page.title)}</li>`,
  ].join("");
  const index = pages.indexOf(page);
  const step = (
    /** @type {Page | undefined} */ to,
    /** @type {string} */ word,
  ) =>
    to
      ? `<a class="${word.toLowerCase()}" href="${to.path}"><span>${word}</span>${safe(to.title)}</a>`
      : "";
  const pager = `${step(pages[index - 1], "Previous")}${step(pages[index + 1], "Next")}`;
  const onPage = headings.length
    ? `<h2>On this page</h2><ol>${headings
        .map(
          ({ id, html }) => `<li><a class="sub" href="#${id}">${html}</a></li>`,
        )
        .join("")}</ol>`
    : "";
  const name = page.title.replace(/^\d+(\.\d+)?\.?\s*/, "");
  const title = page.parent
    ? `${name}, ${page.parent.title.replace(/^\d+\.\s*/, "")} | Loadbeam docs`
    : `${name} | Loadbeam docs`;
  return {
    "{{spec:title}}": safe(title),
    "{{spec:description}}": safe(
      firstSentence(page) || `${name}, from the Loadbeam specification.`,
    ),
    "{{spec:url}}": `https://loadbeam.io${page.path}`,
    "{{spec:tree}}": tree(pages, page),
    "{{spec:trail}}": trail,
    "{{spec:heading}}": safe(page.title),
    "{{spec:body}}": body + list,
    "{{spec:pager}}": pager,
    "{{spec:onpage}}": onPage,
    "{{spec:edit}}": EDIT,
  };
}

/**
 * Every docs page, by address, filled into the page template.
 * @param {string} markdown
 * @param {string} template
 */
export function renderSpec(markdown, template) {
  const { status, pages } = splitSpec(markdown);
  return new Map(
    pages.map((page) => {
      const values = renderPage(pages, page, status);
      const html = Object.entries(values).reduce(
        (out, [token, value]) => out.replaceAll(token, () => value),
        template,
      );
      return [page.path, html];
    }),
  );
}

/**
 * A sitemap of the landing page, the CLI page, every docs page and the blog,
 * so search engines find them without having to follow links.
 * @param {string[]} docs Addresses of the docs pages, such as /docs/engine/.
 * @param {string[]} blog Addresses of the blog and its posts.
 */
export function sitemap(docs, blog = []) {
  const urls = ["/", "/cli/", ...blog, ...docs]
    .map((path) => `  <url><loc>https://loadbeam.io${path}</loc></url>`)
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls}
</urlset>
`;
}

/**
 * @param {() => string[]} blog The blog's addresses, for the sitemap.
 * @returns {import("vite").Plugin}
 */
export function specPage(blog = () => []) {
  const TEMPLATE = "docs/index.html";
  return {
    name: "spec-page",
    // Vite writes the HTML late in the build, so this runs after it.
    enforce: "post",
    configureServer(server) {
      // In development every docs address is served from the one template.
      server.middlewares.use((request, _, next) => {
        if (/^\/docs\/[a-z0-9-/]+\/$/.test(request.url ?? "")) {
          request.url = "/docs/index.html";
        }
        next();
      });
    },
    transformIndexHtml: {
      order: "post",
      handler(html, context) {
        if (!html.includes("{{spec:body}}")) return html;
        // A build fills every page in generateBundle, from this template.
        if (!context.server) return html;
        const pages = renderSpec(
          readFileSync(join(ROOT, "SPEC.md"), "utf8"),
          html,
        );
        const path = (context.originalUrl ?? "/docs/").split(/[?#]/)[0] ?? "";
        return pages.get(path) ?? pages.get("/docs/") ?? html;
      },
    },
    generateBundle: {
      order: "post",
      handler(_, bundle) {
        const asset = bundle[TEMPLATE];
        if (asset?.type !== "asset") return;
        const pages = renderSpec(
          readFileSync(join(ROOT, "SPEC.md"), "utf8"),
          String(asset.source),
        );
        this.emitFile({
          type: "asset",
          fileName: "sitemap.xml",
          source: sitemap([...pages.keys()], blog()),
        });
        for (const [path, html] of pages) {
          if (path === "/docs/") {
            asset.source = html;
            continue;
          }
          this.emitFile({
            type: "asset",
            fileName: `${path.slice(1)}index.html`,
            source: html,
          });
        }
      },
    },
  };
}
