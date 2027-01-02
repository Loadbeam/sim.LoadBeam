import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { SIM, SITE } from "./sites.ts";

// loadbeam.io's pages. A test that needs the simulator names SIM.
test.use({ baseURL: SITE });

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
    page.getByRole("heading", { name: "Break it here" }),
  ).toBeVisible();
  expect(problems).toEqual([]);
});

// The READMEs on npm and GitHub show these from loadbeam.io.
test("loadbeam.io serves the logo for READMEs, light, dark and grey", async ({
  request,
}) => {
  for (const theme of ["light", "dark", "grey"]) {
    const logo = await request.get(`/brand/loadbeam-${theme}.svg`);
    expect(logo.ok()).toBe(true);
    expect(logo.headers()["content-type"]).toContain("image/svg+xml");
    expect(await logo.text()).toContain("<title>Loadbeam</title>");
  }
});

test("robots.txt points search engines at a sitemap of every page", async ({
  request,
}) => {
  const robots = await (await request.get("/robots.txt")).text();
  expect(robots).toContain("Sitemap: https://loadbeam.io/sitemap.xml");
  const sitemap = await request.get("/sitemap.xml");
  expect(sitemap.ok()).toBe(true);
  const urls = [...(await sitemap.text()).matchAll(/<loc>(.*?)<\/loc>/g)].map(
    (m) => new URL(m[1] ?? "").pathname,
  );
  expect(urls).toContain("/docs/interface/requirements/");
  expect(urls).toContain("/blog/alb-failover-time/");
  for (const path of urls) expect((await request.get(path)).status()).toBe(200);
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

test("only the report frame relaxes the policy, and only for styles and fonts", async ({
  request,
}) => {
  const app = (await request.get(`${SIM}/app/`)).headers()[
    "content-security-policy"
  ];
  expect(app).toContain("frame-src 'self'");
  expect(app).not.toContain("unsafe");
  const frame = await request.get(`${SIM}/app/report/`);
  const policies = frame
    .headersArray()
    .filter(({ name }) => name.toLowerCase() === "content-security-policy");
  expect(policies).toHaveLength(1);
  const policy = policies[0]?.value ?? "";
  expect(policy).toContain("default-src 'none'");
  expect(policy).toContain("frame-ancestors 'self'");
  expect(policy).not.toContain("script-src");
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

  const script = await page.locator("script[type=module]").getAttribute("src");
  const asset = await request.get(script ?? "");
  expect(asset.headers()["cache-control"]).toBe(
    "public, max-age=31536000, immutable",
  );
});

// pnpm preview serves both sites here, built as they deploy, so their links to
// each other name the live domains. Locally they stay on this computer.
test("a local preview's links between the two sites stay local", async ({
  page,
}) => {
  await page.goto("/");
  await page
    .locator('a[href="https://sim.loadbeam.io/app/"]')
    .filter({ visible: true })
    .first()
    .click();
  await expect(page).toHaveURL(`${SIM}/app/`);
  await page.locator("a.logo").click();
  await expect(page).toHaveURL(`${SITE}/`);
});

test("unknown addresses return a 404 page that runs terraform", async ({
  page,
}) => {
  const response = await page.goto("/.env");
  expect(response?.status()).toBe(404);
  const log = page.getByRole("log", { name: "terraform apply" });
  await expect(log).toContainText("$ terraform apply");
  await expect(log).toContainText(
    "# aws_page.the_one_you_wanted will be created",
  );
  // A key skips to the end.
  await page.keyboard.press("Space");
  await expect(log).toContainText("404 Not Found");
  await expect(
    page.getByRole("heading", { name: "It’s a 404." }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Back to the simulator" }),
  ).toHaveAttribute("href", "https://sim.loadbeam.io/app/");
  await expect(
    page.getByRole("link", { name: "Go to the home page" }),
  ).toBeVisible();
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations).toEqual([]);
});

test("the 404 page never shows the address, and fits a phone", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/%3Cb%3Eprobe%3C/b%3E");
  await page.keyboard.press("Space");
  await expect(page.getByRole("log")).toContainText("404 Not Found");
  await expect(page.locator("body")).not.toContainText("probe");
  expect(await page.evaluate(() => document.body.scrollWidth)).toBe(320);
});

test("with reduced motion the 404 shows the whole run at once", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/missing");
  await expect(page.getByRole("log")).toContainText("404 Not Found");
  await page.getByRole("button", { name: "Run it again" }).click();
  await expect(
    page.getByRole("heading", { name: "It’s a 404." }),
  ).toBeVisible();
});

for (const path of [
  "/",
  "/docs/",
  "/docs/simulation-engine/architecture/",
  "/docs/command-line/ci-cd-pipelines/",
  "/cli/",
  "/blog/",
  "/blog/topic/dns/",
  "/blog/alb-failover-time/",
  "/blog/route-53-failover-vs-latency/",
]) {
  for (const theme of ["dark", "light"] as const) {
    test(`${path} has no accessibility violations in ${theme}`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: theme });
      await page.goto(path);
      const { violations } = await new AxeBuilder({ page }).analyze();
      expect(violations).toEqual([]);
    });
  }

  test(`${path} fits a 320 px wide screen`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto(path);
    expect(await page.evaluate(() => document.body.scrollWidth)).toBe(320);
  });
}

