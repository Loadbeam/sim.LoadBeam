import { readFile } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 1120;

/** Small screens show one panel at a time. */
async function show(page: Page, panel: "Stacks" | "Live" | "Simulations") {
  if (!isPhone(page)) return;
  await page
    .getByRole("navigation", { name: "Panels" })
    .getByRole("button", { name: panel })
    .click();
}

/** The bottom bar shows one tab at a time; Status has the result line. */
const tabTo = (page: Page, name: "Status" | "Events" | "Attempts") =>
  page.getByRole("tab", { name }).click();

/**
 * Opens the simulator with only the first example's own simulation ticked, as
 * these tests were written for. A fresh page ticks every built-in one.
 */
async function open(page: Page) {
  await page.goto("/app/");
  await show(page, "Simulations");
  await page.getByLabel("Test all 6").uncheck();
  await page.getByLabel("Lose 1 region").check();
  await show(page, "Live");
}

async function run(page: Page) {
  await open(page);
  await rerun(page);
}

/** Runs the plan and goes straight to its result. */
async function rerun(page: Page) {
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await page.getByRole("button", { name: "Pause", exact: true }).waitFor();
  await page.getByRole("button", { name: "Skip to the result" }).click();
  await expect(page.locator(".finding")).toContainText(/Proposed .*\./);
}

test("a first run explains itself, without errors or requests", async ({
  page,
  baseURL,
}) => {
  const problems: string[] = [];
  page.on("pageerror", (error) => problems.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(message.text());
  });
  page.on("request", (request) => {
    if (new URL(request.url()).origin !== baseURL) problems.push(request.url());
  });
  await run(page);
  await expect(page.getByRole("status")).toContainText(
    /Proposed recovers in 6\d s, \d s over the goal/,
  );
  await show(page, "Simulations");
  const failure = page.getByRole("button", {
    name: /^Watch Lose 1 region/,
  });
  await expect(failure).toContainText("Did not recover");
  await expect(failure).toContainText("Goal missed.");
  expect(problems).toEqual([]);
});

test("17 and 22: the suggested fix meets the goal at the cost it named", async ({
  page,
}) => {
  await run(page);
  await show(page, "Simulations");
  const total = page.getByRole("row", { name: /^Total/ });
  const before = await total.innerText();
  const fix = page.getByRole("button", { name: /^Try: / });
  await expect(fix).toContainText("no extra cost", { timeout: 15_000 });
  await fix.click();
  await rerun(page);
  await show(page, "Simulations");
  await expect(page.getByRole("status")).toContainText("inside the goal");
  await expect(fix).toHaveCount(0);
  expect(await total.innerText()).toBe(before);
});

test("tuning updates the result and keeps one attempt", async ({ page }) => {
  await run(page);
  await show(page, "Live");
  const slider = page.getByRole("slider", {
    name: "Check interval, tune Proposed",
  });
  await slider.focus();
  for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowLeft");
  await expect(slider).toHaveAttribute("aria-valuetext", "10 s");
  await tabTo(page, "Attempts");
  await expect(page.locator(".attempts li")).toHaveCount(1);
  await tabTo(page, "Status");
  await rerun(page);
  await expect(page.getByRole("status")).toContainText("inside the goal");
  await tabTo(page, "Attempts");
  await expect(
    page.getByRole("button", { name: /^Check interval 10 s/ }),
  ).toHaveAttribute("aria-current", "true");
  // Four key presses are one change, not four attempts.
  await expect(page.locator(".attempts li")).toHaveCount(2);
  await expect(page.locator(".attempts")).toContainText("of 1");
  await page.getByRole("button", { name: /^First run/ }).click();
  await expect(slider).toHaveAttribute("aria-valuetext", "30 s");
  await tabTo(page, "Status");
  await expect(page.getByRole("status")).toContainText("over the goal");
});

test("a slider let go where it began still finishes every result", async ({
  page,
}) => {
  await open(page);
  await show(page, "Live");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  const slider = page.getByRole("slider", {
    name: "Check interval, tune Proposed",
  });
  await slider.focus();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowRight");
  // The run carries on, so it is paused before it is run again.
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  await rerun(page);
  await show(page, "Simulations");
  await expect(page.getByText("Running…")).toHaveCount(0, { timeout: 15_000 });
  await tabTo(page, "Attempts");
  await expect(page.locator(".attempts li")).toHaveCount(1);
});

test("a stack that cannot run says why, until it can", async ({ page }) => {
  await run(page);
  await show(page, "Stacks");
  const rate = page.getByLabel("Normal traffic, requests a second");
  await rate.fill("1000000");
  await rate.press("Enter");
  const peak = page.getByLabel("Peak, times normal", { exact: true });
  await peak.fill("11");
  await peak.press("Enter");
  await expect(page.locator(".finding")).toContainText(
    "Requests per second from United States (East) must be a number from 0.1 to 1000000",
  );
  await tabTo(page, "Attempts");
  await page.getByRole("button", { name: /^First run/ }).click();
  await tabTo(page, "Status");
  await expect(page.locator(".finding")).toContainText("Proposed recovers");
});

test("a number that is limited shows what was applied", async ({ page }) => {
  await open(page);
  await show(page, "Stacks");
  const targets = page.getByLabel("Targets per zone, Proposed");
  for (let i = 0; i < 2; i++) {
    await targets.fill("3000");
    await targets.press("Enter");
    // Two regions with two zones each, and 10,000 targets at most.
    await expect(targets).toHaveValue("2500");
  }
});

test("traffic can be stopped before the first run", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Stop the moving dots" }).click();
  await expect(
    page.getByRole("button", { name: "Move the dots" }),
  ).toBeVisible();
});

