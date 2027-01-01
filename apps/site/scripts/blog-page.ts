// Turns the posts in apps/site/blog/posts into the blog at build time. Each
// post is a Markdown file beside a stack file. The numbers a post quotes, its
// tables and its link to the simulator all come from running that stack with
// the simulator's own engine, so they never drift from what the simulator says.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { judge } from "@loadbeam/cockpit/judge.ts";
import { bill } from "@loadbeam/engine/cost/bill.ts";
import { SAMPLE_LIMIT, simulate } from "@loadbeam/engine/engine/simulate.ts";
import { ENGINE_VERSION } from "@loadbeam/engine/engine/version.ts";
import { failuresFor, labelOf } from "@loadbeam/engine/scenarios/own.ts";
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
const AUTHORS = join(import.meta.dirname, "../blog/authors.yaml");
/** Where the site's own files are served from, such as author photos. */
const PUBLIC = join(import.meta.dirname, "../public");

/** A post's front matter, as its Markdown file opens with it. */
export interface About {
  title: string;
  description: string;
  /** YYYY-MM-DD */
  date: string;
  author: string;
  /** One of the blog's topics, such as DNS. Each has a page of its own. */
  topic: string;
  /** The cover beside the post, an SVG drawn for it at 1200 × 630. */
  cover: string;
  /** What the cover shows, for people who can't see it. */
  coverAlt: string;
  /** The stack file beside the post: Current in the simulator. */
  stack: string;
  /** --set values that make Proposed from Current. */
  proposed: string[];
  /** One line under "Watch this failure play out". */
  watch: string;
}

export interface Author {
  name: string;
  /** An address under apps/site/public, such as /blog/authors/name.jpg. */
  photo: string;
  bio: string;
  links: { name: string; url: string }[];
}

export interface Post {
  slug: string;
  path: string;
  about: About;
  author: Author;
  /** The cover's SVG, put in the page so it uses the page's fonts. */
  cover: string;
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
  "topic",
  "cover",
  "coverAlt",
  "stack",
  "proposed",
  "watch",
] as const;

/** The people who write posts, by name. */
export function readAuthors(file = AUTHORS): Map<string, Author> {
  const all = parse(readFileSync(file, "utf8")) as Record<
    string,
    Omit<Author, "name">
  >;
  return new Map(
    Object.entries(all).map(([name, author]) => {
      if (
        !/^\/blog\/authors\/[a-z0-9-]+\.(?:jpg|png|webp)$/.test(author.photo)
      ) {
        throw new Error(
          `authors.yaml: ${name}'s photo is a file in /blog/authors/.`,
        );
      }
      if (!existsSync(join(PUBLIC, author.photo))) {
        throw new Error(`authors.yaml: ${author.photo} is missing.`);
      }
      for (const link of author.links) {
        if (!/^https:\/\//.test(link.url)) {
          throw new Error(
            `authors.yaml: ${name}'s link ${link.url} is not https.`,
          );
        }
      }
      return [name, { ...author, name }];
    }),
  );
}

/**
 * A cover goes into the page as it is, so it may draw, and nothing else: no
 * scripts, styles, links or embedded pages, which the page's policy would
 * block or which could run.
 */
function readCover(slug: string, name: string, dir: string): string {
  if (!/^[a-z0-9-]+\.svg$/.test(name)) {
    throw new Error(`${slug}.md: cover is an .svg file beside the post.`);
  }
  const svg = readFileSync(join(dir, name), "utf8").trim();
  if (
    !/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 1200 630">/.test(
      svg,
    )
  ) {
    throw new Error(
      `${name}: a cover is an <svg> with viewBox "0 0 1200 630".`,
    );
  }
  if (
    /<(?:script|style|foreignobject|image|use|a)\b|\son[a-z]+\s*=|\s(?:style|href|xlink:href)\s*=/i.test(
      svg,
    )
  ) {
    throw new Error(`${name}: a cover holds shapes and text only.`);
  }
  return svg;
}

/** Reads one post, and refuses one that is missing anything the page needs. */
export function readPost(
  slug: string,
  text: string,
  dir = POSTS,
  authors = readAuthors(),
): Post {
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
  const author = authors.get(full.author);
  if (!author) {
    throw new Error(`${slug}.md: ${full.author} is not in authors.yaml.`);
  }
  if (!slugOf(full.topic)) {
    throw new Error(`${slug}.md: the topic needs letters or digits.`);
  }
  return {
    slug,
    path: `/blog/${slug}/`,
    about: { ...full, date: String(full.date) },
    author,
    cover: readCover(slug, full.cover, dir),
    markdown: match[2] ?? "",
    current,
    proposed,
  };
}