test("follows the system theme until the visitor chooses", async ({ page }) => {
  const toggle = page.getByRole("switch", { name: "Dark" });
  const body = page.locator("body");
  const dark = "rgb(16, 17, 20)";
  const light = "rgb(255, 255, 255)";

  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/");
  await expect(toggle).toBeChecked();
  await expect(body).toHaveCSS("background-color", dark);
  await page.emulateMedia({ colorScheme: "light" });
  await expect(toggle).not.toBeChecked();
  await expect(body).toHaveCSS("background-color", light);

  await toggle.click();
  await expect(body).toHaveCSS("background-color", dark);
  await page
    .locator(".hero")
    .getByRole("link", { name: "Read the docs" })
    .click();
  await expect(page).toHaveURL(/docs/);
  await expect(toggle).toBeChecked();
  await page.reload();
  await expect(body).toHaveCSS("background-color", dark);
});

test("the landing page links to ideas and to Loadbeam on LinkedIn and X", async ({
  page,
}) => {
  await page.goto("/");
  await expect(
    page.getByRole("link", { name: "Suggest an idea" }),
  ).toHaveAttribute("href", "https://github.com/orgs/Loadbeam/discussions");
  const footer = page.locator("footer");
  await expect(
    footer.getByRole("link", { name: "Loadbeam on LinkedIn" }),
  ).toHaveAttribute("href", "https://www.linkedin.com/company/loadbeam");
  await expect(
    footer.getByRole("link", { name: "Loadbeam on X" }),
  ).toHaveAttribute("href", "https://x.com/loadbeamio");
  // Each theme shows one mark per link, and it loads.
  await footer.scrollIntoViewIfNeeded();
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    const shown = footer.locator(".social img:visible");
    await expect(shown).toHaveCount(2);
    for (const img of await shown.all()) {
      await expect
        .poll(() => img.evaluate((el: HTMLImageElement) => el.naturalWidth))
        .toBeGreaterThan(0);
    }
  }
});

test("every docs page opens, with no errors and no broken links in it", async ({
  page,
}) => {
  const problems: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(message.text());
  });
  page.on("pageerror", (error) => problems.push(error.message));
  await page.goto("/docs/");
  const sections = await page
    .locator(".contents > details > ol > li > a")
    .evaluateAll((all) =>
      all.map((link) => (link as HTMLAnchorElement).pathname),
    );
  expect(sections.length).toBeGreaterThan(10);
  const paths = new Set(sections);
  for (const path of sections) {
    await page.goto(path);
    for (const child of await page
      .locator(".contents ol ol a")
      .evaluateAll((all) =>
        all.map((link) => (link as HTMLAnchorElement).pathname),
      )) {
      paths.add(child);
    }
  }
  for (const path of paths) {
    const response = await page.goto(path);
    expect(response?.status(), path).toBe(200);
    await expect(page.locator("h1")).not.toBeEmpty();
    for (const id of await page
      .locator(".on-page a[href^='#']")
      .evaluateAll((all) =>
        all.map((link) => (link as HTMLAnchorElement).hash.slice(1)),
      )) {
      await expect(
        page.locator(`article [id="${id}"]`),
        `${path}#${id}`,
      ).toHaveCount(1);
    }
  }
  expect(problems).toEqual([]);
});

test("the tree leads to a subsection, which leads on to the next", async ({
  page,
}) => {
  await page.goto("/docs/");
  const tree = page.getByRole("navigation", { name: "Specification" });
  // On a phone the tree starts folded above the page.
  const menu = tree.locator("details");
  if (
    !(await menu.evaluate((details) => (details as HTMLDetailsElement).open))
  ) {
    await tree.getByText("Specification").click();
  }
  await tree.getByRole("link", { name: "4. Simulation engine" }).click();
  await expect(page).toHaveURL("/docs/simulation-engine/");
  await page
    .locator(".subpages")
    .getByRole("link", { name: "4.2 Architecture" })
    .click();
  await expect(page).toHaveURL("/docs/simulation-engine/architecture/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "4.2 Architecture",
  );
  // Phones fold the tree and hide "On this page", so read them from the page.
  await expect(tree.locator('a[aria-current="page"]')).toHaveText(
    "Architecture",
  );
  await expect(page.locator(".on-page ol a")).toHaveText([
    "How Loadbeam reaches you",
    "How Loadbeam runs",
    "One run inside the engine",
    "The engine as the roadmap grows",
  ]);
  await expect(
    page.getByRole("navigation", { name: "Breadcrumb" }).getByRole("link"),
  ).toHaveText(["Docs", "4. Simulation engine"]);
  await page.getByRole("link", { name: "Next 4.3 Model" }).click();
  await expect(page).toHaveURL("/docs/simulation-engine/model/");
});

