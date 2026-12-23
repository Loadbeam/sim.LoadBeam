import { expect, test } from "vitest";
import { pathOf, script } from "../../src/ui/notfound/plan.ts";

test("the address is shown as typed, decoded, and cut short", () => {
  expect(pathOf("/.env")).toBe("/.env");
  expect(pathOf("/caf%C3%A9")).toBe("/café");
  // A malformed escape stays as it was.
  expect(pathOf("/%E0%A4%A")).toBe("/%E0%A4%A");
  expect(pathOf("/a%0Ab%00c%1B")).toBe("/abc");
  expect(pathOf("")).toBe("/");
  const long = pathOf(`/${"x".repeat(200)}`);
  expect(long).toHaveLength(60);
  expect(long.endsWith("…")).toBe(true);
});

// It is text: the page sets textContent, so markup in the address stays inert.
test("markup in the address is only ever text in the plan", () => {
  const path = pathOf("/%3Cimg%20src=x%20onerror=alert(1)%3E");
  expect(path).toBe("/<img src=x onerror=alert(1)>");
  expect(script(path).some(({ text }) => text.includes(path))).toBe(true);
});

test("well-known probes get their own lines, and the run ends in a 404", () => {
  const text = (path: string) => script(path).map((line) => line.text);
  expect(text("/.env")).toContain(
    "      + secrets      = []  # there were never any",
  );
  expect(text("/wp-login.php")).toContain(
    "      + plugins      = 0  # this is a static site",
  );
  expect(text("/pricing")).toContain("      + backdoor     = null");
  expect(text("/pricing")).toContain(
    '│ Error: creating page "/pricing": 404 Not Found',
  );
  expect(script("/x").at(-1)?.text).toBe("╵");
});
