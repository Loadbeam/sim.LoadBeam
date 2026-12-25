import { expect, type Page, test } from "@playwright/test";

/** Panels fold and Focus works where all three panels fit side by side. */
test.beforeEach(({ isMobile }) => {
  test.skip(isMobile, "Phones show one panel at a time instead.");
});

const height = async (page: Page, name: string) =>
  (await page.locator(".pane").filter({ hasText: name }).first().boundingBox())
    ?.height ?? 0;

test("side panels fold to rails and stay folded on the next visit", async ({
  page,
}) => {
  await page.goto("/app/");
  const live = page.getByRole("region", { name: "Live traffic" });
  const before = (await live.boundingBox())?.width ?? 0;
  await page.getByRole("button", { name: "Fold Customers and stacks" }).click();
  await page.getByRole("button", { name: "Fold Simulations" }).click();
  await expect(page.getByRole("region", { name: "Stacks" })).toBeHidden();
  await expect(page.getByRole("region", { name: "Simulations" })).toBeHidden();
  expect((await live.boundingBox())?.width).toBeGreaterThan(before + 500);

  await page.reload();
  const rail = page.getByRole("navigation", { name: "Simulations, folded" });
  await expect(rail).toBeVisible();
  await rail.getByRole("button", { name: "Show Simulations" }).click();
  await expect(page.getByRole("region", { name: "Simulations" })).toBeVisible();
  await expect(
    page.getByRole("navigation", { name: "Customers and stacks, folded" }),
  ).toBeVisible();
});

test("the fold buttons stay in view as their panels scroll", async ({
  page,
}) => {
  await page.goto("/app/");
  for (const [panel, name] of [
    [".stacks > .scroll", "Fold Customers and stacks"],
    [".failures > .scroll", "Fold Simulations"],
  ] as const) {
    const fold = page.getByRole("button", { name });
    const before = (await fold.boundingBox())?.y;
    await page.locator(panel).evaluate((element) => {
      element.scrollTop = 400;
    });
    expect(
      await page.locator(panel).evaluate((e) => e.scrollTop),
    ).toBeGreaterThan(0);
    expect((await fold.boundingBox())?.y).toBe(before);
  }
});

test("the Simulations rail shows how far a run has got", async ({ page }) => {
  await page.goto("/app/");
  await page.getByRole("button", { name: "Fold Simulations" }).click();
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await expect(
    page.getByRole("navigation", { name: "Simulations, folded" }),
  ).toContainText(/\d+ of 6 done/);
});