test("a link to a section of the old single page still finds it", async ({
  page,
}) => {
  await page.goto("/docs/#4-2-architecture");
  await expect(page).toHaveURL(
    "/docs/simulation-engine/architecture/#4-2-architecture",
  );
  await page.goto("/docs/#11-roadmap");
  await expect(page).toHaveURL("/docs/roadmap/#11-roadmap");
});

test("the command line has its own section, and its old address leads there", async ({
  page,
}) => {
  await page.goto("/docs/interface/command-line/");
  await expect(page).toHaveURL("/docs/command-line/");
  await expect(
    page.getByRole("heading", { level: 1, name: "6. Command line" }),
  ).toBeVisible();
  await page.getByRole("link", { name: "6.10 CI/CD pipelines" }).click();
  await expect(page).toHaveURL("/docs/command-line/ci-cd-pipelines/");
  // The two pages it replaced lead to it.
  await page.goto("/docs/command-line/github-actions/");
  await expect(page).toHaveURL("/docs/command-line/ci-cd-pipelines/");
  await page.goto("/docs/command-line/other-ci/");
  await expect(page).toHaveURL("/docs/command-line/ci-cd-pipelines/");
  await page.goto("/docs/#5-5-command-line");
  await expect(page).toHaveURL("/docs/command-line/#5-5-command-line");
});

test("the quickstart's old address and the old section anchors find their pages", async ({
  page,
}) => {
  await page.goto("/docs/command-line/quick-start/");
  await expect(page).toHaveURL(
    "/docs/command-line/quickstart-for-the-command-line/",
  );
  // A note in SPEC.md, written as GitHub writes one, is a note here too.
  await expect(page.locator("aside.note .note-title")).toHaveText("Note");
  await page.goto("/docs/#6-2-stack-file");
  await expect(page).toHaveURL("/docs/command-line/stack-file/#6-2-stack-file");
  await page.goto("/docs/#6-5-ci-cd-pipelines");
  await expect(page).toHaveURL(
    "/docs/command-line/ci-cd-pipelines/#6-5-ci-cd-pipelines",
  );
  // Testing changes split in two; its address and anchors lead to Comparing.
  await page.goto("/docs/command-line/testing-changes-to-a-stack/");
  await expect(page).toHaveURL("/docs/command-line/comparing-settings/");
  await page.goto("/docs/#6-5-testing-changes-to-a-stack");
  await expect(page).toHaveURL(
    "/docs/command-line/comparing-settings/#6-5-testing-changes-to-a-stack",
  );
  // Explaining moved up, as the helper every other page points to.
  await page.goto("/docs/#6-4-explaining-a-setting");
  await expect(page).toHaveURL(
    "/docs/command-line/explaining-a-setting/#6-4-explaining-a-setting",
  );
  await page.goto("/docs/#customer-places");
  await expect(page).toHaveURL(
    "/docs/command-line/stack-file/#customer-places",
  );
  await expect(page.locator("main")).not.toContainText(/kubernetes|kubectl/i);
});

test("every example to paste has a copy button, and sample output has none", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/docs/command-line/quickstart-for-the-command-line/");
  const copy = page.getByRole("button", { name: "Copy" });
  // The commands, but not the output printed under them.
  await expect(copy).toHaveCount(2);
  await page.goto("/docs/command-line/ci-cd-pipelines/");
  await expect(copy).toHaveCount(5);
  await copy.first().click();
  const pasted = await page.evaluate(() => navigator.clipboard.readText());
  expect(pasted).toMatch(/^name: Resilience\n/);
  expect(pasted).toContain("uses: Loadbeam/sim.LoadBeam@v");
  await expect(page.getByText("Copied")).toBeAttached();
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations).toEqual([]);
});

test("a diagram can be viewed larger, and closed again", async ({ page }) => {
  await page.goto("/docs/simulation-engine/architecture/");
  await page.getByRole("button", { name: "View larger" }).first().click();
  const view = page.getByRole("dialog", { name: "Diagram" });
  await expect(
    view.getByRole("img", { name: /How Loadbeam reaches you/ }),
  ).toBeVisible();
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations).toEqual([]);
  await view.getByRole("button", { name: "Close" }).click();
  await expect(view).toBeHidden();
});

test("the docs header links to the repository on GitHub", async ({ page }) => {
  await page.goto("/docs/");
  // Phones hide the header's text links, as on the landing page.
  const github = page.locator(".top a.brand");
  await expect(github).toHaveAttribute(
    "href",
    "https://github.com/Loadbeam/sim.LoadBeam",
  );
  await expect(github).toHaveText("GitHub");
});

