import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

// A first visit: nothing remembered.
test.use({ storageState: { cookies: [], origins: [] } });

const card = (page: Page) => page.locator("dialog.tour-card");
const welcome = (page: Page) =>
  page.getByRole("dialog", { name: "New to the cockpit?" });

/** Tab from the step's title to the button named, then press it. */
async function press(page: Page, name: string) {
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press("Tab");
    const focused = await page.evaluate(
      () => document.activeElement?.textContent?.trim() ?? "",
    );
    if (focused === name) {
      await page.keyboard.press("Enter");
      return;
    }
  }
  throw new Error(`${name} is not reachable by Tab`);
}

/** The welcome is ready when its first button has the keyboard. */
async function arrive(page: Page) {
  await page.goto("/app/");
  await expect(
    welcome(page).getByRole("button", { name: "Start the tour" }),
  ).toBeFocused();
}

const TITLES = [
  "Your goal",
  "Two stacks",
  "What breaks",
  "Watch the traffic",
  "Run it",
  "Finish",
  "Export stack",
  "View report",
  "The report",
  "Download report",
];

test("a first visit is welcomed once, and Close remembers it", async ({
  page,
}) => {
  await page.goto("/app/");
  await expect(welcome(page)).toBeVisible();
  await expect(
    welcome(page).getByRole("button", { name: "Start the tour" }),
  ).toBeFocused();
  const { violations } = await new AxeBuilder({ page })
    .include(".tour-card")
    .analyze();
  expect(violations).toEqual([]);
  await welcome(page)
    .getByRole("button", { name: "Close", exact: true })
    .click();
  await expect(welcome(page)).toBeHidden();
  await expect(
    page.getByRole("button", { name: "Take the tour" }),
  ).toBeFocused();
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Run", exact: true }),
  ).toBeVisible();
  await expect(welcome(page)).toBeHidden();
});

test("starting the tour is remembered, even if the page closes during it", async ({
  page,
}) => {
  await arrive(page);
  await page.keyboard.press("Enter");
  await expect(card(page)).toHaveAccessibleName("Your goal");
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Run", exact: true }),
  ).toBeVisible();
  await expect(welcome(page)).toBeHidden();
});

test("24: the tour walks from the welcome to Download report by keyboard", async ({
  page,
}) => {
  const refused: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") refused.push(message.text());
  });
  await arrive(page);
  await page.keyboard.press("Enter");
  for (const [i, title] of TITLES.entries()) {
    const step = card(page);
    await expect(step).toHaveAccessibleName(title);
    await expect(step.getByRole("heading", { name: title })).toBeFocused();
    await expect(step).toContainText(`Step ${i + 1} of 10`);
    await expect(
      page.locator(".tour-ring"),
      `${title} is outlined`,
    ).not.toHaveAttribute("data-empty", { timeout: 20_000 });
    if (title === "Finish") {
      await expect(page.locator(".finish.sample")).toContainText(
        /Proposed meets the goal in \d of 6 failures tested/,
      );
      const { violations } = await new AxeBuilder({ page })
        .include(".tour-card")
        .analyze();
      expect(violations).toEqual([]);
    }
    if (title === "The report") {
      await expect(
        page
          .frameLocator('iframe[title="Report"]')
          .getByRole("heading", { name: "Lose 1 region" })
          .first(),
      ).toBeVisible();
    }
    // Back once on the way, to see that it returns.
    if (title === "Two stacks") {
      await press(page, "Back");
      await expect(card(page)).toHaveAccessibleName("Your goal");
      await press(page, "Next");
      await expect(card(page)).toHaveAccessibleName("Two stacks");
    }
    await press(page, i === TITLES.length - 1 ? "Done" : "Next");
  }
  await expect(card(page)).toHaveCount(0);
  await expect(page.locator(".finish.sample")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Take the tour" }),
  ).toBeFocused();
  // Nothing has run: the sample was the tour's alone, so Finish still waits.
  await expect(page.getByRole("button", { name: "Finish" })).toBeDisabled();
  expect(refused).toEqual([]);
});

test("the tour pauses a run and leaves the tab and the setup as they were", async ({
  page,
}, { project }) => {
  await arrive(page);
  await page.keyboard.press("Escape");
  const narrow = project.name === "phone";
  await page.getByRole("button", { name: "Run", exact: true }).click();
  // Run shows the traffic on a phone; the visitor then looks at another tab.
  if (narrow) await page.getByRole("button", { name: "Simulations" }).click();
  const clock = page.getByRole("slider", { name: "Time since the failure" });
  // Whether the run is still starting or already playing, it waits.
  if (project.name === "desktop") {
    await expect
      .poll(async () => Number(await clock.getAttribute("aria-valuenow")))
      .toBeGreaterThan(-25);
  }
  await page.getByRole("button", { name: "Take the tour" }).click();
  const at = await clock.getAttribute("aria-valuenow");
  await page.waitForTimeout(1500);
  await expect(clock).toHaveAttribute("aria-valuenow", at ?? "");
  await page.keyboard.press("Escape");
  await expect(card(page)).toHaveCount(0);
  // It carries on from where it waited once the tour ends.
  await expect
    .poll(async () => Number(await clock.getAttribute("aria-valuenow")))
    .toBeGreaterThan(Number(at));
  if (narrow) {
    await expect(
      page.getByRole("button", { name: "Simulations" }),
    ).toHaveAttribute("aria-pressed", "true");
  }
});

test("a shared link opens without the welcome", async ({ page }) => {
  await arrive(page);
  await page.keyboard.press("Enter");
  for (let i = 0; i < 5; i++) {
    await card(page).getByRole("button", { name: "Next" }).click();
  }
  const link = await page
    .locator(".finish.sample")
    .getByRole("textbox", { name: "Link to this run" })
    .inputValue({ timeout: 20_000 });
  expect(link).toContain("/app/#v1.");
  await page.evaluate(() => localStorage.clear());
  await page.goto(link);
  await expect(page.getByRole("button", { name: "Finish" })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(welcome(page)).toBeHidden();
});

test("Escape and × end the tour, and ? brings it back at the start", async ({
  page,
}) => {
  await arrive(page);
  await page.keyboard.press("Enter");
  await card(page).getByRole("button", { name: "Next" }).click();
  await expect(card(page)).toHaveAccessibleName("Two stacks");
  await page.keyboard.press("Escape");
  await expect(card(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Take the tour" }).click();
  await expect(card(page)).toHaveAccessibleName("Your goal");
  await expect(card(page).getByRole("button", { name: "Back" })).toHaveCount(0);
  await card(page).getByRole("button", { name: "Close the tour" }).click();
  await expect(card(page)).toHaveCount(0);
});

test("a folded panel is outlined as its rail", async ({ page }, {
  project,
}) => {
  test.skip(project.name === "phone", "Panels fold only on wide screens.");
  await arrive(page);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Fold Simulations" }).click();
  await page.getByRole("button", { name: "Take the tour" }).click();
  await card(page).getByRole("button", { name: "Next" }).click();
  await card(page).getByRole("button", { name: "Next" }).click();
  await expect(card(page)).toHaveAccessibleName("What breaks");
  await expect(page.locator(".tour-ring")).not.toHaveAttribute("data-empty");
});
