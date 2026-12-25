// Turns SPEC.md into the body of the docs page at build time.
import { readFileSync } from "node:fs";

import { Marked } from "marked";

/**
 * A diagram in SPEC.md is an image, so GitHub shows it. The docs page puts the
 * SVG itself in the page instead, so its classes take the site's light or dark
 * colours. Its own <style> is for GitHub; the page's policy would block it.
 * @param {string} file
 * @param {string} alt
 */
const diagram = (file, alt) => {
  const svg = readFileSync(file, "utf8").replace(
    /<style>[\s\S]*?<\/style>\n?/,
    "",
  );
  return `<figure class="diagram"><div class="scroll" role="region" aria-label="${alt}" tabindex="0">${svg}</div></figure>`;
};

/** @param {string} text */
const slug = (text) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

/** @param {string} markdown */
export function renderSpec(markdown) {
  /** @type {Array<{ id: string, html: string }>} */
  const sections = [];
  let tables = 0;
  const marked = new Marked({
    renderer: {
      heading({ tokens, depth, text }) {
        const html = this.parser.parseInline(tokens);
        // The page has its own title.
        if (depth === 1) return "";
        const id = slug(text);
        if (depth === 2) sections.push({ id, html });
        return `<h${depth} id="${id}">${html}</h${depth}>\n`;
      },
    },
  });
  const body = String(marked.parse(markdown))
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
  const contents = sections
    .map(({ id, html }) => `<li><a href="#${id}">${html}</a></li>`)
    .join("\n");
  return { body, contents };
}

/** @returns {import("vite").Plugin} */
export function specPage() {
  return {
    name: "spec-page",
    transformIndexHtml: {
      order: "pre",
      handler(html) {
        if (!html.includes("<!-- spec:body -->")) return html;
        const { body, contents } = renderSpec(readFileSync("SPEC.md", "utf8"));
        return html
          .replace("<!-- spec:contents -->", () => contents)
          .replace("<!-- spec:body -->", () => body);
      },
    },
  };
}