test("the outage shrinks from the keyboard", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("65 s", { exact: true })).toBeVisible();
  const slider = page.getByRole("slider");
  await slider.focus();
  for (let step = 0; step < 4; step += 1) await slider.press("ArrowLeft");
  await expect(page.locator(".tune-result strong")).toHaveText("25 s");
  await expect(page.getByText("40 s less")).toBeVisible();
});

test("the hero plays a recorded run of the cockpit, and pauses", async ({
  page,
}) => {
  await page.goto("/");
  const hero = page.locator(".hero-cockpit");
  const video = hero.locator("video");
  const time = () => video.evaluate((v: HTMLVideoElement) => v.currentTime);
  await expect.poll(time, { timeout: 15_000 }).toBeGreaterThan(1);
  // The captions follow the run to its verdict, which the window marks.
  await expect(hero.locator("figcaption")).toContainText(
    "4 of 4: The stack recovers in 266 s",
    { timeout: 20_000 },
  );
  await expect(hero.locator(".hero-state")).toHaveText("Missed the goal");
  const pause = hero.getByRole("button", { name: "Pause" });
  await pause.click();
  await expect(hero.getByRole("button", { name: "Play" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  const paused = await time();
  await page.waitForTimeout(1500);
  expect(await time()).toBe(paused);
  await hero.getByRole("button", { name: "Play" }).click();
  await expect.poll(time).toBeGreaterThan(paused);
});

// /docs/ has no footer.
for (const path of ["/", "/cli/"]) {
  test(`${path} shows no version in its footer`, async ({ page }) => {
    await page.goto(path);
    await expect(page.locator("footer").first()).not.toContainText("Version");
  });
}

for (const path of ["/cli/", "/docs/command-line/ci-cd-pipelines/"]) {
  test(`${path} colours its code samples`, async ({ page }) => {
    await page.goto(path);
    for (const kind of ["key", "literal", "command", "flag"]) {
      await expect(page.locator(`pre .tok-${kind}`).first()).toBeAttached();
    }
  });
}

for (const theme of ["light", "dark"] as const) {
  test(`the hero's recording follows the ${theme} theme`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme });
    await page.goto("/");
    const video = page.locator(".hero-cockpit video");
    await expect
      .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentSrc))
      .toMatch(new RegExp(`/${theme}-[^/]*\\.(webm|mp4)$`));
  });
}

test("under reduced motion the illustrations rest on their outcome", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  const hero = page.locator(".hero-cockpit");
  await expect(hero.locator("video")).toHaveCount(0);
  await expect(hero.locator("img")).toBeVisible();
  await expect(hero.locator("figcaption")).toContainText(
    "4 of 4: The stack recovers in 266 s, 206 s over the goal",
  );
  await expect(page.locator(".layer.on")).toHaveCount(1);
  await expect(page.locator(".layer.on h3")).toHaveText("Storage");
  // The proof shows every tick, the stopped requests and the rule's source.
  await expect(page.locator(".device .tick.on")).toHaveCount(5);
  await expect(page.locator(".device .rule.on")).toHaveCount(1);
  for (const section of ["section:has(#layers-title)", "section.grounds"]) {
    const part = page.locator(section);
    await part.scrollIntoViewIfNeeded();
    await page.evaluate(() => document.fonts.ready);
    const before = await part.screenshot();
    await page.waitForTimeout(1200);
    expect((await part.screenshot()).equals(before)).toBe(true);
  }
});

test("nothing moves by itself under reduced motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  const hero = page.locator(".hero");
  await expect(hero.locator("video")).toHaveCount(0);
  await expect(hero.getByRole("button")).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready);
  const before = await hero.screenshot();
  await page.waitForTimeout(600);
  expect((await hero.screenshot()).equals(before)).toBe(true);
});

for (const path of ["/", "/cli/"]) {
  test(`${path} gives its first screen to the hero alone`, async ({ page }) => {
    const sizes = [
      [1280, 760],
      [1908, 948],
      [2560, 1300],
    ] as const;
    await page.goto(path);
    for (const [width, height] of sizes) {
      await page.setViewportSize({ width, height });
      const next = page.locator("main > section").nth(1);
      const top = (await next.boundingBox())?.y ?? 0;
      expect(top, `${width}x${height}`).toBeGreaterThanOrEqual(height - 1);
    }
  });
}

test("the failure rows follow the scroll", async ({ page }) => {
  await page.goto("/");
  const row = page.locator(".track").first();
  const top = await row.evaluate((el) => el.getBoundingClientRect().top);
  const leftAt = async (offset: number) => {
    await page.evaluate(
      (y) => window.scrollTo({ top: y, behavior: "instant" }),
      top - offset,
    );
    await page.waitForTimeout(100);
    return row.evaluate((el) => el.getBoundingClientRect().left);
  };
  expect(await leftAt(100)).toBeGreaterThan(await leftAt(500));
});

