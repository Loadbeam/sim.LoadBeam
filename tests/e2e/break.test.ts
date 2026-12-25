import { readFile } from "node:fs/promises";
import { AxeBuilder } from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 1120;
const panel = async (page: Page, name: string) => {
  if (!isPhone(page)) return;
  const panels = page.getByRole("navigation", { name: "Panels" });
  await panels.getByRole("button", { name }).click();
};
const pane = (page: Page, name: "Current" | "Proposed") =>
  page.locator(".pane").filter({
    has: page.getByRole("heading", { name, exact: true }),
  });
/** A zone's button, whatever is wrong with it. */
const zoneOf = (page: Page, name: "Current" | "Proposed", zone: string) =>
  pane(page, name).getByRole("button", {
    name: new RegExp(`^Zone ${zone}\\b`),
  });
const choose = (page: Page, name: string) =>
  page
    .locator(".deeds:popover-open")
    .getByRole("button", { name: new RegExp(`^${name}`) })
    .click();
/** Ticks Custom, the one simulation that clicks change. */
const custom = async (page: Page, alone = true) => {
  await panel(page, "Simulations");
  await page.getByRole("checkbox", { name: "Custom", exact: true }).check();
  if (alone) {
    await page.getByRole("checkbox", { name: "Lose 1 region" }).uncheck();
  }
  await panel(page, "Live");
};
const run = (page: Page) =>
  page.getByRole("button", { name: "Run", exact: true });
const skip = (page: Page) =>
  page.getByRole("button", { name: "Skip to the result" });

test("a zone clicked before a run breaks on both stacks when it runs", async ({
  page,
}) => {
  await page.goto("/app/");
  await custom(page, false);
  await zoneOf(page, "Current", "us-east-1b").click();
  await choose(page, "Zone outage");
  for (const side of ["Current", "Proposed"] as const) {
    const zone = zoneOf(page, side, "us-east-1b");
    await expect(zone).toHaveAccessibleName(/down in the next run/);
  }
  await expect(page.locator(".finding")).toContainText("Custom is up first");
  await run(page).click();
  await page.getByRole("button", { name: "Pause", exact: true }).waitFor();
  await skip(page).click();
  await panel(page, "Simulations");
  await expect(
    page.getByRole("button", { name: /^Watch Custom/ }),
  ).toContainText(/Recovers|Under 1%|Did not/);
});

test("clicking during a run carries on from there, and again brings it back", async ({
  page,
}) => {
  await page.goto("/app/");
  await custom(page);
  await run(page).click();
  const region = pane(page, "Proposed").getByRole("button", {
    name: "Break us-east-1",
    exact: true,
  });
  await expect(region).toHaveAttribute("aria-pressed", "false");
  const time = page.getByRole("slider", { name: "Time since the failure" });
  const now = async () => Number(await time.getAttribute("aria-valuenow"));
  await expect.poll(now).toBeGreaterThan(20);
  const before = await now();
  await region.click();
  await expect(region).toHaveAttribute("aria-pressed", "true");
  expect(await now()).toBeGreaterThanOrEqual(before);
  await expect(page.locator(".finding")).toContainText("Custom is running");
  await expect.poll(now).toBeGreaterThan(before + 20);
  await region.focus();
  await page.keyboard.press("Enter");
  await expect(region).toHaveAttribute("aria-pressed", "false");
  await page.getByRole("tab", { name: "Attempts" }).click();
  await expect(page.locator(".attempts li")).toHaveCount(1);
  await page.getByRole("tab", { name: "Status" }).click();
  await expect.poll(now).toBeGreaterThan(before + 40);
  await skip(page).click();
  await expect(page.locator(".finding")).toContainText(/Proposed .*\./);
  // The link opens the very same run.
  const result = await page.locator(".finding").innerText();
  await page.getByRole("tab", { name: "Events" }).click();
  await expect(page.getByRole("tabpanel")).toContainText(
    "us-east-1 comes back",
  );
  await page.getByRole("button", { name: "Finish" }).click();
  const link = await page.getByLabel("Link to this run").inputValue();
  await page.goto("about:blank");
  await page.goto(new URL(link).pathname + new URL(link).hash);
  await expect(page.locator(".finding")).toHaveText(result, {
    timeout: 30_000,
  });
});

test("a paused run stays paused where something broke", async ({ page }) => {
  await page.goto("/app/");
  await custom(page);
  await run(page).click();
  const time = page.getByRole("slider", { name: "Time since the failure" });
  const now = async () => Number(await time.getAttribute("aria-valuenow"));
  await expect.poll(now).toBeGreaterThan(10);
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  const before = await now();
  const zone = zoneOf(page, "Proposed", "us-west-2a");
  await zone.click();
  await choose(page, "Zone outage");
  await expect(zone).toHaveAccessibleName(/, down\./);
  await page.waitForTimeout(1500);
  expect(await now()).toBe(before);
  await run(page).click();
  await expect.poll(now).toBeGreaterThan(before + 5);
});

test("with reduced motion a break during a run shows its result at once", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/app/");
  await custom(page);
  await run(page).click();
  await expect(page.locator(".finding")).toContainText(/Proposed .*\./);
  await zoneOf(page, "Proposed", "us-west-2a").click();
  await choose(page, "Zone outage");
  await expect(page.locator(".finding strong")).toBeVisible();
});

