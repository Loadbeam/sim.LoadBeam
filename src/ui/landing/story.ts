// The numbers behind the landing page. They are plain arithmetic on documented
// AWS settings, not output from the simulation engine.

/** When the hero's clients reach the healthy region, in seconds. */
export const RECOVERED_AT = 63;
export const START_AT = -14;
export const END_AT = 104;

export type HeroState = {
  /** How far the failure has spread back along the traffic, 0 to 1. */
  broken: number;
  /** Share of traffic that has moved to the healthy region, 0 to 1. */
  moved: number;
};

const ramp = (value: number) => Math.min(1, Math.max(0, value));
const ease = (value: number) => value * value * (3 - 2 * value);

export function heroState(time: number): HeroState {
  return {
    broken: ease(ramp(time / 5)),
    moved: ease(ramp((time - RECOVERED_AT) / 9)),
  };
}

const CHECK_TIMEOUT = 5;
const FAILED_CHECKS = 2;

/** Longest time an ALB keeps sending requests to a target that has died. */
export function worstCase(interval: number): number {
  return interval * FAILED_CHECKS + CHECK_TIMEOUT;
}