for (const path of ["/", "/docs/", "/cli/"]) {
  test(`${path} shows the logo in the header`, async ({ page }) => {
    await page.goto(path);
    const logo = page.locator(".logo img, .logo .ring");
    await expect(logo).toBeVisible();
    expect(
      await logo.evaluate((mark) =>
        mark instanceof HTMLImageElement
          ? mark.naturalWidth
          : mark.querySelectorAll("path").length,
      ),
    ).toBeGreaterThan(0);
    // A little taller than the L (0.7em), so the circle looks its size,
    // and never so tall that it outgrows the name beside it.
    const share = await logo.evaluate(
      (img) =>
        img.getBoundingClientRect().height /
        Number.parseFloat(getComputedStyle(img).fontSize),
    );
    expect(share).toBeCloseTo(0.8);
  });
}

for (const path of ["/", "/docs/", "/cli/"]) {
  test(`${path} links the logo home`, async ({ page }) => {
    await page.goto(path);
    await expect(page.locator("a.logo").first()).toHaveAttribute("href", "/");
  });
}

test("the simulator's logo leads to loadbeam.io", async ({ page }) => {
  await page.goto(`${SIM}/app/`);
  await expect(page.locator("a.logo").first()).toHaveAttribute(
    "href",
    "https://loadbeam.io/",
  );
});

test("sim.loadbeam.io opens the simulator and sends the site's pages to loadbeam.io", async ({
  request,
}) => {
  const moved = async (path: string) => {
    const response = await request.get(`${SIM}${path}`, { maxRedirects: 0 });
    return [response.status(), response.headers().location];
  };
  expect(await moved("/")).toEqual([301, "/app/"]);
  expect(await moved("/docs/")).toEqual([301, "https://loadbeam.io/docs/"]);
  expect(await moved("/docs/engineering/")).toEqual([
    301,
    "https://loadbeam.io/docs/engineering/",
  ]);
  // A page that had moved before goes straight to where it is now.
  expect(await moved("/docs/command-line/other-ci/")).toEqual([
    301,
    "https://loadbeam.io/docs/command-line/ci-cd-pipelines/",
  ]);
  expect(await moved("/cli/")).toEqual([301, "https://loadbeam.io/cli/"]);
  expect(await moved("/sitemap.xml")).toEqual([
    301,
    "https://loadbeam.io/sitemap.xml",
  ]);
  expect((await request.get(`${SIM}/app/`)).status()).toBe(200);
});

test("the page presents the whole stack, not only load balancers", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator(".hero-copy")).toContainText(
    "source-available outage simulator for your whole infrastructure stack",
  );
  await expect(page.locator(".hero-copy")).toContainText("Free forever.");
  await expect(page.locator(".cascade .layers h3")).toHaveText([
    "Network",
    "Compute",
    "Storage",
  ]);
});

test("the roadmap adds one layer with each stage", async ({ page }) => {
  await page.goto("/");
  const road = page.locator(".road > li");
  await expect(road.locator("h3")).toHaveText([
    "Network",
    "Compute",
    "Storage",
    "Edge and appliances",
    "The worst days",
    "Multi-cloud",
  ]);
  // Stages, not release numbers: every merge makes a release.
  await expect(road.locator(".version")).toHaveText([
    "Stage 1Open to try",
    "Stage 2Next",
    "Stage 3",
    "Stage 4",
    "Stage 5",
    "Stage 6",
  ]);
  for (let step = 0; step < 6; step += 1) {
    await expect(road.nth(step).locator(".stack i")).toHaveCount(step + 1);
  }
});

test("the page compares recovery with cost", async ({ page }) => {
  await page.goto("/");
  const rows = page.locator(".options tbody tr");
  await expect(rows).toHaveCount(4);
  await expect(rows.first()).toContainText("Does not recover");
});

for (const path of ["/", "/docs/", "/cli/"]) {
  test(`${path} keeps the header in view and leads back up`, async ({
    page,
  }) => {
    await page.goto(path);
    const header = page.locator(".top");
    const up = page.getByRole("link", { name: "Back to the top" });
    await expect(up).not.toBeInViewport();
    for (const share of [0.5, 1]) {
      await page.evaluate(
        (y) =>
          window.scrollTo({
            top: document.body.scrollHeight * y,
            behavior: "instant",
          }),
        share,
      );
      expect((await header.boundingBox())?.y).toBe(0);
      await expect(up).toBeInViewport({ ratio: 1 });
    }
    await up.click();
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
    await expect(up).not.toBeInViewport();
  });
}

