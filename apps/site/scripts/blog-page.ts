// Turns the posts in apps/site/blog/posts into the blog at build time. Each
// post is a Markdown file beside a stack file. The numbers a post quotes, its
// tables and its link to the simulator all come from running that stack with
// the simulator's own engine, so they never drift from what the simulator says.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { judge } from "@loadbeam/cockpit/judge.ts";
import { bill } from "@loadbeam/engine/cost/bill.ts";
import { SAMPLE_LIMIT, simulate } from "@loadbeam/engine/engine/simulate.ts";
import { ENGINE_VERSION } from "@loadbeam/engine/engine/version.ts";
import { failuresFor } from "@loadbeam/engine/scenarios/own.ts";
import {
  buildScenario,
  buildStack,
  buildUsage,
} from "@loadbeam/engine/scenarios/setup.ts";
import {
  encodeLink,
  type StackFile,
} from "@loadbeam/engine/scenarios/share.ts";
import { AWS_PRICES } from "@loadbeam/engine/vendors/aws-prices.ts";
import { Marked } from "marked";
import type { Plugin } from "vite";
import { parse } from "yaml";
import {
  apply,
  combinations,
  readSet,
  readVary,
} from "../../../packages/cli/src/change.ts";
import { readStacks } from "../../../packages/cli/src/stacks.ts";
import { highlight } from "./highlight.mjs";

const SITE = "https://loadbeam.io";
const SIMULATOR = "https://sim.loadbeam.io/app/";
const POSTS = join(import.meta.dirname, "../blog/posts");

/** A post's front matter, as its Markdown file opens with it. */
export interface About {
  title: string;
  description: string;
  /** YYYY-MM-DD */
  date: string;
  author: string;
  /** The stack file beside the post: Current in the simulator. */
  stack: string;
  /** --set values that make Proposed from Current. */
  proposed: string[];
  /** One line under "Watch this failure play out". */
  watch: string;
}

export interface Post {
  slug: string;
  path: string;
  about: About;
  markdown: string;
  current: StackFile;
  proposed: StackFile;
}

/** @param {string} text */
const safe = (text: string) =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

const slugOf = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

const FIELDS = [
  "title",
  "description",
  "date",
  "author",
  "stack",
  "proposed",
  "watch",
] as const;

/** Reads one post, and refuses one that is missing anything the page needs. */
export function readPost(slug: string, text: string, dir = POSTS): Post {
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text);
  if (!match) throw new Error(`${slug}.md: starts without front matter.`);
  const about = parse(match[1] ?? "") as Partial<About>;
  for (const field of FIELDS) {
    if (about[field] === undefined) {
      throw new Error(`${slug}.md: the front matter has no ${field}.`);
    }
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(about.date))) {
    throw new Error(`${slug}.md: date is written YYYY-MM-DD.`);
  }
  const full = about as About;
  // Every field reaches the page, where a token in it would be filled in too.
  for (const field of FIELDS) {
    if (JSON.stringify(full[field]).includes("{{")) {
      throw new Error(`${slug}.md: ${field} may not hold {{.`);
    }
  }
  const current = readStacks(
    readFileSync(join(dir, full.stack), "utf8"),
    full.stack,
  );
  const proposed = apply(current, full.proposed.map(readSet)).file;
  return {
    slug,
    path: `/blog/${slug}/`,
    about: { ...full, date: String(full.date) },
    markdown: match[2] ?? "",
    current,
    proposed,
  };
}

/** Every post, newest first. */
export function readPosts(dir = POSTS): Post[] {
  return (
    readdirSync(dir)
      .filter((name) => name.endsWith(".md"))
      .map((name) => {
        const slug = name.replace(/\.md$/, "");
        // The name becomes the address, in HTML, the feed and the sitemap.
        if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
          throw new Error(
            `${name}: a post's file name is lowercase letters, digits and hyphens.`,
          );
        }
        return readPost(slug, readFileSync(join(dir, name), "utf8"), dir);
      })
      // Posts of one day keep the same order from build to build.
      .sort(
        (a, b) =>
          b.about.date.localeCompare(a.about.date) ||
          a.slug.localeCompare(b.slug),
      )
  );
}

