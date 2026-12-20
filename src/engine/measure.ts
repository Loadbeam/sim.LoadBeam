import { exp, ln } from "./random.ts";

/** Percentiles from buckets 1% apart, so they are accurate to about 1%. */
export class Latencies {
  private readonly buckets = new Uint32Array(2400);
  private count = 0;

  add(ms: number): void {
    // Rounding can turn a tiny time into 0, which has no logarithm.
    const bucket = Math.floor((ln(Math.max(ms, 0.001)) + 5) * 100);
    const index = Math.min(Math.max(bucket, 0), 2399);
    this.buckets[index] = (this.buckets[index] as number) + 1;
    this.count++;
  }

  summary(): { p50: number; p95: number; p99: number } | null {
    if (this.count === 0) return null;
    const at = (share: number) => {
      let left = Math.ceil(share * this.count);
      const bucket = this.buckets.findIndex((size) => {
        left -= size;
        return left <= 0;
      });
      return exp((bucket + 0.5) / 100 - 5);
    };
    return { p50: at(0.5), p95: at(0.95), p99: at(0.99) };
  }
}

export const RECOVERED_BELOW = 0.01;
export const STAYS_RECOVERED_FOR = 30;

/**
 * Seconds from the failure until the error rate stays under 1%, with at least
 * 30 s to prove it, or null if it does not. A second with no requests proves
 * nothing, so it counts as the same state as the second before it.
 */
export function timeToRecovery(
  sent: ArrayLike<number>,
  failed: ArrayLike<number>,
  failedAt: number,
): number | null {
  let cleanFrom: number | null = null;
  let failedYet = false;
  for (let step = Math.floor(failedAt); step < sent.length; step++) {
    const requests = sent[step] ?? 0;
    if (requests === 0) continue;
    if ((failed[step] ?? 0) / requests >= RECOVERED_BELOW) {
      failedYet = true;
      cleanFrom = null;
    } else {
      cleanFrom ??= step;
    }
  }
  if (cleanFrom === null) return null;
  if (sent.length - cleanFrom < STAYS_RECOVERED_FOR) return null;
  return failedYet ? Math.max(0, cleanFrom - failedAt) : 0;
}

/**
 * The longest recovery when things fail one after another. A failure that comes
 * before the last one is over counts as part of it, and one that does no harm
 * has nothing to recover from.
 */
export function longestRecovery(
  sent: ArrayLike<number>,
  failed: ArrayLike<number>,
  starts: readonly number[],
): number | null {
  const [first, ...others] = starts;
  if (first === undefined) return null;
  if (others.length === 0) return timeToRecovery(sent, failed, first);
  let longest = 0;
  /** The outage that is not over yet. */
  let open: { start: number; cleanFrom: number } | null = null;
  starts.forEach((start, i) => {
    const next = starts[i + 1];
    const end = next === undefined ? sent.length : Math.floor(next);
    // Requests still open when the next one starts can fail, and they count in
    // the second they were sent.
    const last = next === undefined ? end : end - 1;
    for (let step = Math.floor(start); step < last; step++) {
      const rate = (failed[step] ?? 0) / Math.max(1, sent[step] ?? 0);
      if (rate >= RECOVERED_BELOW) {
        open = { start: open?.start ?? start, cleanFrom: step + 1 };
      }
    }
    if (open && end - open.cleanFrom >= STAYS_RECOVERED_FOR) {
      longest = Math.max(longest, open.cleanFrom - open.start);
      open = null;
    }
  });
  return open === null ? longest : null;
}