test("Focus hides the top bar and folds both panels, and leaving puts them back", async ({
  page,
}) => {
  await page.goto("/app/");
  await page.getByRole("button", { name: "Focus on the diagrams" }).click();
  await expect(page.locator(".bar")).toBeHidden();
  await expect(page.getByRole("region", { name: "Stacks" })).toBeHidden();
  await expect(page.getByRole("region", { name: "Simulations" })).toBeHidden();
  // The player stays, so a run can be started and paused in Focus.
  await expect(
    page.getByRole("button", { name: "Run", exact: true }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Leave focus" }).click();
  await expect(page.locator(".bar")).toBeVisible();
  await expect(page.getByRole("region", { name: "Stacks" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Simulations" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Leave focus" })).toHaveCount(
    0,
  );
});

test("leaving full screen, as Escape does, leaves Focus", async ({ page }) => {
  await page.goto("/app/");
  await page.getByRole("button", { name: "Focus on the diagrams" }).click();
  await expect
    .poll(() => page.evaluate(() => document.fullscreenElement !== null))
    .toBe(true);
  await page.evaluate(() => document.exitFullscreen());
  await expect(page.locator(".bar")).toBeVisible();
});

test("a panel opened in Focus does not change the remembered layout", async ({
  page,
}) => {
  await page.goto("/app/");
  await page.getByRole("button", { name: "Fold Simulations" }).click();
  await page.getByRole("button", { name: "Focus on the diagrams" }).click();
  await page.getByRole("button", { name: "Show Simulations" }).click();
  await expect(page.getByRole("region", { name: "Simulations" })).toBeVisible();
  await page.getByRole("button", { name: "Leave focus" }).click();
  // Back as it was before Focus: Stacks open, Simulations folded.
  await expect(page.getByRole("region", { name: "Stacks" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Simulations" })).toBeHidden();
});

test("leaving Focus also undoes an Expand made in it", async ({ page }) => {
  await page.goto("/app/");
  await page.getByRole("button", { name: "Focus on the diagrams" }).click();
  await page.getByRole("button", { name: "Expand Proposed" }).click();
  await page.getByRole("button", { name: "Leave focus" }).click();
  await expect(
    page.getByRole("button", { name: "Expand Proposed" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Expand Current" }),
  ).toBeVisible();
});

test("keyboard focus follows each fold, Focus and leave", async ({ page }) => {
  await page.goto("/app/");
  await page.getByRole("button", { name: "Fold Simulations" }).focus();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("button", { name: "Show Simulations" }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("button", { name: "Fold Simulations" }),
  ).toBeFocused();
  await page.getByRole("button", { name: "Focus on the diagrams" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Leave focus" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("button", { name: "Focus on the diagrams" }),
  ).toBeFocused();
});

test.describe("where full screen is refused", () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      Element.prototype.requestFullscreen = () =>
        Promise.reject(new Error("Refused"));
    });
  });

  test("Focus still works, and Escape leaves it", async ({ page }) => {
    await page.goto("/app/");
    await page.getByRole("button", { name: "Focus on the diagrams" }).click();
    await expect(page.locator(".bar")).toBeHidden();
    await page.keyboard.press("Escape");
    await expect(page.locator(".bar")).toBeVisible();
  });

  test("Escape closes an open help first, and stays in Focus", async ({
    page,
  }) => {
    await page.goto("/app/");
    await page.getByRole("button", { name: "Focus on the diagrams" }).click();
    const help = page.locator(".tuning [popovertarget]").first();
    await help.click();
    await expect(page.locator(":popover-open")).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(page.locator(":popover-open")).toHaveCount(0);
    await expect(page.locator(".bar")).toBeHidden();
  });

  test("narrowing the window to tabs leaves Focus", async ({ page }) => {
    await page.goto("/app/");
    await page.getByRole("button", { name: "Focus on the diagrams" }).click();
    await page.setViewportSize({ width: 900, height: 720 });
    await expect(page.locator(".bar")).toBeVisible();
    await expect(page.locator(".deck.slim")).toHaveCount(0);
  });
});

for (const width of [1119, 900, 360]) {
  test(`at ${width} px there are tabs, and no rails, Focus or handle`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/app/");
    await expect(
      page.getByRole("navigation", { name: "Panels" }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Focus on the diagrams" }),
    ).toBeHidden();
    await expect(
      page.getByRole("button", { name: "Fold Simulations" }),
    ).toBeHidden();
    await expect(page.getByRole("separator")).toHaveCount(0);
  });
}

test("at 1120 px the three panels sit side by side", async ({ page }) => {
  await page.setViewportSize({ width: 1120, height: 800 });
  await page.goto("/app/");
  await expect(page.getByRole("navigation", { name: "Panels" })).toBeHidden();
  await expect(
    page.getByRole("button", { name: "Focus on the diagrams" }),
  ).toBeVisible();
  await expect(page.getByRole("separator")).toHaveCount(1);
});

test("the divider gives one stack more height, by key, and resets on a double click", async ({
  page,
}) => {
  await page.goto("/app/");
  const divider = page.getByRole("separator", {
    name: "Resize Current and Proposed",
  });
  await expect(divider).toHaveAttribute("aria-valuenow", "50");
  const even = await height(page, "Current");
  await divider.focus();
  await divider.press("ArrowDown");
  await divider.press("ArrowDown");
  await expect(divider).toHaveAttribute("aria-valuenow", "60");
  expect(await height(page, "Current")).toBeGreaterThan(even + 20);
  await divider.press("End");
  await expect(divider).toHaveAttribute("aria-valuenow", "80");

  // Expand takes all the room, and Show both brings the dragged split back.
  await page.getByRole("button", { name: "Expand Proposed" }).click();
  await expect(divider).toHaveCount(0);
  await page.getByRole("button", { name: "Show both stacks" }).click();
  await expect(divider).toHaveAttribute("aria-valuenow", "80");

  await page.reload();
  await expect(divider).toHaveAttribute("aria-valuenow", "80");
  await divider.dblclick();
  await expect(divider).toHaveAttribute("aria-valuenow", "50");
});

test("the divider can be dragged", async ({ page }) => {
  await page.goto("/app/");
  const divider = page.getByRole("separator", {
    name: "Resize Current and Proposed",
  });
  const box = await divider.boundingBox();
  if (!box) throw new Error("No divider");
  const x = box.x + box.width / 4;
  await page.mouse.move(x, box.y);
  await page.mouse.down();
  await page.mouse.move(x, box.y + 80, { steps: 4 });
  await page.mouse.up();
  expect(Number(await divider.getAttribute("aria-valuenow"))).toBeGreaterThan(
    55,
  );
});

test("Expand works in Focus too", async ({ page }) => {
  await page.goto("/app/");
  await page.getByRole("button", { name: "Focus on the diagrams" }).click();
  await page.getByRole("button", { name: "Expand Proposed" }).click();
  expect(await height(page, "Proposed")).toBeGreaterThan(500);
  await expect(page.getByRole("button", { name: "Leave focus" })).toBeVisible();
});

test("one button puts Proposed on top, keeps each stack's height, and is remembered", async ({
  page,
}) => {
  await page.goto("/app/");
  const tops = () =>
    page
      .locator(".live .pane")
      .evaluateAll((panes) =>
        panes.map((pane) => [
          pane.querySelector("h2")?.textContent ?? "",
          Math.round(pane.getBoundingClientRect().top),
        ]),
      );
  const order = async () =>
    (await tops())
      .sort((a, b) => Number(a[1]) - Number(b[1]))
      .map(([name]) => name);
  expect(await order()).toEqual(["Current", "Proposed"]);
  const divider = page.getByRole("separator", {
    name: "Resize Current and Proposed",
  });
  await divider.focus();
  await divider.press("End");
  const tall = await height(page, "Current");

  await page.getByRole("button", { name: "Put Proposed on top" }).click();
  expect(await order()).toEqual(["Proposed", "Current"]);
  // Current keeps the height it was given, now at the bottom.
  expect(Math.abs((await height(page, "Current")) - tall)).toBeLessThan(4);
  await expect(
    page.getByRole("separator", { name: "Resize Proposed and Current" }),
  ).toHaveAttribute("aria-valuenow", "20");

  await page.reload();
  expect(await order()).toEqual(["Proposed", "Current"]);
  await page.getByRole("button", { name: "Put Current on top" }).click();
  expect(await order()).toEqual(["Current", "Proposed"]);
});

test("Focus and Finish sit together at the end of the top bar", async ({
  page,
}) => {
  await page.goto("/app/");
  const focus = page.getByRole("button", { name: "Focus on the diagrams" });
  const finish = page.getByRole("button", { name: "Finish" });
  // An icon alone, as big as the tour's ?, with its name for screen readers.
  await expect(focus).toHaveText("");
  const help = await page
    .getByRole("button", { name: "Take the tour" })
    .boundingBox();
  expect((await focus.boundingBox())?.height).toBe(help?.height);
  // Finish waits for a run, in view.
  await expect(finish).toBeVisible();
  await expect(finish).toBeDisabled();
  expect((await finish.boundingBox())?.x).toBeGreaterThan(
    (await focus.boundingBox())?.x ?? Number.POSITIVE_INFINITY,
  );
});
