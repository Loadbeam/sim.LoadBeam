/**
 * Which side panels are open, Current's share of the diagram height, and
 * whether Proposed is drawn above Current.
 */
export interface Layout {
  stacks: boolean;
  failures: boolean;
  split: number;
  flipped: boolean;
}

export const EVEN: Layout = {
  stacks: true,
  failures: true,
  split: 0.5,
  flipped: false,
};

/** Below this share a diagram is too short to read. */
export const LEAST_SPLIT = 0.2;
export const MOST_SPLIT = 1 - LEAST_SPLIT;

const KEY = "loadbeam.layout";

export const clampSplit = (split: number) =>
  Math.min(MOST_SPLIT, Math.max(LEAST_SPLIT, split));

/** Storage is written by this page, but a hand edit or old version must not break it. */
export function parseLayout(text: string | null): Layout {
  if (text === null) return EVEN;
  try {
    const raw: unknown = JSON.parse(text);
    if (typeof raw !== "object" || raw === null) return EVEN;
    const { stacks, failures, split, flipped } = raw as Record<string, unknown>;
    return {
      stacks: typeof stacks === "boolean" ? stacks : EVEN.stacks,
      failures: typeof failures === "boolean" ? failures : EVEN.failures,
      split:
        typeof split === "number" && Number.isFinite(split)
          ? clampSplit(split)
          : EVEN.split,
      flipped: typeof flipped === "boolean" ? flipped : EVEN.flipped,
    };
  } catch {
    return EVEN;
  }
}

// Storage can be missing or refused, as in some private windows.
export function readLayout(): Layout {
  try {
    return parseLayout(localStorage.getItem(KEY));
  } catch {
    return EVEN;
  }
}

export function saveLayout(layout: Layout): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(layout));
  } catch {
    // The layout is a convenience; without storage it lasts for the visit.
  }
}
