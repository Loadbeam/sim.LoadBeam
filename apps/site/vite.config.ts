import { join } from "node:path";
import { sharedFiles } from "@loadbeam/ui/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { blogPage, blogPaths } from "./scripts/blog-page.ts";
import { highlight, unescapeHtml } from "./scripts/highlight.mjs";
import { landingResultsPlugin } from "./scripts/landing-results.ts";
import { specPage } from "./scripts/spec-page.mjs";

/**
 * The CLI page's source is cli.html, beside 404.html. It is served, and
 * written, as /cli/.
 */
function cliPage(): Plugin {
  return {
    name: "cli-page",
    // Vite writes the HTML late in the build, so this runs after it.
    enforce: "post",
    configureServer(server) {
      server.middlewares.use((request, _, next) => {
        const [path, query] = (request.url ?? "").split("?");
        if (path === "/cli/" || path === "/cli") {
          request.url = `/cli.html${query === undefined ? "" : `?${query}`}`;
        }
        next();
      });
    },
    // Samples are written as plain text in cli.html and coloured here, so the
    // page ships no highlighter.
    transformIndexHtml: {
      order: "pre",
      handler(html, { filename }) {
        if (!filename.endsWith("cli.html")) return html;
        let coloured = 0;
        const out = html.replace(
          /<pre><code class="language-([a-z]+)">([^<]*)<\/code><\/pre>/g,
          (_, language: string, code: string) => {
            coloured += 1;
            return `<pre><code class="language-${language}">${highlight(unescapeHtml(code), language)}</code></pre>`;
          },
        );
        // A sample with a tag inside, or written another way, would ship
        // uncoloured without a word, so the build stops instead.
        const samples = html.split('<code class="language-').length - 1;
        if (coloured !== samples) {
          throw new Error(
            `cli.html: ${samples - coloured} code sample(s) could not be coloured. Write them as plain text in <pre><code class="language-…">.`,
          );
        }
        return out;
      },
    },
    generateBundle(_, bundle) {
      const page = bundle["cli.html"];
      if (page?.type !== "asset") return;
      delete bundle["cli.html"];
      this.emitFile({
        type: "asset",
        fileName: "cli/index.html",
        source: page.source,
      });
    },
  };
}

export default defineConfig({
  // loadbeam.io: the landing page, the command line page, the docs and the blog.
  root: import.meta.dirname,
  plugins: [
    react(),
    sharedFiles(),
    specPage(blogPaths),
    blogPage(),
    landingResultsPlugin(),
    cliPage(),
  ],
  build: {
    outDir: join(import.meta.dirname, "dist"),
    emptyOutDir: true,
    target: "es2023",
    // Our content security policy allows neither data: URLs nor fetch, so
    // assets stay as files and the fetch-based preload polyfill is off.
    assetsInlineLimit: 0,
    modulePreload: { polyfill: false },
    rolldownOptions: {
      input: [
        "index.html",
        "docs/index.html",
        "blog/index.html",
        "blog/post.html",
        "cli.html",
        "404.html",
      ].map((page) => join(import.meta.dirname, page)),
    },
  },
});
