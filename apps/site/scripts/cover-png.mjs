// Renders each post's cover to the PNG that links to the post show, on
// LinkedIn, X and elsewhere: they take PNG or JPEG, not SVG. Run it after
// adding or changing a cover, and commit the PNG with it:
//
//   node apps/site/scripts/cover-png.mjs [slug ...]
//
// With no slug it renders every post. CHROME sets the browser to use.
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "@playwright/test";

const POSTS = join(import.meta.dirname, "../blog/posts");
const OUT = join(import.meta.dirname, "../public/blog/covers");
const FONTS = join(import.meta.dirname, "../../../packages/ui/src/fonts");

const wanted = process.argv.slice(2);
const slugs = readdirSync(POSTS)
  .filter((name) => name.endsWith(".md"))
  .map((name) => name.replace(/\.md$/, ""))
  .filter((slug) => wanted.length === 0 || wanted.includes(slug));

// The site's own fonts, so the preview reads as the page does.
/** @param {string} family @param {string} file @param {number | string} weight */
const face = (family, file, weight) =>
  `@font-face{font-family:"${family}";src:url("${pathToFileURL(join(FONTS, file))}") format("woff2");font-weight:${weight}}`;
const css = [
  face("Barlow", "barlow-latin-400-normal.woff2", 400),
  face(
    "Barlow Semi Condensed",
    "barlow-semi-condensed-latin-700-normal.woff2",
    700,
  ),
  face("Red Hat Mono", "red-hat-mono-latin-600-normal.woff2", "100 900"),
  "body{margin:0}svg{display:block;width:1200px;height:630px}",
].join("");

const dir = mkdtempSync(join(tmpdir(), "covers-"));
const browser = await chromium.launch(
  process.env.CHROME ? { executablePath: process.env.CHROME } : {},
);
const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
for (const slug of slugs) {
  const post = readFileSync(join(POSTS, `${slug}.md`), "utf8");
  const cover = /^cover: ([a-z0-9-]+\.svg)$/m.exec(post)?.[1];
  if (!cover) throw new Error(`${slug}.md has no cover.`);
  const file = join(dir, `${slug}.html`);
  writeFileSync(
    file,
    `<!doctype html><style>${css}</style>${readFileSync(join(POSTS, cover), "utf8")}`,
  );
  await page.goto(pathToFileURL(file).href);
  await page.evaluate(() => document.fonts.ready);
  await page.locator("svg").screenshot({ path: join(OUT, `${slug}.png`) });
  console.log(`Wrote public/blog/covers/${slug}.png`);
}
await browser.close();
rmSync(dir, { recursive: true });
