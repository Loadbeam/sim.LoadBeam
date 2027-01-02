import { readFileSync } from "node:fs";
import { decodeLink } from "@loadbeam/engine/scenarios/share.ts";
import { expect, test } from "vitest";
import {
  blogPaths,
  feedOf,
  linkOf,
  outcomeOf,
  readPost,
  readPosts,
  renderBlog,
} from "../../apps/site/scripts/blog-page.ts";
import { apply, readSet } from "../../packages/cli/src/change.ts";
import { cli } from "../../packages/cli/src/cli.ts";
import {
  failedInAll,
  monthlyCost,
  passed,
  runStacks,
  slowest,
} from "../../packages/cli/src/run.ts";
import { readStacks } from "../../packages/cli/src/stacks.ts";

const posts = readPosts();
const POST_TEMPLATE = readFileSync("apps/site/blog/post.html", "utf8");
const INDEX_TEMPLATE = readFileSync("apps/site/blog/index.html", "utf8");

test("the blog has posts, newest first", () => {
  expect(posts.length).toBeGreaterThan(0);
  const dates = posts.map(({ about }) => about.date);
  expect([...dates].sort().reverse()).toEqual(dates);
});

// The build runs the engine itself, as the CLI's module can't load in Vite's
// config. So a post's numbers are checked against the CLI's own.
test("a post's numbers are the ones loadbeam run gives", () => {
  for (const { current, proposed } of posts) {
    for (const file of [current, proposed]) {
      const tested = runStacks(file);
      expect(outcomeOf(file)).toEqual({
        failed: failedInAll(tested),
        recovery: slowest(tested),
        met: passed(tested),
        cost: monthlyCost(file),
      });
    }
  }
}, 30_000);

test("a post's link opens its two stacks and failures in the simulator", () => {
  for (const post of posts) {
    const link = linkOf(post);
    expect(link.startsWith("https://sim.loadbeam.io/app/#v1.")).toBe(true);
    const opened = decodeLink(link.slice(link.indexOf("#")));
    expect(opened?.today).toEqual(post.current.stack);
    expect(opened?.proposed).toEqual(post.proposed.stack);
    expect(opened?.tests).toEqual(post.current.failures);
    // Proposed is a different stack, or the post compares nothing.
    expect(post.proposed.stack).not.toEqual(post.current.stack);
  }
});

