/** The two stacks, in the order they are always shown. */
export const SIDES = ["today", "proposed"] as const;
export type Side = (typeof SIDES)[number];