test("19: keyboard alone can run, scrub, tune, go back and finish", async ({
  page,
}) => {
  await open(page);
  const press = async (name: string | RegExp) => {
    await page.getByRole("button", { name }).first().focus();
    await page.keyboard.press("Enter");
  };
  await press(/^Run$/);
  await expect(page.getByRole("button", { name: "Pause" })).toBeVisible();
  await press("Skip to the result");
  await expect(page.getByRole("status")).toContainText("Proposed recovers");
  const time = page.getByRole("slider", { name: "Time since the failure" });
  await time.focus();
  await page.keyboard.press("Home");
  await expect(time).toHaveAttribute("aria-valuetext", "−30s");
  await page.keyboard.press("PageUp");
  await page.keyboard.press("ArrowRight");
  await expect(time).toHaveAttribute("aria-valuetext", "+5s");
  await page.getByRole("tab", { name: "Attempts" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "Numbers" })).toBeFocused();
  await expect(page.getByRole("tabpanel")).toContainText("Failed requests");

  const panel = async (name: "Stacks" | "Live") => {
    if (isPhone(page)) await press(name);
  };
  await panel("Stacks");
  const interval = page.getByLabel("Check interval, Proposed");
  await interval.focus();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("10");
  await page.keyboard.press("Enter");
  await page.getByRole("tab", { name: "Numbers" }).focus();
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByRole("tab", { name: "Attempts" })).toBeFocused();
  await press(/^First run/);
  await expect(interval).toHaveValue("30");
  const finishing = page.getByRole("button", { name: "Finish" });
  await expect(finishing).toBeEnabled({ timeout: 15_000 });
  await press("Finish");
  await expect(
    page.getByRole("dialog", { name: "Finish this run" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(finishing).toBeFocused();
});

test("each stack changes alone, and what differs is marked", async ({
  page,
}) => {
  await open(page);
  await show(page, "Stacks");
  const today = page.getByLabel("Check interval, Current");
  const proposed = page.getByLabel("Check interval, Proposed");
  await today.fill("20");
  await today.press("Enter");
  await expect(proposed).toHaveValue("30");
  await proposed.fill("9999");
  await proposed.press("Tab");
  await expect(proposed).toHaveValue("60");
  await expect(today).toHaveValue("20");
  await expect(page.locator("td.differs", { has: proposed })).toHaveCount(1);
});

test("examples load both stacks and their failure", async ({ page }) => {
  await run(page);
  await show(page, "Stacks");
  await page
    .getByLabel("Example")
    .selectOption({ label: "A slow target and the algorithm" });
  await rerun(page);
  await expect(page.getByRole("status")).toContainText(
    "Proposed loses no requests.",
  );
  await show(page, "Stacks");
  await expect(page.getByLabel("Algorithm, Proposed")).toHaveValue("1");
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`every panel is accessible, ${colorScheme}`, async ({ page }) => {
    // Fifteen scans, one for each panel and tab, take longer than one test
    // usually gets on a CI runner.
    test.setTimeout(90_000);
    await page.emulateMedia({ colorScheme });
    await run(page);
    for (const panel of ["Stacks", "Live", "Simulations"] as const) {
      await show(page, panel);
      for (const tab of ["Status", "Events", "Attempts", "Numbers", "Table"]) {
        await page.getByRole("tab", { name: tab }).click();
        const { violations } = await new AxeBuilder({ page })
          .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
          .analyze();
        expect(violations).toEqual([]);
      }
    }
  });
}

test("with reduced motion nothing plays by itself", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page);
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await expect(page.locator(".finding")).toContainText("Proposed recovers");
  const time = page.getByRole("slider", { name: "Time since the failure" });
  await expect(time).toHaveAttribute("aria-valuetext", "+60s");
  await page.waitForTimeout(500);
  await expect(time).toHaveAttribute("aria-valuetext", "+60s");
  await expect(
    page.getByRole("button", { name: "Run", exact: true }),
  ).toBeVisible();
});

test("the page never scrolls, and fits 360 px", async ({ page }) => {
  if (isPhone(page)) await page.setViewportSize({ width: 360, height: 740 });
  await run(page);
  for (const panel of ["Stacks", "Live", "Simulations"] as const) {
    await show(page, panel);
    const size = await page.evaluate(() => {
      const { scrollWidth, scrollHeight, clientWidth, clientHeight } =
        document.documentElement;
      return [scrollWidth - clientWidth, scrollHeight - clientHeight];
    });
    expect(size).toEqual([0, 0]);
  }
});

async function finish(page: Page) {
  await run(page);
  await page.getByRole("button", { name: "Finish" }).click({ timeout: 15_000 });
  return page.getByRole("dialog", { name: "Finish this run" });
}