test("the landing page leads to the simulator, and shows its numbers", async ({
  page,
}) => {
  await page.goto("/");
  const price = (row: number) =>
    page.locator(".options tbody tr").nth(row).locator(".price").innerText();
  const [one, , accelerated] = await Promise.all([0, 1, 2].map(price));
  const outage = page.locator(".options tbody tr").nth(2).locator("td").first();
  const recovery = (await outage.innerText()).trim();

  // The link names sim.loadbeam.io; the test opens this build's simulator.
  await expect(
    page.locator(".top").getByRole("link", { name: "Open simulator" }),
  ).toHaveAttribute("href", "https://sim.loadbeam.io/app/");
  await page.goto(`${SIM}/app/`);
  const total = page.locator(".costs tfoot");
  await expect(total).toContainText(one ?? "");
  await expect(total).toContainText(accelerated ?? "");
  // The landing page's numbers are for losing the main region alone.
  const phone = (page.viewportSize()?.width ?? 0) < 1120;
  const panel = (name: string) =>
    page
      .getByRole("navigation", { name: "Panels" })
      .getByRole("button", { name })
      .click();
  if (phone) await panel("Simulations");
  await page.getByLabel("Test all 6").uncheck();
  await page.getByLabel("Lose 1 region").check();
  if (phone) await panel("Live");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await page.getByRole("button", { name: "Pause", exact: true }).waitFor();
  await page.getByRole("button", { name: "Skip to the result" }).click();
  await expect(page.locator(".finding")).toContainText(
    `Proposed recovers in ${recovery}`,
  );
  // People can find it now, so search engines may too.
  await expect(page.locator('meta[name="robots"]')).toHaveCount(0);
});

for (const path of ["/", "/docs/", "/cli/"]) {
  test(`${path} has the way in at the top`, async ({ page }) => {
    await page.goto(path);
    const link = page.locator(".top").getByRole("link", { name: /simulator$/ });
    await expect(link).toBeInViewport();
    // Absolute, so it works from loadbeam.io too.
    await expect(link).toHaveAttribute("href", "https://sim.loadbeam.io/app/");
  });
}

test("the logo has an outage when pointed at, unless motion is reduced", async ({
  page,
}) => {
  const moving = () => page.evaluate(() => document.getAnimations().length);
  await page.goto("/");
  await page.locator(".logo .ring").hover();
  await expect.poll(moving).toBeGreaterThan(0);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await page.locator(".logo .ring").hover();
  await page.waitForTimeout(300);
  expect(await moving()).toBe(0);
});

test("the CLI page loads cleanly, and every page leads to it", async ({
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
  // A phone's header keeps only the simulator, as on every page.
  for (const path of ["/", "/docs/"]) {
    await page.goto(path);
    await expect(
      page
        .locator(".top")
        .getByRole("link", { name: "CLI", includeHidden: true }),
    ).toHaveAttribute("href", "/cli/");
  }
  await page.goto("/cli/");
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: "Every pull request, tested against an outage.",
    }),
  ).toBeVisible();
  await expect(
    page
      .locator(".top")
      .getByRole("link", { name: "CLI", includeHidden: true }),
  ).toHaveAttribute("aria-current", "page");
  expect(problems).toEqual([]);
});

test("the CLI page's terminal makes a stack file, misses, meets, then compares", async ({
  page,
}) => {
  test.setTimeout(150_000);
  await page.goto("/cli/");
  const status = page.locator(".cli-status");
  const screen = page.locator(".cli-screen");
  await expect(screen).toContainText("Wrote stack.yaml", { timeout: 30_000 });
  await expect(status).toHaveText("Exit 1", { timeout: 30_000 });
  await expect(screen).toContainText("Misses the goal in 1 of 2");
  await expect(status).toHaveText("Exit 0", { timeout: 30_000 });
  await expect(screen).toContainText("Meets the goal in both failures tested.");
  await expect(screen).toContainText("Saved run #3 to stack.yaml", {
    timeout: 30_000,
  });
  // Then it starts again.
  await expect(screen).toContainText("npm install", { timeout: 20_000 });
});

test("without motion the CLI page's terminal shows the whole run at once", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/cli/");
  await expect(page.locator(".cli-status")).toHaveText("Exit 0");
  await expect(page.locator(".cli-screen")).toContainText(
    "Misses the goal in 1 of 2",
  );
  await expect(page.locator(".cli-screen")).toContainText(
    "Meets the goal in both failures tested.",
  );
  // The screen grows to hold the whole session, so nothing is cut off.
  const screen = page.locator(".cli-screen");
  expect(
    await screen.evaluate((box) => box.scrollHeight - box.clientHeight),
  ).toBeLessThanOrEqual(1);
  await expect(page.getByRole("button", { name: "Pause" })).toBeHidden();
  // A screen reader hears what the terminal shows.
  await expect(page.locator(".cli-term figcaption")).toContainText(
    "exits with 0",
  );
});

