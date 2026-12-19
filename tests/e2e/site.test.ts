import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test("loads without errors, policy violations or third-party requests", async ({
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

  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Loadbeam Simulator" }),
  ).toBeVisible();
  expect(problems).toEqual([]);
});

test("the content security policy blocks outbound requests", async ({
  page,
}) => {
  await page.goto("/");
  const outcome = await page.evaluate(() =>
    fetch("/robots.txt").then(
      () => "allowed",
      () => "blocked",
    ),
  );
  expect(outcome).toBe("blocked");
});

test("sends the security and caching headers", async ({ page, request }) => {
  const response = await page.goto("/");
  const headers = response?.headers() ?? {};
  expect(headers["content-security-policy"]).toContain("default-src 'none'");
  expect(headers["content-security-policy"]).not.toContain("unsafe");
  expect(headers["x-content-type-options"]).toBe("nosniff");
  expect(headers["referrer-policy"]).toBe("no-referrer");
  expect(headers["strict-transport-security"]).toContain("max-age=");
  expect(headers["cache-control"]).toContain("must-revalidate");

  const script = await page.locator("script[src]").getAttribute("src");
  const asset = await request.get(script ?? "");
  expect(asset.headers()["cache-control"]).toBe(
    "public, max-age=31536000, immutable",
  );
});

test("unknown addresses return a 404 page", async ({ page }) => {
  const response = await page.goto("/missing");
  expect(response?.status()).toBe(404);
  await expect(
    page.getByRole("link", { name: "Open the simulator" }),
  ).toBeVisible();
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`has no accessibility violations in ${colorScheme} mode`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme });
    await page.goto("/");
    const { violations } = await new AxeBuilder({ page }).analyze();
    expect(violations).toEqual([]);
  });
}
