import { AxeBuilder } from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

const pane = (page: Page, name: "Current" | "Proposed") =>
  page.locator(".pane").filter({
    has: page.getByRole("heading", { name, exact: true }),
  });
const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 1120;
const panel = async (page: Page, name: string) => {
  if (!isPhone(page)) return;
  await page
    .getByRole("navigation", { name: "Panels" })
    .getByRole("button", { name })
    .click();
};
/** Ticks Custom, the one simulation that clicks change. */
const custom = async (page: Page, alone = true) => {
  await panel(page, "Simulations");
  await page.getByRole("checkbox", { name: "Custom", exact: true }).check();
  if (alone) {
    await page.getByRole("checkbox", { name: "Lose a region" }).uncheck();
  }
  await panel(page, "Live");
};
const run = (page: Page) =>
  page.getByRole("button", { name: "Run", exact: true });
const expand = (page: Page, name: "Current" | "Proposed") =>
  pane(page, name)
    .getByRole("button", { name: `Expand ${name}` })
    .click();
// A computer's diagram fits its pane, so give an expanded one room for a
// button per target, as a larger screen does.
test.beforeEach(async ({ page, isMobile }) => {
  if (!isMobile) await page.setViewportSize({ width: 1440, height: 1000 });
});

/** The button of a target, whatever it is doing. */
const target = (page: Page, side: "Current" | "Proposed", name: string) =>
  pane(page, side).getByRole("button", { name: new RegExp(`^${name},`) });

test("a target planned from the keyboard is shut down in one stack only", async ({
  page,
}) => {
  await page.goto("/app/");
  await custom(page, false);
  await expand(page, "Current");
  const one = target(page, "Current", "Target 2 in us-east-1a");
  await one.focus();
  await page.keyboard.press("Enter");
  const menu = page.locator(".deeds:popover-open");
  await expect(menu).toContainText("Target 2 in us-east-1a, Current only");
  await expect(menu.getByRole("button", { name: "Restart" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(one).toBeFocused();
  await page.keyboard.press("Enter");
  await menu.getByRole("button", { name: "Shut down" }).click();
  await expect(one).toHaveAccessibleName(/shut down in the next run/);
  await expand(page, "Proposed");
  await expect(
    target(page, "Proposed", "Target 2 in us-east-1a"),
  ).toHaveAccessibleName(/running\./);

  await run(page).click();
  await page.getByRole("button", { name: "Pause", exact: true }).waitFor();
  await page.getByRole("button", { name: "Skip to the result" }).click();
  await panel(page, "Simulations");
  await page.getByRole("button", { name: /^Watch Custom/ }).click();
  await page.getByRole("tab", { name: "Events" }).click();
  await expect(page.getByRole("tabpanel")).toContainText(
    "Target 2 in us-east-1a shuts down",
  );
});

test("during a run a target is drained and put back", async ({ page }) => {
  await page.goto("/app/");
  await custom(page);
  await expand(page, "Proposed");
  await run(page).click();
  const one = target(page, "Proposed", "Target 1 in us-west-2b");
  const deed = (name: string) =>
    page.locator(".deeds:popover-open").getByRole("button", { name });
  const time = page.getByRole("slider", { name: "Time since the failure" });
  const now = async () => Number(await time.getAttribute("aria-valuenow"));
  await expect.poll(now).toBeGreaterThan(5);
  await one.click();
  await deed("Drain").click();
  await expect(one).toHaveAccessibleName(/running, drained/);
  await expect(page.locator(".finding")).toContainText("Custom is running");
  await one.click();
  await deed("Put back").click();
  await expect(one).toHaveAccessibleName(/running\./);
  await one.click();
  await deed("Terminate").click();
  await expect(one).toHaveAccessibleName(/terminated/);
  await expect(one).toBeDisabled();
});

test("an expanded stack leaves the other one's state in view", async ({
  page,
}) => {
  await page.goto("/app/");
  const today = pane(page, "Current");
  const proposed = pane(page, "Proposed");
  await expand(page, "Proposed");
  await expect(today.locator("canvas")).toBeHidden();
  await expect(today).toContainText("Not run yet");
  await expand(page, "Current");
  await expect(today.locator("canvas")).toBeVisible();
  await expect(proposed.locator("canvas")).toBeHidden();
  await today.getByRole("button", { name: "Show both stacks" }).click();
  await expect(today.locator("canvas")).toBeVisible();
  await expect(proposed.locator("canvas")).toBeVisible();
});

test("targets too thin to click leave only their zones", async ({ page }) => {
  await page.goto("/app/");
  await custom(page, false);
  await expand(page, "Current");
  const targets = pane(page, "Current").locator(".targets button");
  await expect(targets).toHaveCount(8);
  await panel(page, "Stacks");
  const count = page.getByLabel("Targets per zone, Current");
  await count.fill("30");
  await count.press("Enter");
  await panel(page, "Live");
  await expect(targets).toHaveCount(0);
  const zone = pane(page, "Current").getByRole("button", {
    name: /^Zone us-east-1b\b/,
  });
  const size = await zone.boundingBox();
  expect(size?.width).toBeGreaterThan(100);
  await zone.click();
  await page.getByRole("button", { name: /^Zone outage/ }).click();
  await expect(zone).toHaveAccessibleName(/down in the next run/);
});

test("the target menu and its buttons are accessible", async ({ page }) => {
  await page.goto("/app/");
  await custom(page, false);
  await expand(page, "Proposed");
  await target(page, "Proposed", "Target 1 in us-east-1a").click();
  await expect(page.locator(".deeds:popover-open")).toBeVisible();
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(violations).toEqual([]);
});
