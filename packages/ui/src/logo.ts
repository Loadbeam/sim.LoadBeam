/** The mark: a ring in three parts. Red is the part that fails. */
export const RING = {
  blue: "M30.40 63.96A32 32 0 0 1 30.40 0.04L30.40 18.09A14 14 0 0 0 30.40 45.91Z",
  gold: "M63.96 33.60A32 32 0 0 1 33.60 63.96L33.60 45.91A14 14 0 0 0 45.91 33.60Z",
  red: "M33.60 0.04A32 32 0 0 1 63.96 30.40L45.91 30.40A14 14 0 0 0 33.60 18.09Z",
} as const;

export const COLOURS = { blue: "#4c66c9", gold: "#f2b91d", red: "#e0284f" };

/** The mark as markup, for the report and other static pages. */
export const RING_SVG = `<svg viewBox="0 0 64 64" aria-hidden="true">${(
  ["blue", "gold", "red"] as const
)
  .map((part) => `<path fill="${COLOURS[part]}" d="${RING[part]}"/>`)
  .join("")}</svg>`;

/**
 * Seconds until the logo next plays an outage. Rare on purpose: something for
 * the curious to notice, not a distraction.
 */
export const nextOutage = (first: boolean, random: () => number): number =>
  first ? 25 + random() * 20 : 120 + random() * 120;

/** How long it takes, in milliseconds. */
export const OUTAGE_MS = 2800;