/** The simulator with the post's stacks: Current, Proposed and its failures. */
export function linkOf(post: Post): string {
  const { current, proposed } = post;
  return (
    SIMULATOR +
    encodeLink({
      today: current.stack,
      proposed: proposed.stack,
      load: current.load,
      goal: current.goal,
      own: null,
      failure: current.failures[0] ?? "target",
      tests: current.failures,
      counts: current.counts,
    })
  );
}

const seconds = (value: number) =>
  Number.isFinite(value) ? `${Math.round(value)} s` : "never";
const count = (value: number) => value.toLocaleString("en-US");
const dollars = (value: number) => `$${count(Math.round(value))}`;

/**
 * The file's failures, run as `loadbeam run` runs them. The CLI's own module
 * also builds the report, whose fonts Node can't load while Vite reads this
 * config, so the same steps are here, and a test checks they agree with it.
 */
export function outcomeOf(file: StackFile) {
  const scenario = buildScenario(file.load);
  const stack = buildStack(file.stack);
  const plan = { load: file.load, today: file.stack, goal: file.goal };
  let failed = 0;
  let recovery = 0;
  let met = true;
  for (const id of file.failures) {
    const failures = failuresFor(id, null, stack, file.counts);
    const result = simulate({ ...scenario, failures }, stack, SAMPLE_LIMIT);
    failed += Math.round(result.failed / result.sampleRatio);
    if (result.failed > 0) {
      recovery = Math.max(
        recovery,
        result.timeToRecovery ?? Number.POSITIVE_INFINITY,
      );
    }
    met &&= judge(result, plan).met;
  }
  const cost = bill(
    stack,
    file.stack.instanceType,
    buildUsage(file.load),
    AWS_PRICES,
  ).total;
  return { failed, recovery, met, cost };
}

/** What one stack does in the post's failures, for {{recovery:current}} and the rest. */
function measure(file: StackFile) {
  const { failed, recovery, met, cost } = outcomeOf(file);
  return {
    recovery: seconds(recovery),
    failed: count(failed),
    cost: dollars(cost),
    goal: met ? "meets the goal" : "misses the goal",
  };
}

/**
 * A ```vary block: one --vary per line, run on Current as the CLI runs them,
 * shown as the table `loadbeam run --vary` prints.
 */
function varyTable(file: StackFile, block: string): string {
  const ranges = block
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map(readVary);
  // Headers read as the simulator's labels, with the unit where there is one.
  const head = ranges.map(({ setting }) => {
    const unit = setting.values.includes("in seconds") ? ", s" : "";
    return `<th scope="col">${safe(setting.label + unit)}</th>`;
  });
  const rows = combinations(ranges).map((assignments) => {
    const { failed, recovery, met, cost } = outcomeOf(
      apply(file, assignments).file,
    );
    const cells = assignments.map(
      ({ value }) => `<td>${safe(String(value))}</td>`,
    );
    return `<tr>${cells.join("")}<td>${met ? "Meets" : "Misses"}</td><td>${seconds(recovery)}</td><td>${count(failed)}</td><td>${dollars(cost)}</td></tr>`;
  });
  return `<div class="scroll" role="region" aria-label="${safe(ranges.map(({ setting }) => setting.label).join(", "))}, run by run" tabindex="0"><table><thead><tr>${head.join("")}<th scope="col">Goal</th><th scope="col">Recovers</th><th scope="col">Failed requests</th><th scope="col">Per month</th></tr></thead><tbody>${rows.join("")}</tbody></table></div>\n`;
}

