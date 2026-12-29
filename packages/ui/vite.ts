import { dirname, join, relative } from "node:path";
import type { Plugin } from "vite";

const SHARED = join(import.meta.dirname, "src");

/**
 * Lets either site's HTML name a file of this package as /@ui/…, such as a
 * font to preload or a brand mark. A build reaches it by a relative path, so
 * Vite hashes it like the site's own files; the dev server, through /@fs.
 */
export function sharedFiles(): Plugin {
  let serving = false;
  return {
    name: "loadbeam-shared-files",
    configResolved(config) {
      serving = config.command === "serve";
    },
    transformIndexHtml: {
      order: "pre",
      handler(html, { filename }) {
        const to = serving
          ? `/@fs${SHARED}/`
          : `${relative(dirname(filename), SHARED)}/`;
        return html.replaceAll("/@ui/", to);
      },
    },
  };
}
