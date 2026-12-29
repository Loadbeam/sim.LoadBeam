import { bill } from "@loadbeam/engine/cost/bill.ts";
import { AWS_PRICES } from "@loadbeam/engine/vendors/aws-prices.ts";
import { expect, test } from "vitest";
import {
  onePrice,
  priceTiers,
  readRows,
  splitCsv,
} from "../../scripts/update-prices.mjs";
import { EAST, stack } from "./fixtures.ts";

test("empty cells are not quoted in AWS's files", () => {
  expect(splitCsv('"a",,"b, c","say ""hi""",')).toEqual([
    "a",
    "",
    "b, c",
    'say "hi"',
    "",
  ]);
  expect(() => splitCsv('"a"b,"c"')).toThrow("Unreadable line");
});

async function* file(...lines: string[]) {
  yield* lines;
}
const HEADER = '"SKU","TermType","Currency","PricePerUnit","usageType"';

test("rows start after the header, and only on-demand ones count", async () => {
  const rows = await readRows(
    file(
      '"FormatVersion","v1.0"',
      HEADER,
      '"1","OnDemand","USD","0.0816","BoxUsage:m7g.large"',
      '"2","Reserved","USD","0.05","BoxUsage:m7g.large"',
      '"3","OnDemand","USD","0.09","BoxUsage:c7g.large"',
    ),
    "BoxUsage:m7g.",
  );
  expect(rows.map((row) => row.SKU)).toEqual(["1"]);
  await expect(readRows(file("<html>"), "x")).rejects.toThrow("no header");
});

const row = (price: string, from = "0", to = "Inf") => ({
  PricePerUnit: price,
  StartingRange: from,
  EndingRange: to,
});

test("a missing, free or ambiguous price stops the update", () => {
  const all = () => true;
  expect(onePrice([row("0.5"), row("0.50")], "x", all)).toBe(0.5);
  expect(() => onePrice([], "x", all)).toThrow("Expected one price for x");
  expect(() => onePrice([row("0")], "x", all)).toThrow("not 0.");
  expect(() => onePrice([row("1"), row("2")], "x", all)).toThrow("not 1,2.");
});

test("tiers must connect, and only the first may be free", () => {
  const all = () => true;
  const free = [row("0.5", "50"), row("0", "0", "50")];
  expect(priceTiers(free, "x", all)).toEqual([
    { upTo: 50, price: 0 },
    { upTo: null, price: 0.5 },
  ]);
  const broken = [
    [],
    [row("0")],
    [row("1", "0", "50"), row("2", "60")],
    [row("1", "0", "50")],
    [row("1", "0", "50"), row("0", "50")],
  ];
  for (const rows of broken) {
    expect(() => priceTiers(rows, "x", all)).toThrow("Broken tiers for x");
  }
});

// 8 targets: 8 * 730 * 0.0816 = $476.54. The same line is on the landing page.
test("the real prices give a real bill", () => {
  const eight = stack(
    {},
    {
      regions: [
        {
          name: "us-east-1",
          zones: [
            { name: "a", targets: 4 },
            { name: "b", targets: 4 },
          ],
        },
      ],
    },
  );
  const { lines, total } = bill(
    eight,
    "m7g.large",
    {
      clients: [
        {
          name: "US East",
          requestsPerSecond: 1000,
          roundTripMs: EAST,
          edge: "NA",
        },
      ],
      responseKb: 5,
      requestsPerConnection: 100,
      connectionSeconds: 60,
      resolvers: 1000,
      hours: 730,
    },
    AWS_PRICES,
  );
  expect(lines[0]?.total).toBeCloseTo(476.54, 2);
  expect(total).toBeGreaterThan(1600);
  expect(total).toBeLessThan(1720);
});