test("the report says what was broken, and when", async ({ page }) => {
  await page.goto("/app/");
  await custom(page);
  await run(page).click();
  await page.getByRole("button", { name: "Pause", exact: true }).waitFor();
  const time = page.getByRole("slider", { name: "Time since the failure" });
  await expect
    .poll(async () => Number(await time.getAttribute("aria-valuenow")))
    .toBeGreaterThan(5);
  await zoneOf(page, "Current", "us-east-1b").click();
  await choose(page, "Zone outage");
  await page.waitForTimeout(1500);
  await skip(page).click();
  await page.getByRole("button", { name: "Finish" }).click();
  await page.getByRole("button", { name: "View report" }).click();
  const [file] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download report" }).click(),
  ]);
  const report = await readFile(await file.path(), "utf8");
  expect(report).toMatch(/<h3>Custom<\/h3><p>\+\d+s us-east-1b goes down/);
});

test("the diagram changes nothing until Custom is ticked", async ({ page }) => {
  await page.goto("/app/");
  const zone = zoneOf(page, "Current", "us-east-1b");
  await expect(zone).toHaveAccessibleName(/Select Custom to change it/);
  await expect(zone).toHaveAttribute("aria-disabled", "true");
  await zone.click({ force: true });
  await expect(page.locator(".deeds:popover-open")).toHaveCount(0);
  await custom(page, false);
  await expect(zone).toHaveAttribute("aria-disabled", "false");
});

test("reset clears the run and what broke, and ticks every built-in again", async ({
  page,
}) => {
  await page.goto("/app/");
  await panel(page, "Stacks");
  const count = page.getByLabel("Targets per zone, Proposed");
  await count.fill("7");
  await count.press("Enter");
  await custom(page, false);
  await zoneOf(page, "Current", "us-east-1b").click();
  await choose(page, "Zone outage");
  await run(page).click();
  await page.getByRole("button", { name: "Pause", exact: true }).waitFor();
  await page.getByRole("button", { name: /^Reset/ }).click();
  await expect(run(page)).toBeVisible();
  await page.getByRole("tab", { name: "Attempts" }).click();
  await expect(page.locator(".attempts li")).toHaveCount(0);
  await panel(page, "Simulations");
  await expect(page.getByLabel("Test all 6")).toBeChecked();
  await panel(page, "Stacks");
  await expect(count).toHaveValue("7");
  await panel(page, "Live");
  await expect(zoneOf(page, "Current", "us-east-1b")).toHaveAccessibleName(
    /running\. Select Custom/,
  );
});

test("a zone breaks only in stacks that run in its region", async ({
  page,
}) => {
  await page.goto("/app/");
  await panel(page, "Stacks");
  await page
    .getByLabel("Region 1, Proposed")
    .selectOption({ label: "ca-central-1" });
  await custom(page);
  const zone = zoneOf(page, "Proposed", "ca-central-1b");
  await zone.click();
  await choose(page, "Zone outage");
  await expect(zone).toHaveAccessibleName(/down in the next run/);
  await expect(pane(page, "Current").locator(".breaks .wrong")).toHaveCount(0);
  await run(page).click();
  await page.getByRole("button", { name: "Pause", exact: true }).waitFor();
  await skip(page).click();
  await panel(page, "Simulations");
  const row = page.getByRole("button", { name: /^Watch Custom/ });
  await expect(row).toContainText(/Current.*No failed requests.*Proposed/);
});

test("a bad network reaches both stacks, and a zonal shift helps one", async ({
  page,
}) => {
  await page.goto("/app/");
  await panel(page, "Stacks");
  await page
    .getByRole("button", { name: "Remove us-west-2, Proposed" })
    .click();
  // Without the zone, the other one has to carry everything.
  const count = page.getByLabel("Targets per zone, Proposed");
  await count.fill("8");
  await count.press("Enter");
  await panel(page, "Simulations");
  await custom(page);
  const today = zoneOf(page, "Current", "us-east-1a");
  const proposed = zoneOf(page, "Proposed", "us-east-1a");
  await today.focus();
  await page.keyboard.press("Enter");
  const menu = page.locator(".deeds:popover-open");
  await expect(menu).toContainText(
    "us-east-1a. In every stack that runs there",
  );
  await expect(menu).toContainText("Your response, Current only");
  await choose(page, "Network impairment");
  await expect(today).toBeFocused();
  await run(page).click();
  await expect(proposed).toHaveAccessibleName(/losing requests\./);
  const time = page.getByRole("slider", { name: "Time since the failure" });
  await expect
    .poll(async () => Number(await time.getAttribute("aria-valuenow")))
    .toBeGreaterThan(5);
  await proposed.click();
  // The run goes on behind the menu, and a choice counts from when it is made.
  const now = async () => Number(await time.getAttribute("aria-valuenow"));
  const opened = await now();
  await expect.poll(now).toBeGreaterThan(opened + 15);
  await choose(page, "Zonal shift");
  expect(await now()).toBeGreaterThan(opened + 15);
  await expect(proposed).toHaveAccessibleName(/traffic shifted away/);
  await expect(today).not.toHaveAccessibleName(/shifted/);
  // AWS shifts away from one zone at a time.
  await zoneOf(page, "Proposed", "us-east-1b").click();
  await expect(menu).toContainText("Already shifted away from us-east-1a");
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(violations).toEqual([]);
  await page.keyboard.press("Escape");
  await skip(page).click();
  await panel(page, "Simulations");
  await expect(
    page.getByRole("button", { name: /^Watch Custom/ }),
  ).toContainText(/Current.*Did not recover.*Proposed.*Recovers/);
});
