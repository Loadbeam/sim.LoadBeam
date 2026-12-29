// What the landing page's recording of the cockpit says, and when.

export interface Step {
  /** Seconds after the failure, on the simulation's clock. */
  at: number;
  text: string;
  missed: boolean;
}

/**
 * The run's own Proposed events and verdict, word for word. A test runs the
 * stack and checks each one, so a caption never says more than the engine.
 */
export const STEPS: readonly Step[] = [
  { at: 0, text: "Lose 1 region begins", missed: false },
  {
    at: 63.5,
    text: "Global Accelerator moves clients out of us-east-1",
    missed: false,
  },
  {
    at: 120,
    text: "Auto scaling launches 8 targets in us-west-2",
    missed: false,
  },
  {
    at: 266,
    text: "The stack recovers in 266 s, 206 s over the goal",
    missed: true,
  },
];

/** The simulation's time at a point in the video, between two samples. */
export function simulated(timeline: readonly [number, number][], time: number) {
  let before: [number, number] | undefined;
  for (const sample of timeline) {
    if (sample[0] > time) {
      if (!before) return sample[1];
      const [t0, s0] = before;
      const [t1, s1] = sample;
      return s0 + ((s1 - s0) * (time - t0)) / Math.max(t1 - t0, 0.001);
    }
    before = sample;
  }
  return before?.[1] ?? 0;
}

/** What the recording shows, for screen readers: its setting, then its captions. */
export const DESCRIPTION = [
  "A recording of the simulator's cockpit, running a stack across three regions at peak traffic.",
  ...STEPS.map(({ at, text }) => `At ${at} seconds: ${text}.`),
].join(" ");
