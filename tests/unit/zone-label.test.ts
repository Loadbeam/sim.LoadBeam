import { zoneLabel } from "@loadbeam/cockpit/draw-flow.ts";
import { describe, expect, test } from "vitest";

/** About 6 px a character, a little less in small type. */
const measure = (text: string, small: boolean) =>
  text.length * (small ? 5.5 : 6.5);
const label = (tall: number, size = "4/4", room = 48) =>
  zoneLabel(tall, "a", size, room, measure);

describe("the label beside a zone", () => {
  test("puts the count under the letter where there is room", () => {
    const lines = label(46);
    expect(lines?.map(({ text, small }) => [text, small])).toEqual([
      ["a", false],
      ["4/4", false],
    ]);
  });

  test("keeps the count in smaller type when the zone is squeezed", () => {
    const lines = label(30);
    expect(lines?.map(({ text, small }) => [text, small])).toEqual([
      ["a", false],
      ["4/4", true],
    ]);
    // Both lines stay inside the zone.
    for (const { y } of lines ?? []) expect(y).toBeLessThanOrEqual(30);
  });

  test("puts letter and count on one line when there is height for one", () => {
    const lines = label(12);
    expect(lines?.map(({ text, tone }) => [text, tone])).toEqual([
      ["a 4/4", "quiet"],
      ["a", "ink"],
    ]);
    // The letter is drawn over the start of the line.
    expect(lines?.[1]?.x).toBe(lines?.[0]?.x);
  });

  test("keeps the count, not the letter, when the line is too wide", () => {
    const lines = label(12, "1,200/1,200");
    expect(lines?.map(({ text }) => text)).toEqual(["1,200/1,200"]);
  });

  test("goes down to a zone thin enough to share its line with the gap", () => {
    expect(label(6)).not.toBeNull();
    expect(label(5)).toBeNull();
  });

  test("centres each line on the strip", () => {
    for (const tall of [46, 30]) {
      for (const { text, x, small } of label(tall) ?? []) {
        expect(x).toBe(-measure(text, small) / 2);
      }
    }
  });
});