/** Every post, newest first. */
export function readPosts(dir = POSTS): Post[] {
  const authors = readAuthors();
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
        return readPost(
          slug,
          readFileSync(join(dir, name), "utf8"),
          dir,
          authors,
        );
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

/**
 * A ```chart block: one --vary line, drawn as a bar of recovery time for each
 * value, against the goal. Bars that miss it are red and say so, so colour is
 * never the only sign, and the same numbers follow as a table.
 */
function recoveryChart(file: StackFile, block: string): string {
  const lines = block
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length !== 1) {
    throw new Error("A chart block holds one --vary line.");
  }
  const range = readVary(lines[0] ?? "");
  const unit = range.setting.values.includes("in seconds") ? " s" : "";
  const goal = file.goal.recovery;
  const runs = combinations([range]).map((assignments) => {
    const { recovery, met } = outcomeOf(apply(file, assignments).file);
    return { value: `${assignments[0]?.value}${unit}`, recovery, met };
  });
  const most = Math.max(
    goal,
    ...runs.map(({ recovery }) =>
      Number.isFinite(recovery) ? recovery : goal,
    ),
  );
  const scale = 470 / (most * 1.1);
  const row = 48;
  const top = 34;
  const height = top + runs.length * row + 8;
  const goalX = 110 + goal * scale;
  const failures = file.failures
    .map((id) => labelOf(id, file.counts))
    .join(", ");
  // "Check interval" reads as "check interval" mid-sentence; "DNS TTL" stays.
  const label = range.setting.label.replace(/^[A-Z](?=[a-z])/, (letter) =>
    letter.toLowerCase(),
  );
  const title = `${failures}: recovery time by ${label}`;
  const bars = runs
    .map(({ value, recovery, met }, i) => {
      const y = top + i * row;
      const width = Number.isFinite(recovery)
        ? Math.max(2, recovery * scale)
        : 470;
      const words = `${seconds(recovery)}${met ? "" : ", misses"}`;
      return `<text class="chart-label" x="100" y="${y + 21}" text-anchor="end">${safe(value)}</text><rect class="chart-bar${met ? "" : " miss"}" x="110" y="${y + 4}" width="${width.toFixed(1)}" height="26"/><text class="chart-value" x="${(118 + width).toFixed(1)}" y="${y + 22}">${safe(words)}</text>`;
    })
    .join("");
  const rows = runs
    .map(
      ({ value, recovery, met }) =>
        `<tr><td>${safe(value)}</td><td>${seconds(recovery)}</td><td>${met ? "Meets" : "Misses"}</td></tr>`,
    )
    .join("");
  return `<figure class="chart"><p class="chart-title">${safe(title)}</p><div class="scroll plot" role="region" aria-label="${safe(title)}, as a chart" tabindex="0"><svg viewBox="0 0 720 ${height}" role="img" aria-label="${safe(`${title}. The goal is ${goal} s.`)}"><line class="chart-goal" x1="${goalX.toFixed(1)}" y1="6" x2="${goalX.toFixed(1)}" y2="${height - 4}"/><text class="chart-goal-label" x="${(goalX + 6).toFixed(1)}" y="20">Goal ${goal} s</text>${bars}</svg></div><figcaption>From Loadbeam's engine, run on this post's stack when the page was built.</figcaption><details><summary>Show as a table</summary><div class="scroll" role="region" aria-label="${safe(title)}" tabindex="0"><table><thead><tr><th scope="col">${safe(range.setting.label)}</th><th scope="col">Recovers</th><th scope="col">Goal</th></tr></thead><tbody>${rows}</tbody></table></div></details></figure>\n`;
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
        if (lang === "chart") return recoveryChart(post.current, text);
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
        // [words](simulator) opens the post's stacks in the simulator, and
        // [words](stack) downloads its stack file.
        const to =
          href === "simulator"
            ? link
            : href === "stack"
              ? `${post.path}stack.yaml`
              : href;
        const save = href === "stack" ? " download" : "";
        if (!/^(?:https:\/\/|\/|#)/.test(to)) {
          throw new Error(
            `${post.slug}.md: the link ${to} is not https, a path or a #.`,
          );
        }
        return `<a href="${safe(to)}"${save}>${text}</a>`;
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

const LINKEDIN = "https://www.linkedin.com/company/loadbeam";

/** A topic's page, such as /blog/topic/dns/. */
const topicPath = (topic: string) => `/blog/topic/${slugOf(topic)}/`;

/** The blog's topics, newest first, each once. */
const topicsOf = (posts: readonly Post[]) => [
  ...new Set(posts.map(({ about }) => about.topic)),
];

/**
 * A cover, as the page shows it: described where it is the post's own
 * picture, hidden where it only repeats a title beside it.
 */
function coverOf(post: Post, label: string | null): string {
  const about = label
    ? `role="img" aria-label="${safe(label)}"`
    : 'aria-hidden="true"';
  return post.cover.replace(
    "<svg ",
    `<svg class="cover-art" ${about} focusable="false" `,
  );
}

/** The preview image a link to the post shows, rendered from its cover. */
function imageOf(post: Post): string {
  const file = `/blog/covers/${post.slug}.png`;
  if (!existsSync(join(PUBLIC, file))) {
    throw new Error(
      `${post.slug}: ${file} is missing. Make it with node apps/site/scripts/cover-png.mjs.`,
    );
  }
  return `${SITE}${file}`;
}

const byline = (post: Post, size: number) =>
  `<p class="byline"><img src="${post.author.photo}" alt="" width="${size}" height="${size}" /><span class="name">${safe(post.author.name)}</span><time datetime="${post.about.date}">${longDate(post.about.date)}</time></p>`;

/** One post in a list: its cover, topic, title, summary and byline. */
function card(post: Post, heading: "h2" | "h3", kind: string): string {
  const { about, path } = post;
  return `<article class="${kind}"><a class="cover" href="${path}" tabindex="-1" aria-hidden="true">${coverOf(post, null)}</a><p class="topic"><a href="${topicPath(about.topic)}">${safe(about.topic)}</a></p><${heading}><a href="${path}">${safe(about.title)}</a></${heading}><p class="summary">${safe(about.description)}</p>${byline(post, heading === "h2" ? 40 : 28)}</article>`;
}

const FOLLOW = `<section class="follow" aria-label="Get new posts"><p class="follow-title">Outages, failover and what they cost, tested in the simulator.</p><p>New posts come with each release. Follow along however suits you.</p><p class="follow-links"><a class="outline" href="/blog/feed.xml">RSS feed</a><a class="outline" href="${LINKEDIN}">LinkedIn</a></p></section>`;

/**
 * The list on /blog/ or a topic's page: the newest post large, the next three
 * beside it with a way to follow, and the rest in rows below.
 */
export function listOf(posts: readonly Post[]): string {
  const [first, ...others] = posts;
  if (!first) return "<p>No posts yet.</p>";
  const side = others
    .slice(0, 3)
    .map((post) => card(post, "h3", "side-post"))
    .join("");
  const rest = others
    .slice(3)
    .map((post) => card(post, "h3", "grid-post"))
    .join("");
  return `<div class="front">${card(first, "h2", "featured")}<div class="side">${side}${FOLLOW}</div></div>${rest ? `<div class="more-posts">${rest}</div>` : ""}`;
}

/** The index page's values, for all posts or one topic. */
export function indexValues(posts: readonly Post[], topic: string | null) {
  const shown = topic
    ? posts.filter(({ about }) => about.topic === topic)
    : posts;
  const path = topic ? topicPath(topic) : "/blog/";
  const links = [
    `<a href="/blog/"${topic ? "" : ' aria-current="page"'}>All posts</a>`,
    ...topicsOf(posts).map(
      (each) =>
        `<a href="${topicPath(each)}"${each === topic ? ' aria-current="page"' : ""}>${safe(each)}</a>`,
    ),
  ].join("");
  return {
    "{{blog:title}}": safe(
      topic ? `${topic} | Loadbeam blog` : "Blog | Loadbeam",
    ),
    "{{blog:description}}": safe(
      topic
        ? `Loadbeam posts on ${topic}, each with the failure it talks about, ready to run in the simulator.`
        : "How outages spread, what failover really costs, and how Loadbeam is built. Each post opens the failure it talks about in the simulator.",
    ),
    "{{blog:url}}": `${SITE}${path}`,
    "{{blog:topics}}": links,
    "{{blog:list}}": listOf(shown),
  };
}

/** The post page's values, for blog/post.html. */
export function postValues(post: Post, posts: readonly Post[]) {
  const { body, headings, link } = renderPost(post);
  const url = `${SITE}${post.path}`;
  const image = imageOf(post);
  // Other posts on the same topic first, then the newest of the rest.
  const more = posts
    .filter((each) => each !== post)
    .sort(
      (a, b) =>
        Number(b.about.topic === post.about.topic) -
        Number(a.about.topic === post.about.topic),
    )
    .slice(0, 3)
    .map((each) => card(each, "h3", "grid-post"))
    .join("");
  const data = {
    "@context": "https://schema.org",
    "@type": "BlogPosting",
    headline: post.about.title,
    description: post.about.description,
    datePublished: post.about.date,
    author: {
      "@type": "Person",
      name: post.author.name,
      url: post.author.links[0]?.url,
    },
    publisher: { "@type": "Organization", name: "Loadbeam", url: SITE },
    mainEntityOfPage: url,
    image,
  };
  const share = (base: string, query: Record<string, string>) =>
    `${base}?${new URLSearchParams(query).toString()}`;
  return {
    "{{blog:title}}": safe(`${post.about.title} | Loadbeam blog`),
    "{{blog:headline}}": safe(post.about.title),
    "{{blog:description}}": safe(post.about.description),
    "{{blog:url}}": url,
    "{{blog:image}}": image,
    "{{blog:date}}": post.about.date,
    "{{blog:longdate}}": longDate(post.about.date),
    "{{blog:author}}": safe(post.author.name),
    "{{blog:photo}}": post.author.photo,
    "{{blog:bio}}": safe(post.author.bio),
    "{{blog:authorlinks}}": post.author.links
      .map(({ name, url: to }) => `<a href="${safe(to)}">${safe(name)}</a>`)
      .join(""),
    "{{blog:topic}}": safe(post.about.topic),
    "{{blog:topicurl}}": topicPath(post.about.topic),
    "{{blog:cover}}": coverOf(post, post.about.coverAlt),
    "{{blog:minutes}}": String(minutes(post.markdown)),
    "{{blog:linkedin}}": safe(
      share("https://www.linkedin.com/sharing/share-offsite/", { url }),
    ),
    "{{blog:x}}": safe(
      share("https://x.com/intent/post", { url, text: post.about.title }),
    ),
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
    "{{blog:more}}": more
      ? `<section class="more" aria-labelledby="more"><h2 id="more">More from the blog</h2><div class="more-posts">${more}</div></section>`
      : "",
    // In a script element the page never runs: < is escaped so no text can end it.
    "{{blog:data}}": JSON.stringify(data).replaceAll("<", "\\u003c"),
  };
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
    ["/blog/", fill(index, indexValues(posts, null))],
  ]);
  for (const topic of topicsOf(posts)) {
    pages.set(topicPath(topic), fill(index, indexValues(posts, topic)));
  }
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
        const url = request.url ?? "";
        if (/^\/blog\/topic\/[a-z0-9-]+\/$/.test(url)) {
          request.url = `/blog/index.html?topic=${url.split("/")[3]}`;
        } else if (/^\/blog\/[a-z0-9-]+\/$/.test(url)) {
          request.url = `/blog/post.html?post=${url.split("/")[2]}`;
        }
        next();
      });
    },
    transformIndexHtml: {
      order: "post",
      handler(html, context) {
        if (!context.server) return html;
        const asked = new URL(context.originalUrl ?? "", "http://x")
          .searchParams;
        if (html.includes("{{blog:list}}")) {
          const posts = readPosts();
          const topic =
            topicsOf(posts).find(
              (each) => slugOf(each) === asked.get("topic"),
            ) ?? null;
          return fill(html, indexValues(posts, topic));
        }
        if (!html.includes("{{blog:body}}")) return html;
        const slug = asked.get("post");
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
        // Each post's stack, so readers run exactly what the post ran.
        for (const each of posts) {
          this.emitFile({
            type: "asset",
            fileName: `${each.path.slice(1)}stack.yaml`,
            source: readFileSync(join(POSTS, each.about.stack), "utf8"),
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
  ...topicsOf(posts).map(topicPath),
  ...posts.map(({ path }) => path),
];