/** The post's body, with its headings for "On this page". */
export function renderPost(post: Post) {
  const headings: { id: string; text: string }[] = [];
  const numbers = {
    current: measure(post.current),
    proposed: measure(post.proposed),
  };
  const link = linkOf(post);
  const filled = post.markdown.replace(
    /\{\{(recovery|failed|cost|goal):(current|proposed)\}\}/g,
    (
      _,
      what: keyof ReturnType<typeof measure>,
      which: "current" | "proposed",
    ) => numbers[which][what],
  );
  const left = filled.match(/\{\{[^}]*\}\}/);
  if (left)
    throw new Error(
      `${post.slug}.md: ${left[0]} is not a number the build knows.`,
    );
  const ids = new Set<string>();
  const marked = new Marked({
    renderer: {
      // A post is Markdown only: raw HTML could carry styles or scripts the
      // page's policy blocks, so it stops the build.
      html({ text }) {
        throw new Error(
          `${post.slug}.md: raw HTML is not allowed: ${text.trim().slice(0, 40)}`,
        );
      },
      code({ text, lang }) {
        if (lang === "vary") return varyTable(post.current, text);
        const language = lang?.match(/^[a-z]+$/)?.[0];
        const name = language ? ` class="language-${language}"` : "";
        return `<pre tabindex="0"><code${name}>${highlight(text, language)}</code></pre>\n`;
      },
      heading({ tokens, depth, text }) {
        const html = this.parser.parseInline(tokens);
        // "On this page" shows the words, without Markdown's marks.
        const plain = text.replace(/[`*_]/g, "");
        const id = slugOf(plain);
        if (!id || ids.has(id)) {
          throw new Error(
            `${post.slug}.md: the heading "${plain}" needs words of its own.`,
          );
        }
        ids.add(id);
        if (depth === 2) headings.push({ id, text: plain });
        return `<h${depth} id="${id}">${html}</h${depth}>\n`;
      },
      link({ href, tokens }) {
        const text = this.parser.parseInline(tokens);
        // [words](simulator) opens the post's stacks in the simulator.
        const to = href === "simulator" ? link : href;
        if (!/^(?:https:\/\/|\/|#)/.test(to)) {
          throw new Error(
            `${post.slug}.md: the link ${to} is not https, a path or a #.`,
          );
        }
        return `<a href="${safe(to)}">${text}</a>`;
      },
    },
  });
  const body = String(marked.parse(filled));
  return { body, headings, link };
}

const longDate = (date: string) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });

/** Minutes to read, at 230 words a minute. */
const minutes = (markdown: string) =>
  Math.max(1, Math.round(markdown.split(/\s+/).filter(Boolean).length / 230));

/** The post page's values, for blog/post.html. */
export function postValues(post: Post, posts: readonly Post[]) {
  const { body, headings, link } = renderPost(post);
  const url = `${SITE}${post.path}`;
  const index = posts.indexOf(post);
  const older = posts[index + 1];
  const newer = posts[index - 1];
  const step = (to: Post | undefined, word: string, name: string) =>
    to
      ? `<a class="${name}" href="${to.path}"><span>${word}</span>${safe(to.about.title)}</a>`
      : "";
  const data = {
    "@context": "https://schema.org",
    "@type": "BlogPosting",
    headline: post.about.title,
    description: post.about.description,
    datePublished: post.about.date,
    author: { "@type": "Person", name: post.about.author },
    publisher: { "@type": "Organization", name: "Loadbeam", url: SITE },
    mainEntityOfPage: url,
    image: `${SITE}/share.png`,
  };
  return {
    "{{blog:title}}": safe(`${post.about.title} | Loadbeam blog`),
    "{{blog:headline}}": safe(post.about.title),
    "{{blog:description}}": safe(post.about.description),
    "{{blog:url}}": url,
    "{{blog:date}}": post.about.date,
    "{{blog:longdate}}": longDate(post.about.date),
    "{{blog:author}}": safe(post.about.author),
    "{{blog:minutes}}": String(minutes(post.markdown)),
    "{{blog:body}}": body,
    "{{blog:watch}}": safe(post.about.watch),
    "{{blog:simulator}}": safe(link),
    "{{blog:engine}}": String(ENGINE_VERSION),
    "{{blog:onpage}}": headings
      .map(
        ({ id, text }) =>
          `<li><a class="sub" href="#${id}">${safe(text)}</a></li>`,
      )
      .join(""),
    "{{blog:pager}}": `${step(older, "Previous post", "previous")}${step(newer, "Next post", "next")}`,
    // In a script element the page never runs: < is escaped so no text can end it.
    "{{blog:data}}": JSON.stringify(data).replaceAll("<", "\\u003c"),
  };
}