test("23: the report shows in Finish, downloads complete and loads nothing", async ({
  page,
  context,
  baseURL,
}) => {
  const refused: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") refused.push(message.text());
  });
  // The page and the report shown in it ask only this site, or nothing.
  page.on("request", (request) => {
    const url = request.url();
    if (!/^(data|about|blob):/.test(url) && new URL(url).origin !== baseURL) {
      refused.push(url);
    }
  });
  const dialog = await finish(page);
  await expect(dialog).toContainText("us-west-2, 2 zones");
  await expect(dialog).toContainText("Proposed meets the goal in");
  const total = (await dialog.locator("p").first().innerText()).match(
    /\$[\d,]+ a month/,
  );
  await dialog.getByRole("button", { name: "View report" }).click();
  const viewer = page.getByRole("dialog", { name: "Report" });
  await expect(viewer.getByRole("heading", { name: "Report" })).toBeFocused();
  // The same page as the download, with its own styles, inside Finish.
  const shown = page.frameLocator('iframe[title="Report"]');
  await expect(
    shown.getByRole("heading", { name: "Lose 1 region" }).first(),
  ).toBeVisible();
  await expect(shown.locator("header.hero")).not.toHaveCSS(
    "background-color",
    "rgba(0, 0, 0, 0)",
  );
  const waiting = page.waitForEvent("download");
  await viewer.getByRole("button", { name: "Download report" }).click();
  const file = await waiting;
  expect(file.suggestedFilename()).toMatch(
    /^loadbeam-report-\d{4}-\d\d-\d\d\.html$/,
  );
  await expect(viewer.getByRole("status")).toHaveText("Report downloaded.");
  expect(refused).toEqual([]);
  await viewer.getByRole("button", { name: "Back to Finish" }).click();
  await expect(
    dialog.getByRole("button", { name: "View report" }),
  ).toBeFocused();

  const report = await context.newPage();
  const problems: string[] = [];
  report.on("console", (message) => problems.push(message.text()));
  report.on("request", (request) => {
    if (!/^(data|about|file):/.test(request.url())) {
      problems.push(request.url());
    }
  });
  await report.setContent(await readFile(await file.path(), "utf8"));
  await expect(
    report.getByRole("heading", { name: "Lose 1 region" }).first(),
  ).toBeVisible();
  await expect(report.getByText(total?.[0] ?? "missing").first()).toBeVisible();
  const overflow = await report.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
  expect(overflow).toBe(0);
  const { violations } = await new AxeBuilder({ page: report })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(violations).toEqual([]);
  expect(problems).toEqual([]);
});

test("a shared link opens the same run", async ({ page }) => {
  const dialog = await finish(page);
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations).toEqual([]);
  const link = await dialog.getByLabel("Link to this run").inputValue();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  const said = await page.locator(".finding").innerText();

  await page.goto("about:blank");
  await page.goto(link);
  await expect(page.locator(".finding")).toHaveText(said);
  await tabTo(page, "Attempts");
  await expect(
    page.getByRole("button", { name: /^Shared link/ }),
  ).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("12: a damaged link says so and shows the example", async ({ page }) => {
  await page.goto("/app/#v1.not-a-link");
  await expect(page.getByRole("alert")).toContainText(
    "This link is damaged. Part of it may be missing. Showing the example.",
  );
  await page.getByRole("button", { name: "Close" }).click();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Run", exact: true }),
  ).toBeVisible();
});

test("a link from another engine version opens with a warning", async ({
  page,
}) => {
  const dialog = await finish(page);
  const link = await dialog.getByLabel("Link to this run").inputValue();
  const [address, payload = ""] = link.split("#v1.");
  const content = JSON.parse(Buffer.from(payload, "base64url").toString());
  const other = { ...content, engine: content.engine + 1 };
  const changed = Buffer.from(JSON.stringify(other)).toString("base64url");
  await page.goto("about:blank");
  await page.goto(`${address}#v1.${changed}`);
  await expect(page.getByRole("alert")).toContainText("results may differ");
  await expect(page.locator(".finding")).toContainText("Proposed recovers");
});

