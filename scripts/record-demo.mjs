// Records the landing page's cockpit demo from the real app, in light and dark.
//
//   pnpm build && pnpm exec vite preview --port 4211
//   node scripts/record-demo.mjs [http://localhost:4211]
//
// Writes src/ui/landing/demo-video/{light,dark}.{webm,mp4,json} and the
// {light,dark}-end.webp posters. Needs ffmpeg. CHROME sets the browser to use.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "@playwright/test";

const BASE = process.argv[2] ?? "http://localhost:4211";
const OUT = "src/ui/landing/demo-video";
const SIZE = { width: 1280, height: 800 };
/** A beat between steps, so a viewer can follow the pointer. */
const BEAT = 1300;

/** @param {string[]} args */
const ffmpeg = (...args) =>
  execFileSync("ffmpeg", ["-loglevel", "error", "-y", ...args]);

/**
 * @param {"light" | "dark"} theme
 * @returns {Promise<Record<string, string | undefined>>}
 */
async function record(theme) {
  const dir = mkdtempSync(join(tmpdir(), "demo-"));
  const browser = await chromium.launch(
    process.env.CHROME ? { executablePath: process.env.CHROME } : {},
  );
  const context = await browser.newContext({
    viewport: SIZE,
    colorScheme: theme,
    recordVideo: { dir, size: SIZE },
  });
  const page = await context.newPage();
  const opened = Date.now();
  await page.goto(`${BASE}/app/`);
  // The release changes with every deploy, so the recording leaves it out.
  await page.addStyleTag({ content: ".bar .logo .version{visibility:hidden}" });
  await page.getByRole("button", { name: "Run", exact: true }).waitFor();
  await page.waitForTimeout(800);
  const start = Date.now();

  /** @type {{ t: number; x: number | null; y: number | null; caption: string; step: number }[]} */
  const moments = [];
  const now = () => Math.round((Date.now() - start) / 10) / 100;
  /** @param {string} caption @param {number} step @param {{ x: number; y: number } | null} [at] */
  const mark = (caption, step, at = null) =>
    moments.push({
      t: now(),
      x: at?.x ?? null,
      y: at?.y ?? null,
      caption,
      step,
    });
  /** @param {import("@playwright/test").Locator} locator */
  const centre = async (locator) => {
    const box = await locator.boundingBox();
    if (!box) throw new Error(`Not on screen: ${locator}`);
    return {
      x: Math.round(box.x + box.width / 2),
      y: Math.round(box.y + box.height / 2),
    };
  };
  /** The pointer moves first, so the click lands as the caption shows. */
  /**
   * @param {import("@playwright/test").Locator} locator
   * @param {string} caption
   * @param {number} step
   */
  const tap = async (locator, caption, step, times = 1) => {
    mark(caption, step, await centre(locator));
    await page.waitForTimeout(700);
    for (let i = 0; i < times; i++) await locator.click();
    await page.waitForTimeout(BEAT);
  };
  const result = page.locator("text=/Proposed recovers in \\d+ s/");
  const run = page.getByRole("button", { name: "Run", exact: true });

  await page.waitForTimeout(BEAT);
  await tap(page.getByLabel("Test all 6"), "Clear Test all", 1);
  await tap(
    page.getByLabel("Lose 1 region"),
    "Pick an outage: lose a region",
    1,
  );
  await tap(
    page.locator("button", { hasText: /^\d×$/ }),
    "Play it at 4×",
    1,
    2,
  );
  await tap(run, "Press Run", 1);
  mark("us-east-1 dies. Current fails completely", 1);
  await page.waitForTimeout(2600);
  mark("Proposed fails over to us-west-2", 1);
  await result.waitFor({ timeout: 120_000 });
  const first = (await result.textContent()) ?? "";
  const [, slow, over] = first.match(/in (\d+) s, (\d+) s over/) ?? [];
  if (!slow) throw new Error(`Unexpected result: ${first}`);
  mark(`${slow} s, ${over} s over the goal. Loadbeam found a free fix`, 2);
  await page.waitForTimeout(2200);

  const fix = page.locator("text=/^Try:/").first();
  const offer = (await fix.textContent()) ?? "";
  const [, interval] =
    offer.match(/Check interval (\d+) s, no extra cost/) ?? [];
  if (!interval) throw new Error(`Unexpected fix: ${offer}`);
  await tap(fix, `Try it: check every ${interval} s, at no extra cost`, 2);
  await tap(run, "Run it again", 2);
  await page.waitForTimeout(2200);
  mark("The old run stays as an outline", 2);
  await page
    .locator(`text=/Proposed recovers in (?!${slow} s)\\d+ s/`)
    .waitFor({ timeout: 120_000 });
  const second = (await result.textContent()) ?? "";
  const [, fast] = second.match(/in (\d+) s/) ?? [];
  mark(`${fast} s, inside the goal, for free`, 3);
  // Ends while the green result is still up: it fades after 4 s.
  await page.waitForTimeout(3200);

  const video = page.video();
  if (!video) throw new Error("Playwright did not record this page.");
  await context.close();
  await browser.close();
  const raw = await video.path();
  const skip = ((start - opened) / 1000).toFixed(2);
  const webm = join(OUT, `${theme}.webm`);
  const mp4 = join(OUT, `${theme}.mp4`);
  ffmpeg(
    "-ss",
    skip,
    "-i",
    raw,
    "-an",
    "-c:v",
    "libvpx-vp9",
    "-b:v",
    "0",
    "-crf",
    "38",
    "-row-mt",
    "1",
    "-deadline",
    "good",
    "-cpu-used",
    "4",
    webm,
  );
  ffmpeg(
    "-ss",
    skip,
    "-i",
    raw,
    "-an",
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "26",
    "-pix_fmt",
    "yuv420p",
    "-movflags",
    "+faststart",
    mp4,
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
  writeFileSync(
    join(OUT, `${theme}.json`),
    `${JSON.stringify(moments, null, 2)}\n`,
  );
  rmSync(dir, { recursive: true, force: true });
  return { slow, over, interval, fast };
}

for (const theme of /** @type {const} */ (["light", "dark"])) {
  console.log(theme, await record(theme));
}
