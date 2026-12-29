// Records the landing page's hero: the real cockpit running
// tests/fixtures/hero-stack.yaml through "Lose 1 region", in light and dark.
//
//   pnpm build && pnpm exec vite preview --port 4211
//   node apps/site/scripts/record-hero.mjs [http://localhost:4211]
//
// Writes apps/site/src/landing/hero-video/{light,dark}.{webm,mp4,json} and the
// {light,dark}-end.webp posters. The JSON pairs seconds of video with seconds
// of the simulation, so captions follow the run. Needs ffmpeg. CHROME sets the
// browser to use.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_SETUP } from "@loadbeam/engine/scenarios/setup.ts";
import { encodeLink } from "@loadbeam/engine/scenarios/share.ts";
import { chromium } from "@playwright/test";
import { readStacks } from "../../../packages/cli/src/stacks.ts";

const BASE = process.argv[2] ?? "http://localhost:4211";
const STACK = "tests/fixtures/hero-stack.yaml";
const OUT = "apps/site/src/landing/hero-video";
const SIZE = { width: 1600, height: 1040 };
/** The cockpit's own header, left out of the recording. */
const HEADER = 50;
const WIDE = 1280;
const HOLD = 4;

/** @param {string[]} args */
const ffmpeg = (...args) =>
  execFileSync("ffmpeg", ["-loglevel", "error", "-y", ...args]);

const file = readStacks(readFileSync(STACK, "utf8"), STACK);
// The file's stack is Proposed. Current is the simulator's default, as a
// visitor opening the cockpit sees it.
const link = encodeLink({
  today: DEFAULT_SETUP,
  proposed: file.stack,
  load: file.load,
  goal: file.goal,
  own: null,
  failure: "region",
  tests: ["region"],
  counts: file.counts,
});

/** @param {string} text "+63s", "−8s" */
const seconds = (text) => Number(text.replace("−", "-").replace(/s$/, ""));