test("the CLI page's required check stops drifted Terraform, then passes", async ({
  page,
}) => {
  await page.goto("/cli/");
  const section = page.locator(".cli-pipeline");
  const job = section.locator(".cli-job");
  const summary = section.locator(".cli-summary");
  await job.scrollIntoViewIfNeeded();
  await expect(job.locator(".cli-job-verdict")).toHaveText(
    "Failing: the Terraform plan does not match stack.yaml",
    { timeout: 10_000 },
  );
  await expect(job.locator(".cli-log")).toContainText(
    "2 of 39 settings differ",
  );
  await expect(job.locator(".cli-mark.bad")).toHaveCount(2);
  await expect(summary).toBeVisible();
  await expect(summary.locator("tbody tr")).toHaveCount(2);
  await expect(summary).toContainText("10 in stack.yaml, 30 in the plan");

  const second = section.getByRole("button", {
    name: "Commit 2: the Terraform follows stack.yaml",
  });
  await second.click();
  await expect(second).toHaveAttribute("aria-pressed", "true");
  await expect(section.locator(".cli-diff-to")).toHaveText(
    "+    interval            = 10",
  );
  await expect(job.locator(".cli-job-verdict")).toHaveText(
    "Successful: meets the goal in 2 of 2 failures",
    { timeout: 10_000 },
  );
  await expect(job.locator(".cli-mark.bad")).toHaveCount(0);
  await expect(job.locator(".cli-log")).toContainText(
    "Meets the goal in both failures tested.",
  );
  await expect(summary).toContainText("Recovers in 82 s");
});

test("without motion the CLI page's required check shows finished", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/cli/");
  const job = page.locator(".cli-pipeline .cli-job");
  await expect(job.locator(".cli-mark.run")).toHaveCount(0);
  await expect(job.locator(".cli-job-step")).toHaveCount(7);
  await expect(job.locator(".cli-job-time")).toHaveText("28s");
  await expect(page.locator(".cli-pipeline .cli-summary")).toBeVisible();
  // A screen reader hears what the job shows.
  await expect(page.locator(".cli-pipeline p.hidden")).toContainText(
    "exit code 3",
  );
});

test("the CLI page copies its commands and files, and links to the guide", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/cli/");
  const copy = page.getByRole("button", { name: "Copy" });
  // Two installs, the workflow and two commands; not the JSON or the
  // stack.yaml excerpt, which would not run as it is.
  await expect(copy).toHaveCount(5);
  await copy.first().click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    "npx loadbeam init",
  );
  await page.getByRole("link", { name: "CI/CD pipelines" }).click();
  await expect(page).toHaveURL("/docs/command-line/ci-cd-pipelines/");
});

test("the CLI page's terminal pauses, and plays on from where it was", async ({
  page,
}) => {
  await page.goto("/cli/");
  const screen = page.locator(".cli-screen");
  await expect(screen).toContainText("npx loadbeam", { timeout: 10_000 });
  const pause = page.getByRole("button", { name: "Pause" });
  await pause.click();
  await expect(
    page.getByRole("button", { name: "Play", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  const held = await screen.textContent();
  await page.waitForTimeout(2000);
  expect(await screen.textContent()).toBe(held);
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await expect(screen).not.toHaveText(held ?? "", { timeout: 5_000 });
  await expect(page.getByRole("button", { name: "Pause" })).toHaveAttribute(
    "aria-pressed",
    "false",
  );
});

// The globe behind the landing and CLI heroes.
const GLOBE_PAGES = [
  ["/", ".hero-cockpit"],
  ["/cli/", ".cli-term"],
] as const;
const picture = (page: import("@playwright/test").Page) =>
  page
    .locator("canvas.hero-globe")
    .evaluate((c: HTMLCanvasElement) => c.toDataURL());

for (const [path, player] of GLOBE_PAGES) {
  test(`${path} draws a globe behind its hero, hidden from screen readers`, async ({
    page,
  }) => {
    await page.goto(path);
    const globe = page.locator("canvas.hero-globe");
    await expect(globe).toHaveAttribute("aria-hidden", "true");
    const drawn = () =>
      globe.evaluate((c: HTMLCanvasElement) => {
        const data =
          c.getContext("2d")?.getImageData(0, 0, c.width, c.height).data ?? [];
        let lit = 0;
        for (let i = 3; i < data.length; i += 4) if ((data[i] ?? 0) > 0) lit++;
        return lit;
      });
    await expect.poll(drawn).toBeGreaterThan(1000);
  });

  test(`${path}'s Pause stops the globe, and Play starts it`, async ({
    page,
  }) => {
    await page.goto(path);
    await page.waitForTimeout(500);
    await page.locator(player).getByRole("button", { name: "Pause" }).click();
    await page.waitForTimeout(300);
    const stopped = await picture(page);
    await page.waitForTimeout(1200);
    expect(await picture(page)).toBe(stopped);
    await page.locator(player).getByRole("button", { name: "Play" }).click();
    await expect.poll(() => picture(page)).not.toBe(stopped);
  });

  test(`${path}'s globe can be dragged, from the open background only`, async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name === "phone", "A drag needs a pointer.");
    await page.goto(path);
    await page.locator(player).getByRole("button", { name: "Pause" }).click();
    await page.waitForTimeout(300);
    const before = await picture(page);
    // The left gutter, below the header, is open background.
    await page.mouse.move(12, 420);
    await page.mouse.down();
    await page.mouse.move(300, 460, { steps: 10 });
    await page.mouse.up();
    await expect.poll(() => picture(page)).not.toBe(before);
    // A drag that starts on the words leaves the globe alone.
    const moved = await picture(page);
    const heading = await page.locator("h1").boundingBox();
    if (!heading) throw new Error("No heading");
    await page.mouse.move(heading.x + 20, heading.y + heading.height / 2);
    await page.mouse.down();
    await page.mouse.move(heading.x + 200, heading.y + heading.height / 2, {
      steps: 10,
    });
    await page.mouse.up();
    await page.waitForTimeout(300);
    expect(await picture(page)).toBe(moved);
  });

  test(`${path}'s globe rests under reduced motion`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(path);
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(300);
    const first = await picture(page);
    await page.waitForTimeout(1200);
    expect(await picture(page)).toBe(first);
  });

  test(`${path}'s globe stops when reduced motion is turned on`, async ({
    page,
  }) => {
    await page.goto(path);
    await page.evaluate(() => document.fonts.ready);
    await page.emulateMedia({ reducedMotion: "reduce" });
    // The cockpit swaps its recording for a still too, which can move the
    // words; let the page settle before comparing.
    await page.waitForTimeout(1500);
    const first = await picture(page);
    await page.waitForTimeout(1200);
    expect(await picture(page)).toBe(first);
  });
}

