import { exp, ln, logNormal, stream } from "@loadbeam/engine/engine/random.ts";
import { expect, test } from "vitest";

test("ln and exp agree with the built-in functions", () => {
  for (let x = 1e-10; x < 1e7; x *= 1.37) {
    expect(Math.abs(ln(x) - Math.log(x))).toBeLessThan(1e-11);
  }
  for (let x = -12; x < 12; x += 0.173) {
    expect(Math.abs(exp(x) / Math.exp(x) - 1)).toBeLessThan(1e-12);
  }
});

test("streams are uniform and independent of each other", () => {
  const a = stream(7, 1);
  const b = stream(7, 2);
  const n = 100_000;
  let sumA = 0;
  let sumB = 0;
  let product = 0;
  for (let i = 0; i < n; i++) {
    const x = a() - 0.5;
    const y = b() - 0.5;
    sumA += x;
    sumB += y;
    product += x * y;
  }
  // Four standard errors: 4 * 0.2887 / sqrt(n), and 4 * 0.0833 / sqrt(n).
  expect(Math.abs(sumA / n)).toBeLessThan(0.0037);
  expect(Math.abs(sumB / n)).toBeLessThan(0.0037);
  expect(Math.abs(product / n)).toBeLessThan(0.0011);
});

test("service times have the requested median and p99", () => {
  const draw = logNormal(stream(3, 1), 50, 400);
  const values = Array.from({ length: 100_000 }, draw).sort((x, y) => x - y);
  expect((values[50_000] ?? 0) / 50).toBeCloseTo(1, 1);
  expect((values[99_000] ?? 0) / 400).toBeCloseTo(1, 1);
});