test("a command line report's link opens on Proposed and its events", async ({
  page,
}) => {
  const dialog = await finish(page);
  const link = await dialog.getByLabel("Link to this run").inputValue();
  const [address = "", payload = ""] = link.split("#v1.");
  const content = JSON.parse(Buffer.from(payload, "base64url").toString());
  // The report's link holds the file's one stack as both.
  const one = { ...content, today: content.proposed };
  const hash = Buffer.from(JSON.stringify(one)).toString("base64url");
  await page.goto("about:blank");
  await page.goto(`${address}?view=proposed#v1.${hash}`);
  await expect(page.locator("[data-large]")).toHaveAttribute(
    "data-large",
    "proposed",
  );
  await expect(page.getByRole("tab", { name: "Events" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(
    page.getByRole("button", { name: "Proposed", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  // Without it, a link opens as it always has.
  await page.goto("about:blank");
  await page.goto(`${address}?view=other#v1.${hash}`);
  await expect(page.getByRole("tab", { name: "Status" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(page.locator("[data-large]")).toHaveCount(0);
});

test("Finish still works after many changes", async ({ page }) => {
  test.setTimeout(120_000);
  await run(page);
  await show(page, "Stacks");
  const finishing = page.getByRole("button", { name: "Finish" });
  const set = async (name: string, to: number) => {
    const field = page.getByLabel(`${name}, Proposed`);
    await field.fill(String(to));
    await field.press("Enter");
    await expect(finishing).toBeDisabled();
    await rerun(page);
    await expect(finishing).toBeEnabled({ timeout: 15_000 });
    await show(page, "Stacks");
  };
  // Three times ten stacks, six failures each, is more than is remembered.
  for (const failures of [3, 4, 5]) {
    await set("Failures to remove", failures);
    for (let targets = 6; targets < 16; targets++) {
      await set("Targets per zone", targets);
    }
  }
});

test("nothing shows a result until the run has played to its end", async ({
  page,
}) => {
  await open(page);
  const finding = page.locator(".finding");
  const status = page.locator(".pane .status").last();
  const time = page.getByRole("slider", { name: "Time since the failure" });
  const nothing = async () => {
    await expect(status).toHaveText("Not run yet");
    await expect(page.locator(".score")).toHaveCount(0);
    await expect(finding).not.toContainText("Proposed");
    // The clock cannot be moved to look ahead.
    await time.focus();
    await page.keyboard.press("End");
    await expect(time).toHaveAttribute("aria-valuetext", "−30s");
  };
  await nothing();
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await expect(finding).toContainText(
    "is running. The result shows at the end",
  );
  await expect(page.locator(".score")).toHaveCount(0);
  await page.getByRole("button", { name: "Skip to the result" }).click();
  await expect(finding).toContainText("Proposed recovers");
  await expect(page.locator(".score")).toHaveCount(2);
  await expect(page.getByText("Running…")).toHaveCount(0, { timeout: 15_000 });

  // A change leaves the last run where it stopped, and says that is what it is.
  await time.press("Home");
  for (let i = 0; i < 2; i++) await time.press("PageUp");
  for (let i = 0; i < 4; i++) await time.press("ArrowRight");
  await expect(time).toHaveAttribute("aria-valuetext", "+50s");
  const seen = await status.innerText();
  const score = await page.locator(".score").last().textContent();
  await show(page, "Stacks");
  const targets = page.getByLabel("Targets per zone, Proposed");
  await targets.fill("2");
  await targets.press("Enter");
  await expect(finding).toContainText("This is still the last run");
  await expect(status).toHaveText(`Last run: ${seen}`);
  await expect(page.locator(".score").last()).toHaveText(score ?? "");
  await expect(time).toHaveAttribute("aria-valuetext", "+50s");
  await expect(targets).toHaveValue("2");
  await expect(page.getByRole("button", { name: "Finish" })).toBeDisabled();

  // Left alone, a run ends and shows its result by itself.
  await page.getByRole("button", { name: /^Speed/ }).click();
  await page.getByRole("button", { name: /^Speed/ }).click();
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await expect(finding).toContainText("running");
  await expect(finding).toContainText("Proposed", { timeout: 20_000 });
  await tabTo(page, "Attempts");
  await expect(page.locator(".attempts li")).toHaveCount(2);
});

test("Run carries on after a pause, and starts over after a change", async ({
  page,
}) => {
  await open(page);
  const button = page.locator(".transport .run");
  const time = page.getByRole("slider", { name: "Time since the failure" });
  const now = async () => Number(await time.getAttribute("aria-valuenow"));
  await button.click();
  await expect.poll(now).toBeGreaterThan(20);
  await button.click();
  await expect(button).toHaveText("Run");
  await expect(page.locator(".finding")).toContainText("Paused");
  const paused = await now();
  await button.click();
  await expect(button).toHaveText("Pause");
  expect(await now()).toBeGreaterThanOrEqual(paused);

  // A change while it plays stops it there.
  await expect.poll(now).toBeGreaterThan(paused + 10);
  await show(page, "Stacks");
  const interval = page.getByLabel("Check interval, Proposed");
  await interval.fill("10");
  await interval.press("Enter");
  await expect(button).toHaveText("Run");
  const stopped = await now();
  expect(stopped).toBeGreaterThan(paused);
  await page.waitForTimeout(300);
  expect(await now()).toBe(stopped);
  await button.click();
  await expect(button).toHaveText("Pause");
  expect(await now()).toBeLessThan(stopped);
});

test("ticked failures run one after another and fill in as they end", async ({
  page,
}) => {
  await open(page);
  await show(page, "Simulations");
  const main = page.getByLabel("Lose 1 region", { exact: true });
  await main.uncheck();
  await expect(page.locator(".finding")).toContainText("Select at least one");
  await main.check();
  await page.getByLabel("1 target crashes").check();
  await page.getByLabel("Traffic doubles").check();
  await page.getByRole("button", { name: "Run", exact: true }).click();
  const finding = page.locator(".finding");
  const skip = page.getByRole("button", { name: "Skip to the result" });
  const scores = page.locator(".score");
  await show(page, "Simulations");
  await expect(finding).toContainText("1 target crashes, 1 of 3, is running");
  await expect(page.getByText("Waiting", { exact: true })).toHaveCount(2);
  await expect(page.getByRole("button", { name: "Pause" })).toBeVisible();
  await skip.click();
  // The result stays a moment as a coloured bar. Closing it moves on at once.
  const close = page.getByRole("button", { name: "Close the result" });
  await expect(page.locator(".result.met")).toContainText("Proposed recovers");
  await close.click();
  await expect(finding).toContainText("Lose 1 region, 2 of 3");
  await expect(page.locator(".result.met")).toHaveCount(0);
  await expect(scores).toHaveCount(2);

  // Looking back at the first one opens at its end. Run carries on with the rest.
  const time = page.getByRole("slider", { name: "Time since the failure" });
  await page.getByRole("button", { name: /^Watch 1 target crashes/ }).click();
  await expect(finding).toContainText("Proposed recovers in");
  await expect(time).toHaveAttribute("aria-valuetext", "+600s");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await expect(finding).toContainText("Lose 1 region, 2 of 3");
  await expect(page.getByRole("button", { name: "Pause" })).toBeVisible();
  await skip.click();
  await expect(page.locator(".result.missed")).toBeVisible();
  await close.click();
  await expect(finding).toContainText("Traffic doubles, 3 of 3");
  await expect(page.getByRole("button", { name: "Pause" })).toBeVisible();
  await skip.click();
  await expect(finding).toContainText("Proposed loses no requests");
  await expect(scores).toHaveCount(6);
  if (!isPhone(page)) {
    const row = await page.locator(".failures .now").boundingBox();
    const costs = await page.locator(".costs").boundingBox();
    // The list ends where the costs start, give or take part of a pixel.
    expect((row?.y ?? 0) + (row?.height ?? 0)).toBeLessThan(
      (costs?.y ?? 0) + 1,
    );
  }
  await tabTo(page, "Attempts");
  await expect(page.locator(".attempts li")).toHaveCount(1);
  await expect(page.locator(".attempts")).toContainText("2 of 3");

  await page.getByRole("button", { name: "Finish" }).click();
  const dialog = page.getByRole("dialog", { name: "Finish this run" });
  await expect(dialog).toContainText("in 2 of 3 failures tested");
  await expect(dialog).toContainText("1 target slows down, Lose 1 zone");
});

test("with reduced motion every ticked failure shows its result at once", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page);
  await show(page, "Simulations");
  await page.getByLabel("Test all 6").check();
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await show(page, "Simulations");
  await expect(page.locator(".score")).toHaveCount(12, { timeout: 20_000 });
  await tabTo(page, "Attempts");
  await expect(page.locator(".attempts")).toContainText("2 of 6");
});

test("a finished result opens at its end, and Run plays it again", async ({
  page,
}) => {
  await run(page);
  await show(page, "Simulations");
  const time = page.getByRole("slider", { name: "Time since the failure" });
  await expect(time).toHaveAttribute("aria-valuetext", "+600s");
  await page.getByRole("button", { name: /^Watch Lose 1 region/ }).click();
  await expect(time).toHaveAttribute("aria-valuetext", "+600s");
  const again = page.getByRole("button", { name: "Run", exact: true });
  await expect(again).toBeVisible();
  await again.click();
  await expect(page.getByRole("button", { name: "Pause" })).toBeVisible();
  await expect
    .poll(async () => Number(await time.getAttribute("aria-valuenow")))
    .toBeLessThan(100);
  // It plays as a fresh run: the result is not given away before its end.
  await expect(page.locator(".finding")).toContainText("is running");
});

test("a tile that has run is selected from anywhere on it; only its box unticks it", async ({
  page,
}) => {
  // With reduced motion every result arrives at once.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/app/");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await show(page, "Simulations");
  await expect(page.locator(".score")).toHaveCount(12, { timeout: 30_000 });
  await show(page, "Simulations");
  const box = page.getByLabel("1 target crashes", { exact: true });
  const tile = page.locator(".failures li").filter({ has: box });
  // Its name is not the box's label any more.
  await tile.locator('[id^="failure-"]').click();
  await expect(box).toBeChecked();
  await expect(tile).toHaveClass(/now/);
  const time = page.getByRole("slider", { name: "Time since the failure" });
  await show(page, "Live");
  await expect(time).toHaveAttribute("aria-valuetext", "+600s");
  await expect(
    page.getByRole("button", { name: "Run", exact: true }),
  ).toBeVisible();
  // The box alone unticks it.
  await show(page, "Simulations");
  await box.uncheck();
  await expect(box).not.toBeChecked();
});

test("dragging to the end finishes one failure, not all of them", async ({
  page,
}) => {
  await open(page);
  await show(page, "Simulations");
  await page.getByLabel("Test all 6").check();
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await show(page, "Simulations");
  // Every answer is in by now, so the next failure could start at once.
  await page.waitForTimeout(4000);
  const box = await page
    .getByRole("slider", { name: "Time since the failure" })
    .boundingBox();
  if (!box) throw new Error("no timeline");
  const y = box.y + 20;
  const right = box.x + box.width;
  await page.mouse.move(right - 60, y);
  await page.mouse.down();
  for (let i = 0; i < 12; i++) {
    await page.mouse.move(right - (i % 2), y + i);
    await page.waitForTimeout(60);
  }
  await page.mouse.up();
  await expect(page.locator(".score")).toHaveCount(2);
  await expect(page.locator(".finding")).toContainText("2 of 6");
});

test("no result shows for a moment as one failure follows another", async ({
  page,
}) => {
  await open(page);
  await show(page, "Simulations");
  await page.getByLabel("Traffic doubles").check();
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await expect(page.locator(".finding")).toContainText("1 of 2");
  await page.waitForTimeout(1500);
  await page.evaluate(() => {
    const line = document.querySelector(".finding");
    const said: string[] = [];
    Object.assign(window, { said });
    new MutationObserver(() => said.push(line?.textContent ?? "")).observe(
      line as Node,
      { childList: true, characterData: true, subtree: true },
    );
  });
  await page.getByRole("button", { name: "Skip to the result" }).click();
  await expect(page.locator(".finding")).toContainText("2 of 2, is running");
  const said = await page.evaluate(
    () => (window as unknown as { said: string[] }).said,
  );
  expect(said.filter((text) => text.includes("loses no requests"))).toEqual([]);
});

test("a bigger instance type serves more, in that stack only", async ({
  page,
}) => {
  await open(page);
  await show(page, "Stacks");
  const type = page.getByLabel("Instance type, Proposed");
  const serves = (side: string) =>
    page.getByLabel(`Requests/s per target, ${side}`);
  await expect(serves("Proposed")).toHaveValue("220");
  await type.selectOption({ label: "m7g.xlarge" });
  await expect(serves("Proposed")).toHaveValue("440");
  await expect(serves("Current")).toHaveValue("220");
});

test("a fresh page tests every built-in simulation, and Custom runs alone", async ({
  page,
}) => {
  await page.goto("/app/");
  await show(page, "Simulations");
  const all = page.getByLabel("Test all 6");
  await expect(all).toBeChecked();
  const custom = page.getByRole("checkbox", { name: "Custom", exact: true });
  await expect(custom).not.toBeChecked();
  await custom.check();
  await expect(all).not.toBeChecked();
  await expect(page.getByRole("checkbox", { checked: true })).toHaveCount(1);
  await page.getByLabel("Traffic doubles").check();
  await expect(custom).not.toBeChecked();
  await all.check();
  await expect(page.getByRole("checkbox", { checked: true })).toHaveCount(7);
});

test("auto scaling adds targets in one stack, and the events say so", async ({
  page,
}) => {
  await page.goto("/app/");
  await show(page, "Simulations");
  await page.getByLabel("Test all 6").uncheck();
  await page.getByLabel("Traffic doubles").check();
  await show(page, "Stacks");
  const today = page.getByLabel("Most per zone, Current");
  await expect(today).toHaveCount(0);
  await page.getByLabel("Auto scaling, Proposed").selectOption({ label: "On" });
  await expect(page.getByLabel("Most per zone, Proposed")).toHaveValue("8");
  // Current has no group, so it has nothing to set.
  await expect(today).toHaveCount(0);
  await show(page, "Live");
  await rerun(page);
  await page.getByRole("tab", { name: "Events" }).click();
  const events = page.getByRole("tabpanel");
  await expect(events).toContainText("Auto scaling launches");
  await expect(events).toContainText("DesiredCapacity");
});

test("a big fleet is drawn in groups, with real counts and costs", async ({
  page,
}) => {
  await open(page);
  await show(page, "Stacks");
  const targets = page.getByLabel("Targets per zone, Proposed");
  await targets.fill("400");
  await targets.press("Enter");
  await show(page, "Live");
  await expect(
    page.getByText(/1,600 targets, drawn in groups of about 27/),
  ).toBeVisible();
  await rerun(page);
});

test("customers come from countries, worldwide or in your own split", async ({
  page,
}) => {
  await open(page);
  await show(page, "Stacks");
  const customers = page.getByRole("group", { name: "Customers" });
  await customers.getByRole("button", { name: "Worldwide" }).click();
  await expect(customers.getByRole("rowheader").first()).toHaveText(
    "India (North)",
  );
  await customers.getByRole("button", { name: "Edit shares" }).click();
  await expect(customers.locator(".sum")).toHaveText("100%");
  await customers.getByLabel("Add a country").selectOption("Fiji");
  await expect(customers.locator(".sum")).toHaveText("100%");
  const fiji = customers.getByLabel("Share from Fiji, percent");
  await fiji.fill("10");
  await fiji.press("Enter");
  await expect(customers.locator(".sum")).toHaveText("110%, 10% too much");
  await expect(page.getByText("A run spreads the shares")).toBeVisible();
  await customers.getByRole("button", { name: "Remove Fiji" }).click();
  await expect(customers.getByLabel("Add a country")).toBeFocused();
  await customers.getByRole("button", { name: "Worldwide" }).click();
  await customers.getByRole("button", { name: "Your own split" }).click();
  await expect(customers.locator(".sum")).toHaveText("100%");
});

test("each region has its own zones, and a count follows the regions", async ({
  page,
}) => {
  await open(page);
  await show(page, "Stacks");
  const add = page.getByLabel("Add a region, Proposed");
  await add.selectOption("ca-central-1");
  const zones = page.getByLabel("Zones in us-east-1, Proposed");
  await zones.fill("6");
  await zones.press("Enter");
  await expect(zones).toHaveValue("6");
  // Canada has three, whatever the other regions have.
  const canada = page.getByLabel("Zones in ca-central-1, Proposed");
  await canada.fill("6");
  await canada.press("Enter");
  await expect(canada).toHaveValue("3");
  // Three regions cannot use failover, which has one primary and one backup.
  await expect(
    page.getByLabel("Entry point, Proposed").locator("option"),
  ).not.toContainText(["Route 53 failover"]);
  await show(page, "Simulations");
  const more = page.getByRole("button", { name: "Lose one more region" });
  await more.click();
  await more.click();
  await expect(page.getByLabel("Lose 3 regions")).toBeVisible();
  await show(page, "Stacks");
  await page
    .getByRole("button", { name: "Remove ca-central-1, Proposed" })
    .click();
  await expect(page.getByLabel("Add a region, Proposed")).toBeFocused();
  // No stack has three regions now, so the count comes down with them.
  await show(page, "Simulations");
  await expect(page.getByLabel("Lose 2 regions")).toBeVisible();
});

test("adding regions and zones keeps the diagrams the same size", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page);
  const flow = page.locator(".pane .flow").first();
  const before = await flow.boundingBox();
  await page.getByLabel("Add a region, Current").selectOption("us-east-2");
  await page.getByLabel("Add a region, Current").selectOption("ca-central-1");
  const zones = page.getByLabel("Zones in us-east-1, Current");
  await zones.fill("6");
  await zones.press("Enter");
  await expect(zones).toHaveValue("6");
  expect((await flow.boundingBox())?.height).toBe(before?.height);
  await expect(page.locator("main .live")).toHaveCSS("overflow-y", "hidden");
});

test("Export stack shows the Proposed stack as Terraform, copies and downloads it", async ({
  page,
  context,
  browserName,
}) => {
  test.skip(
    browserName !== "chromium",
    "Clipboard permissions are Chromium's.",
  );
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const dialog = await finish(page);
  await dialog.getByRole("button", { name: "Export stack" }).click();
  const heading = page.getByRole("heading", { name: "Export stack" });
  await expect(heading).toBeFocused();
  const code = page.getByRole("region", { name: "The Terraform file" });
  await expect(code).toContainText(
    'resource "aws_globalaccelerator_accelerator"',
  );
  await expect(page.getByText("From your tuning")).toBeVisible();
  // The notes beside the code scroll on their own, so keyboards reach them.
  await expect(
    page.getByRole("region", {
      name: "What to fill in, and what the file holds",
    }),
  ).toHaveAttribute("tabindex", "0");
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(violations).toEqual([]);

  await code.getByRole("button", { name: "Copy" }).click();
  await expect(code.getByRole("button", { name: "Copied" })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(
    'source = "hashicorp/aws"',
  );

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download loadbeam-proposed.tf" }).click(),
  ]);
  expect(download.suggestedFilename()).toBe("loadbeam-proposed.tf");

  await page.getByRole("button", { name: "Back to Finish" }).click();
  await expect(
    page.getByRole("dialog", { name: "Finish this run" }),
  ).toBeVisible();
  // Keyboard focus comes back to the button that opened the export.
  await expect(
    page.getByRole("button", { name: "Export stack" }),
  ).toBeFocused();
});

test("Export for CI writes Proposed as a stack file, with commands to copy", async ({
  page,
  context,
  browserName,
}) => {
  test.skip(
    browserName !== "chromium",
    "Clipboard permissions are Chromium's.",
  );
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const dialog = await finish(page);
  await dialog.getByRole("button", { name: "Export for CI" }).click();
  await expect(
    page.getByRole("heading", { name: "Export for CI" }),
  ).toBeFocused();
  const code = page.getByRole("region", { name: "The stack.yaml file" });
  await expect(code).toContainText("entry: accelerator");
  // Only the Proposed stack, under a name of its own.
  await expect(code).not.toContainText("today");
  await expect(code).not.toContainText("proposed");
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(violations).toEqual([]);

  await page.getByRole("button", { name: "Copy the command" }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    "npx loadbeam stack.yaml",
  );
  await page.getByRole("button", { name: "Copy the workflow step" }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(
    /^- uses: Loadbeam\/sim\.LoadBeam@v\d+\.\d+\.\d+\n {2}with:\n {4}stack: stack\.yaml$/,
  );

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download stack.yaml" }).click(),
  ]);
  expect(download.suggestedFilename()).toBe("stack.yaml");

  await page.getByRole("button", { name: "Back to Finish" }).click();
  await expect(
    page.getByRole("button", { name: "Export for CI" }),
  ).toBeFocused();
});

test("each count goes from one up to all the larger stack has", async ({
  page,
}) => {
  await open(page);
  await show(page, "Simulations");
  const fewer = page.getByRole("button", { name: "Lose one region fewer" });
  const more = page.getByRole("button", { name: "Lose one more region" });
  await expect(fewer).toBeDisabled();
  await more.click();
  await expect(page.getByLabel("Lose 2 regions")).toBeChecked();
  await expect(more).toBeDisabled();
  await expect(page.locator(".failures")).toContainText(
    "Current has 1 region: it loses it, a full outage.",
  );
  await page.getByRole("button", { name: "One more target crashes" }).click();
  await page.getByRole("button", { name: "One more target crashes" }).click();
  await expect(page.getByLabel("3 targets crash")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "One fewer target crashes" }),
  ).toBeEnabled();
  const { violations } = await new AxeBuilder({ page })
    .include(".failures")
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(violations).toEqual([]);
});

test("Test all shows one result, at the end of the run", async ({ page }) => {
  await page.goto("/app/");
  const skip = page.getByRole("button", { name: "Skip to the result" });
  const finding = page.locator(".finding");
  const bars = page.locator(".result.met, .result.missed");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  for (let i = 1; i <= 6; i++) {
    await expect(finding).toContainText(`${i} of 6, is running`);
    await expect(bars).toHaveCount(0);
    await skip.click();
  }
  await expect(page.locator(".result.missed")).toContainText(
    /Proposed meets the goal in \d of 6 failures tested\./,
  );
  // It stays until it is closed.
  await page.waitForTimeout(4500);
  await expect(bars).toHaveCount(1);
  await page.getByRole("button", { name: "Close the result" }).click();
  await expect(bars).toHaveCount(0);
  await expect(finding).toContainText("failures tested");
});

test("Events is a log that follows the clock, filters, copies and seeks", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/app/");
  await show(page, "Simulations");
  await page.getByLabel("Test all 6").uncheck();
  await page.getByLabel("Lose 1 zone").check();
  await show(page, "Live");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  // Forty seconds after the failure, by the timeline on Status.
  const time = page.getByRole("slider", { name: "Time since the failure" });
  await time.focus();
  await page.keyboard.press("Home");
  await page.keyboard.press("PageUp");
  for (let i = 0; i < 8; i++) await page.keyboard.press("ArrowRight");
  await expect(time).toHaveAttribute("aria-valuetext", "+40s");

  await page.getByRole("tab", { name: "Events" }).click();
  const log = page.locator(".console");
  await expect(log).toContainText("Lose 1 zone begins");
  await expect(log).toContainText("+30.0s");
  await expect(log).toContainText("us-east-1a leaves DNS");
  await expect(log).toContainText("nodeFailover 30");
  // Each stack's tag has its own colour.
  await expect(log.locator(".tag.today").first()).toHaveCSS(
    "color",
    "rgb(157, 179, 244)",
  );
  await expect(log.locator(".tag.proposed").first()).toHaveCSS(
    "color",
    "rgb(232, 194, 90)",
  );
  // Nothing after the clock yet.
  await expect(log).not.toContainText("+43.1s");

  await page.getByRole("button", { name: "Proposed", exact: true }).click();
  await expect(log).not.toContainText("us-east-1a leaves DNS");
  await expect(log).toContainText("The load balancer stops using us-east-1a");
  await page.getByRole("button", { name: "Copy log" }).click();
  // The button says it worked, then goes back to its name.
  await expect(page.locator(".copy-log")).toHaveText("Copied");
  await expect(page.locator(".copy-log")).toHaveText("Copy log");
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toContain("Proposed");
  expect(copied).toContain("(nodeFailover 30)");
  expect(copied).not.toContain("Current");

  await page.getByRole("button", { name: "All", exact: true }).click();
  await log.getByRole("button", { name: /us-east-1a leaves DNS/ }).click();
  await expect(page.locator(".clock")).toHaveText("+30s");

  await page.getByRole("button", { name: "Skip to the result" }).click();
  // Once it has played to its end, the whole log shows.
  await expect(log).toContainText("back in us-east-1");
  const { violations } = await new AxeBuilder({ page })
    .include(".deck")
    .analyze();
  expect(violations).toEqual([]);
});