/** @param {"light" | "dark"} theme */
async function record(theme) {
  const dir = mkdtempSync(join(tmpdir(), "hero-"));
  const browser = await chromium.launch(
    process.env.CHROME ? { executablePath: process.env.CHROME } : {},
  );
  const page = await browser.newPage({ viewport: SIZE, colorScheme: theme });
  await page.goto(`${BASE}/app/${link}`);
  // The release changes with every deploy, so the recording leaves it out.
  await page.addStyleTag({ content: ".bar .logo .version{visibility:hidden}" });

  // Proposed on top and large, Current a strip below it, the Events tab
  // raised over the diagram and showing Proposed only.
  await page.getByLabel("Fold Customers and stacks").click();
  await page.getByLabel(/^Fold Simulations/).click();
  await page.getByLabel("Put Proposed on top").click();
  await page.getByRole("tab", { name: "Events" }).click();
  await page.getByLabel("Height of the bottom panel").press("End");
  const divider = await page
    .getByLabel(/^Resize Proposed and Current/)
    .boundingBox();
  if (!divider) throw new Error("No divider between the stacks.");
  const x = divider.x + divider.width / 2;
  await page.mouse.move(x, divider.y + divider.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, Math.round(SIZE.height * 0.4575), { steps: 8 });
  await page.mouse.up();
  await page
    .locator("footer")
    .getByRole("button", { name: "Proposed", exact: true })
    .click();
  const speed = page.getByRole("button", { name: /^Speed \d+ times/ });
  for (let i = 0; i < 4; i++) {
    if ((await speed.getAttribute("aria-label"))?.startsWith("Speed 4 ")) break;
    await speed.click();
  }
  await page.mouse.move(SIZE.width - 5, 5);
  await page.waitForTimeout(500);

  // Frames come as the page paints, each with its time.
  const cdp = await page.context().newCDPSession(page);
  /** @type {[string, number][]} */
  const frames = [];
  cdp.on("Page.screencastFrame", async ({ data, metadata, sessionId }) => {
    const path = join(dir, `${String(frames.length).padStart(5, "0")}.jpg`);
    writeFileSync(path, Buffer.from(data, "base64"));
    frames.push([path, metadata.timestamp ?? Date.now() / 1000]);
    await cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
  });
  await cdp.send("Page.startScreencast", { format: "jpeg", quality: 90 });
  await page.waitForTimeout(800);

  // The clock, read as it runs, ties the video's time to the simulation's.
  const clock = page.locator(".clock");
  /** @type {[number, number][]} */
  const ticks = [
    [Date.now() / 1000, seconds((await clock.textContent()) ?? "")],
  ];
  await page.getByRole("button", { name: "Run", exact: true }).click();
  // The link opens on a finished run, so the run starts when the clock goes back.
  let start = -1;
  for (;;) {
    const at = seconds((await clock.textContent()) ?? "");
    if (start < 0 && ticks.length && at < (ticks.at(-1)?.[1] ?? 0)) {
      start = ticks.length;
    }
    ticks.push([Date.now() / 1000, at]);
    const restarted = start >= 0;
    if (restarted && at >= 600) break;
    if (ticks.length > 3000) throw new Error(`The clock stopped at ${at} s.`);
    await page.waitForTimeout(40);
  }
  await page.waitForTimeout(300);
  await cdp.send("Page.stopScreencast");
  await browser.close();

  // The video starts once the old run has cleared, and ends on the first frame
  // at the end of the run.
  const startAt = ticks[start]?.[0];
  const endAt = ticks.find(([t, at]) => t > (startAt ?? 0) && at >= 600)?.[0];
  if (startAt === undefined || endAt === undefined) {
    throw new Error("The clock never ran.");
  }
  const kept = frames.filter(([, t]) => t >= startAt && t <= endAt + 0.05);
  const first = kept[0]?.[1] ?? startAt;
  let list = "";
  kept.forEach(([path, t], i) => {
    const next = kept[i + 1]?.[1];
    list += `file '${path}'\nduration ${next === undefined ? HOLD : next - t}\n`;
  });
  list += `file '${kept.at(-1)?.[0]}'\n`;
  writeFileSync(join(dir, "list.txt"), list);

  const scale = `crop=${SIZE.width}:${SIZE.height - HEADER}:0:${HEADER},scale=${WIDE}:-2:flags=lanczos`;
  const input = ["-f", "concat", "-safe", "0", "-i", join(dir, "list.txt")];
  const mp4 = join(OUT, `${theme}.mp4`);
  ffmpeg(
    ...input,
    "-vf",
    `fps=30,${scale},format=yuv420p`,
    "-c:v",
    "libx264",
    "-preset",
    "slow",
    "-crf",
    "26",
    "-movflags",
    "+faststart",
    mp4,
  );
  ffmpeg(
    ...input,
    "-vf",
    `fps=30,${scale}`,
    "-c:v",
    "libvpx-vp9",
    "-b:v",
    "0",
    "-crf",
    "40",
    "-row-mt",
    "1",
    "-deadline",
    "good",
    "-cpu-used",
    "4",
    join(OUT, `${theme}.webm`),
  );
  ffmpeg(
    "-sseof",
    "-0.2",
    "-i",
    mp4,
    "-frames:v",
    "1",
    "-c:v",
    "libwebp",
    "-quality",
    "82",
    join(OUT, `${theme}-end.webp`),
  );

  // One pair a second of simulation is plenty to place the captions.
  /** @type {[number, number][]} */
  const timeline = [];
  for (const [t, at] of ticks.slice(start)) {
    if (timeline.length && at - (timeline.at(-1)?.[1] ?? 0) < 1) continue;
    timeline.push([Math.round((t - first) * 100) / 100, at]);
  }
  writeFileSync(join(OUT, `${theme}.json`), `${JSON.stringify(timeline)}\n`);
  rmSync(dir, { recursive: true, force: true });
  return { frames: kept.length, seconds: Math.round(endAt - first + HOLD) };
}

const themes = /** @type {("light" | "dark")[]} */ (
  process.argv.slice(3).length ? process.argv.slice(3) : ["light", "dark"]
);
for (const theme of themes) {
  console.log(theme, await record(theme));
}