test("every post page is filled in, with its data for search engines", () => {
  const pages = renderBlog(INDEX_TEMPLATE, POST_TEMPLATE, posts);
  expect([...pages.keys()]).toEqual(blogPaths(posts));
  for (const [path, html] of pages) {
    expect(html).not.toMatch(/\{\{/);
    // The index and the topic pages list posts; only a post is an article.
    if (!posts.some((post) => post.path === path)) continue;
    expect(html).toContain(
      `<link rel="canonical" href="https://loadbeam.io${path}" />`,
    );
    const data = html.match(
      /<script type="application\/ld\+json">([^<]*)<\/script>/,
    )?.[1];
    expect(JSON.parse(data ?? "")).toMatchObject({
      "@type": "BlogPosting",
      mainEntityOfPage: `https://loadbeam.io${path}`,
    });
    // Every table a post shows has a row for each run.
    expect(html).not.toContain("<code>vary");
  }
  // Each table runs the engine once a row.
}, 60_000);

test("the feed lists every post with its address", () => {
  const xml = feedOf(posts);
  const links = [...xml.matchAll(/<link>(.*?)<\/link>/g)].map((m) => m[1]);
  expect(links).toEqual([
    "https://loadbeam.io/blog/",
    ...posts.map(({ path }) => `https://loadbeam.io${path}`),
  ]);
});

const FRONT = `---
title: A title
description: A description.
date: 2027-01-01
author: Mrudul Kandoth
topic: Load balancing
cover: alb-failover-time.svg
coverAlt: A picture.
stack: alb-failover-time.yaml
proposed:
  - stack.interval=10
watch: One line.
---

Body.
`;

test("a post without everything its page needs is refused", () => {
  expect(readPost("ok", FRONT).about.title).toBe("A title");
  expect(() => readPost("x", "No front matter.")).toThrow(/front matter/);
  expect(() => readPost("x", FRONT.replace("watch: One line.\n", ""))).toThrow(
    /no watch/,
  );
  expect(() => readPost("x", FRONT.replace("2027-01-01", "1 Jan"))).toThrow(
    /YYYY-MM-DD/,
  );
  expect(() =>
    readPost("x", FRONT.replace("stack.interval=10", "stack.interval=1")),
  ).toThrow();
  expect(() =>
    readPost("x", FRONT.replace("Mrudul Kandoth", "Someone Else")),
  ).toThrow(/not in authors\.yaml/);
  expect(() =>
    readPost("x", FRONT.replace("alb-failover-time.svg", "../x.svg")),
  ).toThrow(/\.svg file beside the post/);
});

test("a number the build doesn't know stops the build", () => {
  const post = readPost("x", `${FRONT}\nIt takes {{speed:current}}.\n`);
  expect(() => renderBlog(INDEX_TEMPLATE, POST_TEMPLATE, [post])).toThrow(
    /\{\{speed:current\}\}/,
  );
});

// Words in a post that describe its results, checked against the engine, so a
// new engine that changes them fails here rather than on the page.
test("what the ALB post says about its numbers still holds", () => {
  const post = posts.find(({ slug }) => slug === "alb-failover-time");
  if (!post) throw new Error("The ALB post is missing.");
  const current = outcomeOf(post.current);
  const proposed = outcomeOf(post.proposed);
  // "four targets in each zone"
  expect(post.current.stack.targetsPerZone).toBe(4);
  // "close to a minute"
  expect(current.recovery).toBeGreaterThan(40);
  expect(current.recovery).toBeLessThanOrEqual(60);
  expect(current.met).toBe(false);
  expect(proposed.met).toBe(true);
  // "The bill doesn't change"
  expect(proposed.cost).toBe(current.cost);
  // "Each extra failure in the threshold adds about one interval"
  for (const interval of [5, 10, 15, 30]) {
    const at = (unhealthy: number) =>
      outcomeOf(
        apply(post.current, [
          readSet(`stack.interval=${interval}`),
          readSet(`stack.unhealthy=${unhealthy}`),
        ]).file,
      ).recovery;
    const step = at(3) - at(2);
    expect(step).toBeGreaterThan(interval * 0.7);
    expect(step).toBeLessThan(interval * 1.3);
  }
}, 30_000);

test("what the Route 53 post says about its numbers still holds", () => {
  const post = posts.find(
    ({ slug }) => slug === "route-53-failover-vs-latency",
  );
  if (!post) throw new Error("The Route 53 post is missing.");
  // "Neither policy meets the two-minute goal", and each latency row recovers
  // as fast as its failover row, with fewer failed requests, and costs a
  // little more.
  for (const ttl of [10, 60, 300]) {
    for (const interval of [10, 30]) {
      const run = (entry: string) =>
        outcomeOf(
          apply(post.current, [
            readSet(`stack.entry=${entry}`),
            readSet(`stack.ttl=${ttl}`),
            readSet(`stack.recordInterval=${interval}`),
          ]).file,
        );
      const failover = run("failover");
      const latency = run("latency");
      expect(Math.abs(latency.recovery - failover.recovery)).toBeLessThan(5);
      expect(latency.failed).toBeLessThan(failover.failed);
      expect(latency.cost).toBeGreaterThan(failover.cost);
      expect(latency.cost - failover.cost).toBeLessThan(failover.cost * 0.05);
    }
  }
  expect(outcomeOf(post.current).met).toBe(false);
  expect(outcomeOf(post.proposed).met).toBe(false);
}, 60_000);

test("a vary table has a row for each run, with that run's numbers", () => {
  const post = posts.find(({ slug }) => slug === "alb-failover-time");
  if (!post) throw new Error("The ALB post is missing.");
  const pages = renderBlog(INDEX_TEMPLATE, POST_TEMPLATE, [post]);
  const html = pages.get(post.path) ?? "";
  const rows = [
    ...html.matchAll(
      /run by run" tabindex="0"><table>[\s\S]*?<tbody>([\s\S]*?)<\/tbody>/g,
    ),
  ]
    .flatMap(([, body]) => (body ?? "").split("</tr>"))
    .filter((row) => row.includes("<td>"));
  expect(rows).toHaveLength(12);
  const slowest = outcomeOf(
    apply(post.current, [
      readSet("stack.interval=30"),
      readSet("stack.unhealthy=5"),
    ]).file,
  );
  expect(rows.at(-1)).toContain(
    `<td>${slowest.failed.toLocaleString("en-US")}</td>`,
  );
  expect(html).toContain(
    `<meta name="description" content="${post.about.description}" />`,
  );
}, 60_000);

test("a post can't put HTML or tokens where the page would run or fill them", () => {
  expect(() =>
    readPost("x", FRONT.replace("A title", '"{{blog:data}}"')),
  ).toThrow(/may not hold/);
  const render = (body: string) =>
    renderBlog(INDEX_TEMPLATE, POST_TEMPLATE, [
      readPost("x", `${FRONT}\n${body}\n`),
    ]);
  expect(() => render('<p style="color:red">x</p>')).toThrow(/raw HTML/);
  expect(() => render("[x](javascript:alert(1))")).toThrow(/not https/);
  expect(() => render("## Same\n\n## Same")).toThrow(/words of its own/);
}, 30_000);

test("the link keeps the post's traffic, goal and counts", () => {
  for (const post of posts) {
    const link = linkOf(post);
    const opened = decodeLink(link.slice(link.indexOf("#")));
    expect(opened?.load).toEqual(post.current.load);
    expect(opened?.goal).toEqual(post.current.goal);
    expect(opened?.counts).toEqual(post.current.counts);
  }
});

test("every post has a cover that only draws, and a preview image from it", () => {
  for (const post of posts) {
    expect(post.cover.startsWith("<svg ")).toBe(true);
    expect(post.cover).not.toMatch(/<script|<style|\son[a-z]+=|href=/i);
    const png = readFileSync(`apps/site/public/blog/covers/${post.slug}.png`);
    // PNG's header holds its width and height: link previews want 1200 × 630.
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);
  }
});

test("each topic has a page listing its posts, in the sitemap", () => {
  const pages = renderBlog(INDEX_TEMPLATE, POST_TEMPLATE, posts);
  const topics = [...new Set(posts.map(({ about }) => about.topic))];
  for (const topic of topics) {
    const path = `/blog/topic/${topic.toLowerCase().replace(/[^a-z0-9]+/g, "-")}/`;
    expect(blogPaths(posts)).toContain(path);
    const html = pages.get(path) ?? "";
    for (const post of posts) {
      expect(html.includes(`href="${post.path}"`)).toBe(
        post.about.topic === topic,
      );
    }
  }
}, 60_000);

test("a post shows its author, cover and a chart with its table", () => {
  const post = posts.find(({ slug }) => slug === "alb-failover-time");
  if (!post) throw new Error("The ALB post is missing.");
  const html =
    renderBlog(INDEX_TEMPLATE, POST_TEMPLATE, [post]).get(post.path) ?? "";
  expect(html).toContain(`src="${post.author.photo}"`);
  expect(html).toContain(post.author.bio);
  expect(html).toContain(`aria-label="${post.about.coverAlt}"`);
  expect(html).toContain(
    `content="https://loadbeam.io/blog/covers/${post.slug}.png"`,
  );
  const chart =
    html.match(/<figure class="chart">[\s\S]*?<\/figure>/)?.[0] ?? "";
  // One bar and one table row for each interval, the ones that miss saying so.
  expect(chart.match(/<rect class="chart-bar/g)).toHaveLength(4);
  expect(chart.match(/<tr><td>/g)).toHaveLength(4);
  const defaults = outcomeOf(
    apply(post.current, [readSet("stack.interval=30")]).file,
  );
  expect(chart).toContain(`${Math.round(defaults.recovery)} s, misses`);
}, 60_000);

// A reader runs the post's command on the post's stack file, so its --vary
// values must be the ones behind the post's table.
test("a post's command runs the same comparison its table shows", () => {
  for (const post of posts) {
    const table = post.markdown
      .match(/```vary\n([\s\S]*?)```/)?.[1]
      ?.trim()
      .split("\n")
      .map((line) => line.trim());
    const command = post.markdown
      .match(/npx loadbeam@latest run ((?:--vary \S+ ?)+)/)?.[1]
      ?.trim()
      .split(/\s*--vary\s+/)
      .filter(Boolean);
    expect(command, post.slug).toEqual(table);
  }
});

// The post shows the init command that writes its stack, so a reader who runs
// it gets the stack every number in the post came from.
test("a post's init command writes the post's stack", async () => {
  for (const post of posts) {
    const args = post.markdown
      .match(/npx loadbeam@latest init ([^\n]+)/)?.[1]
      ?.trim()
      .split(/\s+/);
    expect(args, post.slug).toBeDefined();
    const out: string[] = [];
    // As in a terminal, where init asks for anything the options leave out.
    const asked: string[] = [];
    const code = await cli(["init", ...(args ?? []), "--out", "-"], {
      read: () => {
        throw new Error("missing");
      },
      append: () => {},
      write: () => {},
      exists: () => false,
      now: () => new Date(2027, 0, 1),
      out: (text) => out.push(text),
      err: () => {},
      interactive: true,
      ask: async (question) => {
        asked.push(question);
        return null;
      },
      paint: { quiet: (t) => t, bad: (t) => t, strong: (t) => t },
      version: "0.0.0",
      watching: false,
      keys: () => ({ wait: async () => {}, stop: () => {} }),
    });
    expect(asked, `${post.slug} asks nothing`).toEqual([]);
    expect(code, post.slug).toBe(0);
    const written = readStacks(out.join(""), "stack.yaml");
    const { stack, load, goal, failures, counts } = post.current;
    expect({
      stack: written.stack,
      load: written.load,
      goal: written.goal,
      failures: written.failures,
      counts: written.counts,
    }).toEqual({ stack, load, goal, failures, counts });
  }
});