test("the log pauses on a line, keeps what played, and works by keyboard", async ({
  page,
}) => {
  await page.goto("/app/");
  await show(page, "Simulations");
  await page.getByLabel("Test all 6").uncheck();
  await page.getByLabel("Lose 1 zone").check();
  await show(page, "Live");
  await page.getByRole("tab", { name: "Events" }).click();
  await page.getByRole("button", { name: "Run", exact: true }).click();
  const log = page.locator(".console");
  // Lines arrive while it plays.
  await expect(log).toContainText("us-east-1a leaves DNS", { timeout: 30_000 });
  await expect(
    page.getByRole("button", { name: "Pause", exact: true }),
  ).toBeVisible();
  // A line by keyboard pauses and moves the clock there.
  const line = log.getByRole("button", { name: /us-east-1a leaves DNS/ });
  await line.focus();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("button", { name: "Run", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".clock")).toHaveText("+30s");
  // Moving back keeps what has already played.
  await log.getByRole("button", { name: /begins/ }).click();
  await expect(page.locator(".clock")).toHaveText("+0s");
  await expect(log).toContainText("us-east-1a leaves DNS");
  // Follow off: the view stays where the reader put it.
  await page.getByLabel("Follow the clock").uncheck();
  const panel = page.locator("#details");
  await panel.evaluate((box) => {
    box.scrollTop = 0;
  });
  await page.getByRole("button", { name: "Skip to the result" }).click();
  await expect(log).toContainText("back in us-east-1");
  expect(await panel.evaluate((box) => box.scrollTop)).toBe(0);
  // Follow on again: the newest line is in view.
  await page.getByLabel("Follow the clock").check();
  await expect
    .poll(() =>
      panel.evaluate(
        (box) => box.scrollHeight - box.clientHeight - box.scrollTop,
      ),
    )
    .toBeLessThan(2);
});

