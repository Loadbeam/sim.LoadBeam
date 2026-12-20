import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 1120;

/** Small screens show one panel at a time. */
async function show(page: Page, panel: "Stacks" | "Live" | "Failures") {
  if (!isPhone(page)) return;
  await page
    .getByRole("navigation", { name: "Panels" })
    .getByRole("button", { name: panel })
    .click();
}

async function run(page: Page) {
  await page.goto("/app/");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Proposed");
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
  await show(page, "Failures");
  const failure = page.getByRole("button", { name: /^Lose the main region/ });
  await expect(failure).toContainText("Did not recover");
  await expect(failure).toContainText("Goal missed.");
  expect(problems).toEqual([]);
});

test("17 and 22: the suggested fix meets the goal at the cost it named", async ({
  page,
}) => {
  await run(page);
  await show(page, "Failures");
  const total = page.getByRole("row", { name: /^Total/ });
  const before = await total.innerText();
  const fix = page.getByRole("button", { name: /^Try: / });
  await expect(fix).toContainText("no extra cost", { timeout: 15_000 });
  await fix.click();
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
  await expect(page.getByRole("status")).toContainText("inside the goal");
  await expect(
    page.getByRole("button", { name: /^Check interval 10 s/ }),
  ).toHaveAttribute("aria-current", "true");
  // Four key presses are one change, not four attempts.
  await expect(page.locator(".attempts li")).toHaveCount(2);
  await expect(page.locator(".attempts")).toContainText("of 7");
  await page.getByRole("button", { name: /^First run/ }).click();
  await expect(slider).toHaveAttribute("aria-valuetext", "30 s");
  await expect(page.getByRole("status")).toContainText("over the goal");
});

test("a slider let go where it began still finishes every result", async ({
  page,
}) => {
  await page.goto("/app/");
  await show(page, "Live");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  const slider = page.getByRole("slider", {
    name: "Check interval, tune Proposed",
  });
  await slider.focus();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowRight");
  await show(page, "Failures");
  await expect(page.getByText("Running…")).toHaveCount(0, { timeout: 15_000 });
  await expect(page.locator(".attempts li")).toHaveCount(1);
});

test("a stack that cannot run says why, until it can", async ({ page }) => {
  await run(page);
  await show(page, "Stacks");
  const rate = page.getByLabel("Requests a second from US East");
  await rate.fill("100000");
  await rate.press("Enter");
  const peak = page.getByLabel("Peak, times normal", { exact: true });
  await peak.fill("11");
  await peak.press("Enter");
  await expect(page.locator(".finding")).toContainText(
    "Requests per second from US East must be a number from 0.1 to 1000000",
  );
  await page.getByRole("button", { name: /^First run/ }).click();
  await expect(page.locator(".finding")).toContainText("Proposed recovers");
});

test("a number that is limited shows what was applied", async ({ page }) => {
  await page.goto("/app/");
  await show(page, "Stacks");
  const targets = page.getByLabel("Targets per zone, Proposed");
  for (let i = 0; i < 2; i++) {
    await targets.fill("20");
    await targets.press("Enter");
    // Two regions with two zones each, and 60 targets at most.
    await expect(targets).toHaveValue("15");
  }
});

test("traffic can be stopped before the first run", async ({ page }) => {
  await page.goto("/app/");
  await page.getByRole("button", { name: "Stop the moving dots" }).click();
  await expect(
    page.getByRole("button", { name: "Move the dots" }),
  ).toBeVisible();
});

test("19: keyboard alone can run, tune, scrub and go back", async ({
  page,
}) => {
  await page.goto("/app/");
  const press = async (name: string | RegExp) => {
    await page.getByRole("button", { name }).first().focus();
    await page.keyboard.press("Enter");
  };
  await press(/^Run$/);
  await expect(page.getByRole("status")).toContainText("Proposed recovers");
  const time = page.getByRole("slider", { name: "Time since the failure" });
  await time.focus();
  await page.keyboard.press("Home");
  await expect(time).toHaveAttribute("aria-valuetext", "−30s");
  await page.keyboard.press("PageUp");
  await page.keyboard.press("ArrowRight");
  await expect(time).toHaveAttribute("aria-valuetext", "+5s");
  await page.getByRole("tab", { name: "Events" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "Numbers" })).toBeFocused();
  await expect(page.getByRole("tabpanel")).toContainText("Failed requests");
});

test("Proposed follows Today, and marks what differs", async ({ page }) => {
  await page.goto("/app/");
  await show(page, "Stacks");
  const today = page.getByLabel("Check interval, Today");
  const proposed = page.getByLabel("Check interval, Proposed");
  await today.fill("20");
  await today.press("Enter");
  await expect(proposed).toHaveValue("20");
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
  await expect(page.getByRole("status")).toContainText(
    "Proposed loses no requests.",
  );
  await expect(page.getByLabel("Algorithm, Proposed")).toHaveValue("1");
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`every panel is accessible, ${colorScheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await run(page);
    for (const panel of ["Stacks", "Live", "Failures"] as const) {
      await show(page, panel);
      for (const tab of ["Attempts", "Events", "Numbers", "Table"]) {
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
  await run(page);
  const time = page.getByRole("slider", { name: "Time since the failure" });
  await expect(time).toHaveAttribute("aria-valuetext", "+60s");
  await page.waitForTimeout(500);
  await expect(time).toHaveAttribute("aria-valuetext", "+60s");
  await expect(page.getByRole("button", { name: "Play" })).toBeVisible();
});

test("the page never scrolls, and fits 360 px", async ({ page }) => {
  if (isPhone(page)) await page.setViewportSize({ width: 360, height: 740 });
  await run(page);
  for (const panel of ["Stacks", "Live", "Failures"] as const) {
    await show(page, panel);
    const size = await page.evaluate(() => {
      const { scrollWidth, scrollHeight, clientWidth, clientHeight } =
        document.documentElement;
      return [scrollWidth - clientWidth, scrollHeight - clientHeight];
    });
    expect(size).toEqual([0, 0]);
  }
});
