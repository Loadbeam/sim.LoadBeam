// The numbers behind the landing page's interval demo. They are plain
// arithmetic on documented AWS settings, not output from the simulation engine.

const CHECK_TIMEOUT = 5;
const FAILED_CHECKS = 2;

/** Longest time an ALB keeps sending requests to a target that has died. */
export function worstCase(interval: number): number {
  return interval * FAILED_CHECKS + CHECK_TIMEOUT;
}
