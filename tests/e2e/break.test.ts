import { readFile } from "node:fs/promises";
import { expect, type Page, test } from "@playwright/test";

const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 1120;
const panel = async (page: Page, name: string) => {
  if (!isPhone(page)) return;
  const panels = page.getByRole("navigation", { name: "Panels" });
  await panels.getByRole("button", { name }).click();
};
const pane = (page: Page, name: "Today" | "Proposed") =>
  page.locator(".pane").filter({
    has: page.getByRole("heading", { name, exact: true }),
  });
const run = (page: Page) =>
  page.getByRole("button", { name: "Run", exact: true });
const skip = (page: Page) =>
  page.getByRole("button", { name: "Skip to the result" });

test("a zone clicked before a run breaks on both stacks when it runs", async ({
  page,
}) => {
  await page.goto("/app/");
  const name = "Break us-east-1b in the next run";
  await pane(page, "Today").getByRole("button", { name }).click();
  for (const side of ["Today", "Proposed"] as const) {
    const zone = pane(page, side).getByRole("button", { name });
    await expect(zone).toHaveAttribute("aria-pressed", "true");
  }
  await expect(page.locator(".finding")).toContainText(
    "What you broke is up first",
  );
  await run(page).click();
  await page.getByRole("button", { name: "Pause", exact: true }).waitFor();
  await skip(page).click();
  await panel(page, "Simulations");
  await expect(
    page.getByRole("button", { name: /^Watch What you broke/ }),
  ).toContainText(/Recovers|Under 1%|Did not/);
});

test("clicking during a run carries on from there, and again brings it back", async ({
  page,
}) => {
  await page.goto("/app/");
  await run(page).click();
  const region = pane(page, "Proposed").getByRole("button", {
    name: "Break us-east-1",
    exact: true,
  });
  // The example loses this region, so a click brings it back.
  await expect(region).toHaveAttribute("aria-pressed", "true");
  const time = page.getByRole("slider", { name: "Time since the failure" });
  const now = async () => Number(await time.getAttribute("aria-valuenow"));
  await expect.poll(now).toBeGreaterThan(20);
  const before = await now();
  await region.click();
  await expect(region).toHaveAttribute("aria-pressed", "false");
  expect(await now()).toBeGreaterThanOrEqual(before);
  await expect(page.locator(".finding")).toContainText(
    "What you broke is running",
  );
  await expect.poll(now).toBeGreaterThan(before + 20);
  await region.focus();
  await page.keyboard.press("Enter");
  await expect(region).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".attempts li")).toHaveCount(1);
  await expect.poll(now).toBeGreaterThan(before + 40);
  await skip(page).click();
  await expect(page.locator(".finding")).toContainText(/Proposed .*\./);
  await page.getByRole("tab", { name: "Events" }).click();
  await expect(page.getByRole("tabpanel")).toContainText(
    "us-east-1 comes back",
  );
  // The link opens the very same run.
  const result = await page.locator(".finding").innerText();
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
  await run(page).click();
  const time = page.getByRole("slider", { name: "Time since the failure" });
  const now = async () => Number(await time.getAttribute("aria-valuenow"));
  await expect.poll(now).toBeGreaterThan(10);
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  const before = await now();
  const zone = pane(page, "Proposed").getByRole("button", {
    name: "Break us-west-2a",
    exact: true,
  });
  await zone.click();
  await expect(zone).toHaveAttribute("aria-pressed", "true");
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
  await run(page).click();
  await expect(page.locator(".finding")).toContainText(/Proposed .*\./);
  await pane(page, "Proposed")
    .getByRole("button", { name: "Break us-west-2a", exact: true })
    .click();
  await expect(page.getByText("What you broke").first()).toBeAttached();
  await expect(page.locator(".finding strong")).toBeVisible();
});

test("the report says what was broken and what was already failing", async ({
  page,
}) => {
  await page.goto("/app/");
  await panel(page, "Simulations");
  await page.getByRole("checkbox", { name: "Lose the main region" }).uncheck();
  await page.getByRole("checkbox", { name: "Most targets fail" }).check();
  await run(page).click();
  await page.getByRole("button", { name: "Pause", exact: true }).waitFor();
  const time = page.getByRole("slider", { name: "Time since the failure" });
  await expect
    .poll(async () => Number(await time.getAttribute("aria-valuenow")))
    .toBeGreaterThan(5);
  await pane(page, "Today")
    .getByRole("button", { name: "Break us-east-1b", exact: true })
    .click();
  await page.waitForTimeout(1500);
  await skip(page).click();
  await page.getByRole("button", { name: "Finish" }).click();
  const [file] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download report" }).click(),
  ]);
  const report = await readFile(await file.path(), "utf8");
  expect(report).toMatch(/\+0s Most targets fail, \+\d+s us-east-1b goes down/);
});

test("a zone breaks only in stacks that run in its region", async ({
  page,
}) => {
  await page.goto("/app/");
  await panel(page, "Stacks");
  await page
    .getByLabel("Main region, Proposed")
    .selectOption({ label: "ca-central-1" });
  await panel(page, "Live");
  const zone = pane(page, "Proposed").getByRole("button", {
    name: "Break ca-central-1b in the next run",
  });
  await zone.click();
  await expect(zone).toHaveAttribute("aria-pressed", "true");
  await expect(
    pane(page, "Today").locator('.breaks [aria-pressed="true"]'),
  ).toHaveCount(0);
  await run(page).click();
  await page.getByRole("button", { name: "Pause", exact: true }).waitFor();
  await skip(page).click();
  await panel(page, "Simulations");
  const row = page.getByRole("button", { name: /^Watch What you broke/ });
  await expect(row).toContainText(/Today.*No failed requests.*Proposed/);
});