/** The list of posts on /blog/: the newest large, the rest below it. */
export function listOf(posts: readonly Post[]): string {
  return posts
    .map((post, i) => {
      const { about, path } = post;
      const heading = i === 0 ? "h2" : "h3";
      return `<article class="${i === 0 ? "latest" : "older"}"><p class="meta"><time datetime="${about.date}">${longDate(about.date)}</time><span>${minutes(post.markdown)} min read</span></p><${heading}><a href="${path}">${safe(about.title)}</a></${heading}><p>${safe(about.description)}</p></article>`;
    })
    .join("\n");
}

/** An RSS 2.0 feed of every post, so readers and Dev.to can follow the blog. */
export function feedOf(posts: readonly Post[]): string {
  const items = posts
    .map(
      ({ about, path }) => `    <item>
      <title>${safe(about.title)}</title>
      <link>${SITE}${path}</link>
      <guid>${SITE}${path}</guid>
      <pubDate>${new Date(`${about.date}T12:00:00Z`).toUTCString()}</pubDate>
      <description>${safe(about.description)}</description>
    </item>`,
    )
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>Loadbeam blog</title>
    <link>${SITE}/blog/</link>
    <atom:link href="${SITE}/blog/feed.xml" rel="self" type="application/rss+xml" />
    <description>How outages spread, what failover really costs, and how Loadbeam is built.</description>
    <language>en</language>
${items}
  </channel>
</rss>
`;
}

/**
 * Fills every token in one pass, so a value is never searched for tokens
 * itself. A token the template names and the values lack stops the build.
 */
const fill = (template: string, values: Record<string, string>) => {
  const known = new Map(Object.entries(values));
  return template.replace(/\{\{blog:[a-z]+\}\}/g, (token) => {
    const value = known.get(token);
    if (value === undefined) throw new Error(`No value for ${token}.`);
    return value;
  });
};

/** Every blog page by address, from the index and post templates. */
export function renderBlog(index: string, post: string, posts = readPosts()) {
  const pages = new Map<string, string>([
    ["/blog/", fill(index, { "{{blog:list}}": listOf(posts) })],
  ]);
  for (const each of posts) {
    pages.set(each.path, fill(post, postValues(each, posts)));
  }
  return pages;
}

export function blogPage(): Plugin {
  const INDEX = "blog/index.html";
  const POST = "blog/post.html";
  let postTemplate = "";
  return {
    name: "blog-page",
    // Vite writes the HTML late in the build, so this runs after it.
    enforce: "post",
    configureServer(server) {
      server.middlewares.use((request, _, next) => {
        if (/^\/blog\/[a-z0-9-]+\/$/.test(request.url ?? "")) {
          request.url = `/blog/post.html?post=${request.url?.split("/")[2]}`;
        }
        next();
      });
    },
    transformIndexHtml: {
      order: "post",
      handler(html, context) {
        if (!context.server) return html;
        if (html.includes("{{blog:list}}")) {
          return fill(html, { "{{blog:list}}": listOf(readPosts()) });
        }
        if (!html.includes("{{blog:body}}")) return html;
        const slug = new URL(
          context.originalUrl ?? "",
          "http://x",
        ).searchParams.get("post");
        const posts = readPosts();
        const post = posts.find((each) => each.slug === slug) ?? posts[0];
        return post ? fill(html, postValues(post, posts)) : html;
      },
    },
    generateBundle: {
      order: "post",
      handler(_, bundle) {
        const index = bundle[INDEX];
        const post = bundle[POST];
        if (index?.type !== "asset" || post?.type !== "asset") return;
        postTemplate = String(post.source);
        delete bundle[POST];
        const posts = readPosts();
        const pages = renderBlog(String(index.source), postTemplate, posts);
        for (const [path, html] of pages) {
          if (path === "/blog/") {
            index.source = html;
            continue;
          }
          this.emitFile({
            type: "asset",
            fileName: `${path.slice(1)}index.html`,
            source: html,
          });
        }
        this.emitFile({
          type: "asset",
          fileName: "blog/feed.xml",
          source: feedOf(posts),
        });
      },
    },
  };
}

/** The blog's addresses, for the sitemap. */
export const blogPaths = (posts = readPosts()): string[] => [
  "/blog/",
  ...posts.map(({ path }) => path),
];