test("every blog post opens from the blog, with its links working", async ({
  page,
  request,
}) => {
  const problems: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(message.text());
  });
  page.on("pageerror", (error) => problems.push(error.message));
  // A phone's menu shows the simulator alone, so the link is checked, then followed.
  await page.goto("/");
  await expect(page.locator('.top nav a[href="/blog/"]')).toHaveCount(1);
  await page.goto("/blog/");
  await expect(page).toHaveURL("/blog/");
  const posts = await page
    .locator("main article h2 a, main article h3 a")
    .evaluateAll((all) =>
      all.map((link) => (link as HTMLAnchorElement).pathname),
    );
  expect(posts.length).toBeGreaterThan(1);
  for (const path of posts) {
    expect((await page.goto(path))?.status(), path).toBe(200);
    await expect(page.locator("h1")).not.toBeEmpty();
    // Its tables hold the runs, and "On this page" finds each heading.
    await expect(
      page.locator('[aria-label$="run by run"] tbody tr').first(),
    ).toBeVisible();
    for (const id of await page
      .locator(".on-page a[href^='#']")
      .evaluateAll((all) =>
        all.map((link) => (link as HTMLAnchorElement).hash.slice(1)),
      )) {
      await expect(
        page.locator(`article [id="${id}"]`),
        `${path}#${id}`,
      ).toHaveCount(1);
    }
    const simulator = page.getByRole("link", { name: "Open in the simulator" });
    await expect(simulator).toHaveAttribute(
      "href",
      /^https:\/\/sim\.loadbeam\.io\/app\/#v1\./,
    );
    for (const link of await page
      .locator("article a[href^='/']")
      .evaluateAll((all) =>
        all.map((each) => (each as HTMLAnchorElement).pathname),
      )) {
      expect((await request.get(link)).status(), `${path} links ${link}`).toBe(
        200,
      );
    }
  }
  // Each post offers the stack file its numbers come from.
  for (const path of posts) {
    const stack = await request.get(`${path}stack.yaml`);
    expect(stack.ok(), `${path}stack.yaml`).toBe(true);
    expect(await stack.text()).toContain("apiVersion: loadbeam/v1");
  }
  const feed = await request.get("/blog/feed.xml");
  expect(feed.ok()).toBe(true);
  for (const path of posts)
    expect(await feed.text()).toContain(`https://loadbeam.io${path}`);
  expect(problems).toEqual([]);
});

test("a post shows its author's photo, and its topic leads to that topic's posts", async ({
  page,
  context,
}) => {
  await page.goto("/blog/alb-failover-time/");
  const photos = page.locator('img[src^="/blog/authors/"]');
  await expect(photos.first()).toBeVisible();
  for (const img of await photos.all()) {
    await expect
      .poll(() => img.evaluate((el: HTMLImageElement) => el.naturalWidth))
      .toBeGreaterThan(0);
  }
  await page
    .getByRole("navigation", { name: "Breadcrumb" })
    .getByRole("link", { name: "Load balancing" })
    .click();
  await expect(page).toHaveURL("/blog/topic/load-balancing/");
  await expect(
    page.getByRole("link", { name: "Load balancing" }).first(),
  ).toHaveAttribute("aria-current", "page");
  await expect(page.locator("main article")).toHaveCount(1);

  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/blog/alb-failover-time/#every-combination");
  await page
    .getByRole("button", { name: "Copy the link to this post" })
    .click();
  // Shown beside the button, and read out, as the icon turns to a tick.
  await expect(page.getByRole("status")).toHaveText("Link copied");
  await expect(page.getByRole("status")).toBeVisible();
  await expect(page.locator(".copy-link .done-icon")).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    `${SITE}/blog/alb-failover-time/`,
  );
});