test("the bottom panel rises over the diagram without shrinking it", async ({
  page,
}) => {
  await page.goto("/app/");
  const lift = page.getByRole("separator", {
    name: "Height of the bottom panel",
  });
  const bar = page.locator("footer.deck");
  const live = page.locator("section.live");
  if (isPhone(page)) {
    await tabTo(page, "Events");
    await expect(lift).toHaveCount(0);
    return;
  }
  // Status keeps the timeline at its usual height, with no handle.
  await expect(lift).toHaveCount(0);
  const usual = (await bar.boundingBox())?.height ?? 0;
  const diagram = await live.boundingBox();

  for (const tab of ["Events", "Attempts", "Numbers", "Table"] as const) {
    await page.getByRole("tab", { name: tab }).click();
    await expect(lift).toBeVisible();
  }
  await tabTo(page, "Events");
  // By keyboard, to half the window.
  await lift.focus();
  await page.keyboard.press("End");
  const half = (page.viewportSize()?.height ?? 0) / 2;
  await expect
    .poll(async () => Math.round((await bar.boundingBox())?.height ?? 0))
    .toBeGreaterThan(half - 3);
  expect((await bar.boundingBox())?.height ?? 0).toBeLessThan(half + 3);
  // The diagram behind it keeps its size and place.
  expect(await live.boundingBox()).toEqual(diagram);
  await page.keyboard.press("ArrowDown");
  await expect(lift).toHaveAttribute(
    "aria-valuenow",
    String(Math.round(half - usual) - 30),
  );

  // Status shows the timeline at its usual height; Events comes back raised.
  await tabTo(page, "Status");
  await expect.poll(async () => (await bar.boundingBox())?.height).toBe(usual);
  await tabTo(page, "Events");
  await expect
    .poll(async () => (await bar.boundingBox())?.height)
    .toBeGreaterThan(usual);

  // By mouse: dragged down past its usual top, it stops there.
  const grip = await lift.boundingBox();
  if (!grip) throw new Error("no handle");
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x + grip.width / 2, grip.y + 900, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => (await bar.boundingBox())?.height).toBe(usual);

  // A double click puts it back, and the next visit starts down.
  await page.keyboard.press("End");
  await lift.dblclick();
  await expect(lift).toHaveAttribute("aria-valuenow", "0");
  await page.keyboard.press("End");
  await page.reload();
  await tabTo(page, "Events");
  await expect(lift).toHaveAttribute("aria-valuenow", "0");
});

test("a replay builds up its log again, as a fresh run does", async ({
  page,
}) => {
  await page.goto("/app/");
  await show(page, "Simulations");
  await page.getByLabel("Test all 6").uncheck();
  await page.getByLabel("Lose 1 zone").check();
  await show(page, "Live");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await page.getByRole("button", { name: "Pause", exact: true }).waitFor();
  await page.getByRole("button", { name: "Skip to the result" }).click();
  await tabTo(page, "Events");
  const log = page.locator(".console");
  await expect(log).toContainText("back in us-east-1");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Pause", exact: true }),
  ).toBeVisible();
  // It starts again: nothing from late in the run yet, and a cursor at the clock.
  await expect(log).not.toContainText("back in us-east-1");
  await expect(log.locator(".now")).toHaveCount(1);
  await expect(log).toContainText("Lose 1 zone begins", { timeout: 20_000 });
  await page.getByRole("button", { name: "Skip to the result" }).click();
  await expect(log).toContainText("back in us-east-1");
});
